# P1 · Expo 移动端基座、WebView 原生模块与 Web 嵌入契约

> 所属总任务：[12-25-expo-mobile](../12-25-expo-mobile/prd.md)
> 架构与视觉规范：[设计文档](design.md) · [实施计划](implement.md) · [总任务 design.md](../12-25-expo-mobile/design.md) · [ui-spec.md](../12-25-expo-mobile/research/ui-spec.md)
> 前置依赖：总任务规划审批通过

## Goal

在并行目录 `native/mobile-expo/` 建立 Expo CNG（`expo prebuild` 生成 `android/`，不提交 git）工程与自研 Kotlin WebView 原生模块，并在后端/Web 端落入 `health.mobileApi: 1`、`GET /api/account/preferences`、向后兼容的移动嵌入模式（`pika_embed=mobile` / `data-embed="mobile"`）、网页侧 `/settings/*` 链接拦截与 `NavigationProvider` 分区返回收口，为 P2–P4 提供经真机可滑动验证的工程地基。

## Requirements

1. **Expo CNG 并行工程骨架**：
   - 创建独立 `native/mobile-expo/`（自带 `package.json`、`pnpm-workspace.yaml` [配置 `nodeLinker: hoisted`，不建 `.npmrc`] 与锁文件，不改动 `native/mobile/` Capacitor 与 CI/Release；开工前核对 Expo SDK 59 是否已进 `latest` 稳定版，否则锁定已验证的 SDK 58）。
   - **开发期包名与启动模式**：使用 **`io.github.jasonzzx.pikachat.dev`**（避免调试签名与正式版冲突，可并存）；保持 `android:launchMode="singleTask"`；在 `app.config.ts` 的 `intentFilters` 注册服务端写死的 `io.github.jasonzzx.pikachat://mcp/oauth/return` scheme（真机测 MCP OAuth 时不同时保留两份应用）。**不声明 `CAMERA` 权限**（声明未授权时调系统相机会抛 `SecurityException`）。
   - `android/` 由 `prebuild` 脚本生成并加入 `.gitignore`，原生清单扩展（`FileProvider` + `pika_file_paths.xml` + `<queries>`）直接放进模块自身 `AndroidManifest.xml`（无需自定义 Config Plugin）。
   - 配置 TanStack Query、双语框架（`zh-CN` / `en`）、`fetch`（`credentials: "omit"`）带 Profile Cookie 与 `Origin` 请求封装，以及主题底座（`default` Material You `useMaterialColors()` + 构建脚本把 `src/app/theme-tokens.css` 7 套纯不透明 `oklch` 预设转为 `#rrggbb` 生成 gitignored 的 `presets.generated.ts`，编进 `prebuild`/`start`/`typecheck`/`test` 脚本，统一用 `pnpm run prebuild`；未知预设回退 `default`）。
2. **自研 Kotlin WebView 原生模块（`modules/pika-webview/`）**：
   - **Per-Origin Profile、Cookie 与 Activity 生命周期**：`ProfileStore.getOrCreateProfile(origin)` + `WebViewCompat.setProfile`；连接前写入 `pika_embed=mobile` Cookie；导航/认证后主动 `flush()`；清空 Profile 沿用 `removeAllCookies` + `webStorage.deleteAllData()`（禁止对已加载 Profile 调 `deleteProfile`）；`OnActivityDestroys` 销毁单例 `ChatPage` 防止系统语言/显示大小变化重建 Activity 泄漏旧实例。
   - **全角色安全注入、消息队列与原生按角色过滤（`chat` / `embed` / `auth`）**：三种角色均注入必需基础 `window.pikaNative`（所有可选能力 `setGenerating`/`setTemporaryTopic`/`shareLink`/`shareFile`/`saveFile`/`mcpOAuth` 统一留到 P3 实现后再注入，防前端特性探测误判可用）；原生侧仅放行 `chat` 实例发出的 `notify`（及 P3 后的 `setGenerating`/`setTemporaryTopic`）；`pikaNative.mobile` 仅注入 `chat`；注入脚本内置 Host 事件缓存队列防 React 订阅前丢消息；严格校验 `sourceOrigin == origin` 与 `isMainFrame`。
   - **动态取色、键盘避让与分角色顶部安全区**：初始动态色直接写进注入脚本，通过 `document.adoptedStyleSheets` 注入覆盖（压过页面 `<link>` 样式表、首帧无闪烁）；键盘与左右底部安全区 padding 设在外层 **`PikaWebView` 容器**（非内部 `WebView`），使 `WebView` 实际布局尺寸随键盘收缩；**仅对 `chat` 和 `auth` 角色留出顶部状态栏高度并涂 `--sidebar` 色**（`embed` 上方已有原生顶栏，顶部边距为 `0`）。
   - **基础 WebView 健壮性**：`onRenderProcessGone` 重建恢复、外链 `ACTION_VIEW`、非 `ERR_ABORTED` 主帧加载失败转 `onFail`。
   - **`SharedPreferences("pika")` 直接读写**：原样读写 Capacitor 既有键名（`state`、`appearance_mode`、`appearance_preset`、`connected_since`、`temporary_topic`）。
   - **附件选择与拍照（`@expo/ui` 主题跟随菜单）**：在 `onShowFileChooser` 将扩展名转为 MIME（无法识别的放宽至 `*/*`）；不含图片（如 `.zip` 技能上传）时直接调 `OpenDocument`；含图片时发事件给 RN 由 `@expo/ui` 弹出跟随主题的附件 Sheet（仅图片→拍照/相册，图片+文档→拍照/相册/文件），零 Web 改动。
   - **原生双层侧滑容器（`PikaSwipeDeck`）+ 4 条件网页确认式右滑**：由 Kotlin `ExpoView` 容器 `PikaSwipeDeck` 同时承载导航页与聊天页，手势拦截、`-20%` 视差跟手移动与松手回弹完全在原生 UI 线程完成（不引入手势/动画库，仅结果通知 JS）；每次 `ACTION_DOWN` 重置 `swipeAllowed = false`，接管后忽略网页 `touchcancel`；文档开始脚本在 `chat` 实例监听 `touchstart`，满足 4 项条件才直接通知 Kotlin 放行。P1 调试页接入 `PikaSwipeDeck` 实测真机滑动接管。
3. **后端与 Web 端最小改动**：
   - [src/server/services/health.service.ts](../../../src/server/services/health.service.ts)（`GET /api/health`）：新增整数能力号 `mobileApi: 1` 及测试。
   - [src/app/api/account/preferences/route.ts](../../../src/app/api/account/preferences/route.ts)：新增 `GET` 处理器及集成测试。
   - `src/global.d.ts`：新增 P1 阶段使用的可选 `PikaNativeMobile` 方法（`openHub`、`openNativeRoute`、`onHostEvent`；`reportChatState` 与 4 个弹层方法留待 P2 定义）。
   - `src/app/layout.tsx`、`src/app/(app)/layout.tsx`、`src/app/(app)/settings/layout.tsx`、`src/hooks/use-instance-mode.tsx`、`AppShell.tsx`、`InsetHeader.tsx`：SSR `data-embed="mobile"`、`embedded` 上下文、隐藏 Web 侧边栏/`SearchDialog`/设置页移动 `InsetHeader`，对齐 `60dp` 聊天顶栏。
   - `globals.css`、`PageContainer.tsx`、`PageHeader.tsx`、`SettingsCard.tsx`：`[data-embed="mobile"]` 视觉兼容层。
   - `overlay-dismiss.ts`、`ShareSelectionBar.tsx`、`use-slash-menu.tsx`、`NavigationProvider.tsx`：菜单容器与分享栏根节点各自处理 `Escape` 关闭（不挂 `document`），纳入 `overlay-dismiss.ts`（桌面端与旧 Android 同步回归）；`NavigationProvider` 按 `data-embed="mobile"` 分 `chat`/`embed`/`auth` 三区处理返回。
   - `MobileEmbedBridge.tsx`：网页侧拦截 `/settings/*` 点击转 `openNativeRoute`；响应 Host 事件 `navigate`（`router.replace`）、`invalidate`（使用各 hook 导出的真实 QueryKey 工厂，含 `topicKeys.all`、`["mcp", userId]`、`["skills", userId]` 等）与 `refresh`（`router.refresh()` 统一刷新主题/语言/字号）。

## Out of Scope

- 正式服务器管理、全屏导航页、搜索、`reportChatState`、方案 C 聊天弹层与单图预览 UI（归 P2）
- 后台保活、通知、LAN 权限、下载/打开、MediaStore 保存/分享、MCP OAuth、临时对话清理（归 P3）
- 设置中心、助手编辑、原生记忆/知识库与嵌入页走查（归 P4）
- 删除 Capacitor 或改动 CI/Release（归 P5）

## Acceptance Criteria

- [x] `pnpm run prebuild --clean` + `assembleDebug` 编译通过，开发包名 `io.github.jasonzzx.pikachat.dev` 可与正式版共存，`android/` 与生成色板均未入库；`typecheck`、`test` 通过。
- [x] 在模拟器/真机通过两个非 3000 端口（如 `3101` 与 `3102`）验证：双端口 Profile 隔离、强杀保活、清空 Profile 不抛错、Activity 重建不崩、`fetch(credentials:"omit")` 成功调用 `/api/health`（`mobileApi: 1`）、`/api/assistants` 与 `GET /api/account/preferences`。
- [x] 在 P1 原生 `PikaSwipeDeck` 容器上真机实测：普通正文右滑原生跟手移动且不被 `touchcancel` 打断；宽代码块/表格横滚、Mermaid 拖拽、斜杠菜单/分享多选打开及长按选字下均不误触；左滑取消下层 RN 按钮按压且动画中断不同步失灵；返回键可正常关闭斜杠菜单与分享多选；键盘弹出时外层 `PikaWebView` 正确压缩高度使输入框露在键盘上方。
- [x] 验证 `chat`/`auth` 顶部状态栏安全区无遮挡且涂 `--sidebar` 色、`embed` 上方有原生顶栏时不出现双倍状态栏空白；`embed` 页无双顶栏/重复 `<h1>`/水合警告、系统字体生效、不覆盖 `chat` 状态且不抛错、服务商详情与注册/2FA 页内返回正常；渲染进程崩溃自动重建且断网恢复后支持重建；`onShowFileChooser` 在 `.md`/图片/`.zip` 场景分别弹出正确 `@expo/ui` 菜单或直达文件选择器，拍照无权限异常；`adoptedStyleSheets` 动态色与 7 套生成预设切换及整页重载后保持正确、`refresh` 同步 `ThemeSync` 不回弹。
- [x] 根目录 `pnpm lint`、`pnpm typecheck`、`pnpm check:themes`、`pnpm test`（含 `overlay-dismiss`/斜杠菜单/分享栏单测）、`native/shell-ui` 测试 + `native/desktop` 类型检查与构建，以及现有 Capacitor `build` 全部回归通过。
