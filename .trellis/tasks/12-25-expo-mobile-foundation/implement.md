# P1 实施计划：Expo 移动端基座、WebView 原生模块与 Web 嵌入契约

> 所属子任务：`12-25-expo-mobile-foundation`
> 详细设计：[design.md](design.md) · 需求与验收：[prd.md](prd.md)

---

## 1. 实施前核对（Step 0）

- [x] 核对本机工具链：`node` / `pnpm`（11.29.1）/ JDK 21+ / `ANDROID_HOME`（`~/Android/Sdk`，确认 Android 36/37 SDK 与 Build Tools）。
- [x] 查询 npm `expo` 与 `@expo/ui` 的 `latest` 版本：若 SDK 59 已转正为 `latest` 稳定版且 `@expo/ui` 同步稳定则评估采用，否则锁定已真机验证的 Expo SDK `~58.1.5` + `@expo/ui` `~58.2.1` + RN `0.88.2`。

---

## 2. 有序实施清单

### 阶段 A · 后端最小接口补充（独立可测提交点 1）
- [x] 修改 [src/server/services/health.service.ts](../../../src/server/services/health.service.ts)：导出 `MOBILE_API_VERSION = 1`，`checkHealth()` 返回 `{ ok: true, version, mobileApi: 1 }`；补充单测。
- [x] 修改 [src/app/api/account/preferences/route.ts](../../../src/app/api/account/preferences/route.ts)：新增 `GET` 处理器（复用 `getUserThemePreference`）；补充路由集成测试（401 未登录 + 已登录读取 + PATCH 后读取一致）。
- [x] 校验：`pnpm lint && pnpm typecheck && pnpm test`。

### 阶段 B · Web 端嵌入契约、视觉兼容层与分区返回（独立可测提交点 2）
- [x] 新增 `src/lib/embed.ts`；补齐并导出缺失的 QueryKey 工厂：`mcpKeys`（`src/hooks/use-mcp.ts`）、`skillKeys`（`src/hooks/use-skills.ts`）、`knowledgeKeys`（`src/hooks/use-knowledge.ts` 新增 `all: (userId) => ["knowledge", userId] as const` 并导出）。
- [x] 扩展 [src/global.d.ts](../../../src/global.d.ts)：仅定义 P1 阶段 `PikaNativeMobile` 成员（`openHub`、`openNativeRoute`、`onHostEvent` + `MobileInvalidateDomain` + `MobileHostEvent`）。
- [x] 修改 [src/app/layout.tsx](../../../src/app/layout.tsx)、[src/app/(app)/layout.tsx](../../../src/app/(app)/layout.tsx)、[src/app/(app)/settings/layout.tsx](../../../src/app/(app)/settings/layout.tsx)、[src/hooks/use-instance-mode.tsx](../../../src/hooks/use-instance-mode.tsx)、[src/components/layout/AppShell.tsx](../../../src/components/layout/AppShell.tsx)、[src/components/layout/InsetHeader.tsx](../../../src/components/layout/InsetHeader.tsx)：落入 SSR `data-embed="mobile"`、`embedded` 上下文、隐藏 Web 侧边栏/`SearchDialog`/设置页移动 `InsetHeader`，对齐 `60dp` 聊天顶栏并将左按钮接入 `pikaNative.mobile.openHub()`。
- [x] 修改 [src/components/layout/PageContainer.tsx](../../../src/components/layout/PageContainer.tsx)、[src/components/layout/PageHeader.tsx](../../../src/components/layout/PageHeader.tsx)、[src/components/settings/SettingsCard.tsx](../../../src/components/settings/SettingsCard.tsx) 与 [src/app/globals.css](../../../src/app/globals.css)：落入 `[data-embed="mobile"]` 视觉兼容层。
- [x] 修改 [src/lib/overlay-dismiss.ts](../../../src/lib/overlay-dismiss.ts)、[src/components/chat/use-slash-menu.tsx](../../../src/components/chat/use-slash-menu.tsx)（菜单容器自身处理 `Escape` + `data-pika-overlay="open"`）、[src/components/share/ShareSelectionBar.tsx](../../../src/components/share/ShareSelectionBar.tsx)（根节点自身处理 `Escape` + `data-pika-overlay="open"`）与 [src/components/providers/NavigationProvider.tsx](../../../src/components/providers/NavigationProvider.tsx)（按 `isMobileEmbedDocument()` 分 `chat`/`embed`/`auth` 三区处理返回），补充单测验证 `dismissTopOverlay()` 确实能关闭斜杠菜单与分享栏。
- [x] 新增 `src/components/providers/MobileEmbedBridge.tsx` 并挂载到 `AppProviders.tsx`：拦截 `/settings/*` 链接转 `openNativeRoute`；响应 `navigate`、`invalidate`（用真实 Key 工厂含 `topicKeys.all`、`mcpKeys.all`、`skillKeys.all`）与 `refresh`（`router.refresh()`），补充单测。
- [x] 校验：`pnpm lint && pnpm typecheck && pnpm check:themes && pnpm test && pnpm --dir native/shell-ui test && pnpm --dir native/desktop typecheck && pnpm --dir native/desktop build`。

### 阶段 C · Expo CNG 工程与构建期 `#rrggbb` 预设生成（独立可测提交点 3）
- [x] 初始化 `native/mobile-expo/`：`package.json`、`pnpm-workspace.yaml`（`packages: []` + `nodeLinker: hoisted`，无 `.npmrc`）、`.gitignore`（忽略 `android/` 与 `src/theme/presets.generated.ts`）、`tsconfig.json`、`metro.config.js`、`app.config.ts`（开发包名 `io.github.jasonzzx.pikachat.dev`、`singleTask`、`intentFilters` 注册 MCP OAuth scheme、`expo-build-properties`）。
- [x] 编写 `scripts/generate-presets.mjs`（纯 Node 将 7 套不透明 `oklch` 预设转为 `#rrggbb` 生成 gitignored `src/theme/presets.generated.ts`），写进 `package.json` 的 `generate:themes`、`prebuild`、`prestart`、`pretypecheck`、`pretest`，并补转换精度单测。
- [x] 实现基础 TS 模块：`src/lib/storage.ts`、`src/lib/api.ts`（含 `Set-Cookie` 回写与 `401` 回调）、`src/lib/bridge-script.ts`（含事件队列、`adoptedStyleSheets` 初始动态色与 4 条件确认侧滑）、`src/theme/dynamic-tokens.ts`、`src/theme/PikaThemeProvider.tsx`、`src/i18n/`（`zh-CN`/`en`）。

### 阶段 D · 自研 Kotlin 模块（含 `PikaSwipeDeck`）与 P1 验证页（独立可测提交点 4）
- [x] 实现 `modules/pika-webview/`：`expo-module.config.json`、`index.ts`、`android/build.gradle`（`androidx.webkit:webkit:1.17.1`）、`android/src/main/AndroidManifest.xml`（`FileProvider` + `<queries>`，**无 `CAMERA` 权限**）、`res/xml/pika_file_paths.xml`、`PikaPrefs.kt`、`PikaSwipeDeck.kt`、`PikaWebView.kt`、`PikaWebViewModule.kt`：
  - `ChatPage` 单例保活（`endViewTransition`、`flush()`、`BuildConfig.DEBUG`）+ `OnActivityDestroys { ChatPage.close() }` + `EphemeralPage`（`embed`/`auth`）；
  - `clearProfile` 使用 `removeAllCookies` + `flush()` + `webStorage.deleteAllData()`；连接前写入 1 年期 `pika_embed=mobile` Cookie；
  - 外层 `PikaWebView` 容器应用底/左右安全区与键盘避让 padding（非内部 `WebView`），并仅对 `chat`/`auth` 应用顶部状态栏安全区涂 `--sidebar` 色（`embed` 顶部边距为 `0`）；
  - 全角色必需基础注入（不提前注入 `setGenerating`/`setTemporaryTopic`/`shareLink`/`shareFile`/`saveFile`/`mcpOAuth`）+ 原生按 `role` 过滤 + 首包 `ready` 握手 + `onRenderProcessGone` 自动重建/外链/主帧失败 `reload()` 重建；
  - `onShowFileChooser` 扩展名→MIME 映射（未知放宽 `*/*`）、非图片直达 `OpenDocument`、含图片发事件交由 `@expo/ui` 弹出 `AttachmentMenuSheet`；
  - `PikaSwipeDeck`（原生双层侧滑容器，同时放 Hub 与 Chat，在 UI 线程原生跟手、`-20%` 视差、松手回弹、`ACTION_DOWN` 复位 `swipeAllowed = false`、接管后忽略 `touchcancel`、通知 RN 取消按压，确定方向即通过 `onOpenChange` 通知 JS）。
- [x] 实现 `src/components/AttachmentMenuSheet.tsx` 与 P1 验证调试页 `src/app/index.tsx`（挂载 `PikaSwipeDeck`），运行 `pnpm run prebuild --clean` 与 `assembleDebug`。

---

## 3. 验证命令与真机验收门禁

### 自动化命令
```bash
# 根目录 Web + 服务端回归
pnpm lint
pnpm typecheck
pnpm check:themes
pnpm test

# 桌面端与壳层回归（含 overlay-dismiss 共享逻辑）
pnpm --dir native/shell-ui test
pnpm --dir native/desktop typecheck
pnpm --dir native/desktop build

# 现有 Capacitor Android 确认未被破坏
pnpm --dir native/mobile build

# Expo 移动端类型、单测与 Android Debug 编译
pnpm --dir native/mobile-expo typecheck
pnpm --dir native/mobile-expo test
pnpm --dir native/mobile-expo run prebuild --clean
cd native/mobile-expo/android && ./gradlew assembleDebug
```

### 模拟器 / 实体机必测项（P1 关门门禁）
1. **双端口 Profile 隔离、清空与重建**：通过 `adb reverse` 连接本机 **`3101` 与 `3102`** 两个测试端口（避开常用的 `3000`），分别登录不同账号，强杀重开确认互不串号且登录态保留；验证 `clearProfile` 不抛错；切换系统语言/显示大小触发 Activity 重建确认不崩溃；验证 `fetch(credentials:"omit")` 成功读取 `/api/health`（含 `mobileApi: 1`）、`/api/assistants` 与 `GET /api/account/preferences`。
2. **原生 `PikaSwipeDeck` 4 条件与键盘避让实测**：在真实可拖拽的 `PikaSwipeDeck` 上分别拖动① 空白正文（距左边缘 > 32dp，验证接管后原生跟手不被 `touchcancel` 打断）、② 宽代码块（滚向右后再往右滑）、③ 宽 Markdown 表格、④ Mermaid 拖拽图、⑤ 斜杠菜单与分享多选打开态、⑥ 长按选字后横向拖选；验证返回键可关闭斜杠菜单与分享多选；验证弹出软键盘时外层 `PikaWebView` 正确压缩高度，输入框露在键盘上方。
3. **分角色顶部安全区、角色隔离与嵌入消痕**：确认 `chat`/`auth` 顶栏不被状态栏覆盖且涂 `--sidebar` 色，而 `embed` 上方有原生顶栏时不出现双倍状态栏空白；同时打开 `chat` 与 `embed`（`/settings/providers`、`/settings/providers/<id>`）确认无双顶栏/重复 `<h1>`/水合警告、服务商详情可页内返回列表、`embed` 切后台触发 `notify` 不报错且不覆盖 `chat` 状态；聊天内点 `/settings/*` 链接由 `openNativeRoute` 接管。
4. **附件与主题刷新**：实测 `.md`/通用附件（弹 `@expo/ui` 3 项 Sheet）、仅图片（2 项 Sheet）、`.zip`（直达系统文件选择器，无拍照/相册）、拍照无权限报错、取消后再次点击仍可唤起；验证 `adoptedStyleSheets` 动态色首帧不闪烁、7 套 `#rrggbb` 预设切换正常、`refresh` 同步主题切后台回来不回弹。

---

## 4. 回退点

- **提交点 1（后端 2 处新增）**：纯只读增量字段/路由，独立可回滚。
- **提交点 2（Web 嵌入与兼容层）**：除 `overlay-dismiss.ts` 增强外全由 `pika_embed=mobile` / `pikaNative.mobile` 门控，独立可回滚。
- **提交点 3–4（`native/mobile-expo/`）**：全新独立并行目录，不影响现有 `native/mobile/`，随时可整目录丢弃。
