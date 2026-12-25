# 技术架构设计：移动端迁移到 Expo 与原生界面重构

> 对应总任务：`12-25-expo-mobile`
> UI 规格权威文档：[research/ui-spec.md](research/ui-spec.md)（[ui-prototype.html](research/ui-prototype.html) 为前期视觉参考原型）
> 前置验证依据：[12-22-native-tauri-expo-spike/research/phase2-expo.md](../archive/2026-12/12-22-native-tauri-expo-spike/research/phase2-expo.md)

---

## 1. 工程管理、后端最小改动与能力门禁

- **Expo CNG（`expo prebuild`）与独立工作区**：
  - `android/` 由 `expo prebuild` 生成，**不提交至 git**；全部 Android 原生配置收敛在 `app.config.ts`（含 `intentFilters`）与 `modules/pika-webview/`（含模块自身 `AndroidManifest.xml` 的 `FileProvider` 与 `<queries>`，无需自定义 Config Plugin）。
  - 因 pnpm 11 仅识别 `pnpm-workspace.yaml` 中的 `nodeLinker: hoisted`（忽略 `.npmrc`），P1–P4 在独立 `native/mobile-expo/` 中通过 `pnpm-workspace.yaml` 配置 `nodeLinker: hoisted`（不建 `.npmrc`）；P5 替换 `native/mobile/` 时**将 `mobile` 移出 `native/pnpm-workspace.yaml`** 保持独立工作区与锁文件。
  - **开发期包名**：P1–P4 使用 **`io.github.jasonzzx.pikachat.dev`**，避免调试签名与正式版（`io.github.jasonzzx.pikachat`）冲突导致无法并存或清数据；同时在 `app.config.ts` 注册服务端写死的 `io.github.jasonzzx.pikachat://mcp/oauth/return` scheme（真机测 MCP OAuth 时不同时保留两份应用以免回调进错包）；P5 切回正式包名 `io.github.jasonzzx.pikachat`。
  - Expo SDK 基线为已验证的 **SDK 58**；P1 开工前核对 npm `latest` 标签，若 SDK 59 已转正稳定再评估升级。
- **后端最小新增（2 处极简变更）**：
  1. [src/server/services/health.service.ts](../../../src/server/services/health.service.ts)（`GET /api/health`）：返回体新增整数能力号 **`mobileApi: 1`**（原有 `{ ok, version }` 保持不变）。客户端仅校验 `mobileApi >= 1`——不绑定发版前仍为 `1.3.0` 的 `package.json` 版本号，既避免拦住开发服务器，又能精确拦截所有旧版服务端并提示升级。**升级规则**：若在 P5 正式切替前中途发布过服务端（此时 P2–P4 网页桥接尚未全部落齐），P5 正式切替时将服务端 `mobileApi` 与客户端最低要求一同加 1（变为 `2`），防止功能残缺的中间版服务端绕过检查。
  2. [src/app/api/account/preferences/route.ts](../../../src/app/api/account/preferences/route.ts)：新增 **`GET`** 处理器（调用已有 `getUserThemePreference(actor.userId)` 返回 `{ themeMode, themePreset }`）及单测。

---

## 2. 总体混合架构、三实例角色与双向同步

```
Android Activity (Edge-to-Edge, singleTask)
└── Expo Root (@expo/ui Material 3 Host + SafeArea + QueryClient + I18n)
    ├── [无服务器 / 缺少 mobileApi 拦截 / 连接中 / 连接失败] -> 原生服务器管理流
    ├── [已连接但未登录] -> WebView(role="auth"): /sign-in, /sign-up, /setup, /two-factor
    └── [已连接且已登录] -> 主工作区容器
        ├── Layer 0: 全屏原生导航页 (Workspace Hub)
        │     ├── TopBar (60dp: 服务器胶囊 | 搜索图标 | 回聊天)
        │     ├── AssistantRail (横向胶囊 + 新建/全部助手)
        │     ├── TopicLists (收藏 + keyset 分页, 状态: 等待确认 > 生成中 > 时间) + Extended FAB
        │     └── BottomThumbBar (账号菜单 | 深浅切换 | 设置)
        ├── Layer 1: 常驻聊天 WebView(role="chat", 单实例持久挂载)
        │     └── /assistant/<aid> 或 /assistant/<aid>/<tid> (pika_embed=mobile)
        ├── Stack Overlay: 原生全屏二级页
        │     ├── 全局搜索页 / 服务器管理页
        │     ├── 助手编辑器 / 全部助手 / 原生助手记忆 / 原生助手知识库
        │     └── 设置主菜单 -> 5 个原生二级页 / 临时嵌入设置 WebView(role="embed", 用完销毁)
        ├── Modal Layer: M3 ModalBottomSheet (Compose DialogWindow 内独立 BackHandler)
        └── Fullscreen Overlay: 原生单图全屏预览器 (缩放/复制/编辑此图/保存/分享)
```

### 2.1 三类 WebView 角色：全角色安全注入 + 原生侧按角色丢弃
每个 WebView 创建时携带 `role: "chat" | "embed" | "auth"`：
- **基础接口全注入（防空调用报错）**：三种角色均注入必需的基础 `window.pikaNative` 方法（`serverName`、`appVersion`、`connectedSince`、`notify`、`showServerMenu`、`openServers`、`navigation`；所有可选能力 `setGenerating`/`setTemporaryTopic`/`shareLink`/`shareFile`/`saveFile`/`mcpOAuth` 均在 P3 真正实现后才注入，避免前端特性探测误判可用），确保 `embed` 页里挂载的 `ChatPoolBridge.tsx:75` 直接调用 `window.pikaNative.notify(...)` 时绝不抛 `TypeError`。
- **原生侧按角色过滤**：Kotlin 消息分发器校验发送端 WebView 的 `role`，**仅放行 `chat` 实例发出的 `notify`、`setGenerating`、`setTemporaryTopic`**；非 `chat` 实例发出的此类消息直接静默丢弃，杜绝状态覆盖与重复通知。
- **`pikaNative.mobile` 仅注入 `chat` 实例**：避免非聊天页误触聊天专属弹层或打开导航页。

### 2.2 三端双向缓存同步契约
- **聊天 WebView → 原生导航页**：
  1. 导航页每次滑出显示（`hubOpen: true`）时触发活跃/话题列表后台刷新；**当导航页处于可见状态且存在活跃生成任务时，沿用网页策略每 15 秒轮询一次 `GET /api/chat/generations?active=true`**（任务结束或导航页收起即停止轮询，任务由活跃转为结束时顺带刷新话题/收藏列表），防止停在导航页等回复时状态过时；
  2. `chat` WebView 上报 `reportChatState` 发现新 `topicId` 诞生或 `topicTitle` 变更（如自动生成标题）时，原生端即时刷新对应助手的话题列表与收藏查询。
- **原生 → 常驻聊天 WebView**：原生完成助手/话题/偏好/记忆/知识库变更后，调用 `chatWebView.invalidate(domains)`（`domains` 枚举：`"assistants" | "topics" | "models" | "preferences" | "memories" | "knowledge" | "mcp" | "skills" | "search" | "files"`）。若原生删除了聊天页当前打开的话题或助手，同时调用 `chatWebView.navigate("/assistant/<fallbackAssistantId>")` 切回新对话草稿。
- **临时 `embed` 设置 WebView → 常驻聊天 WebView & 原生**：临时设置 WebView 关闭退出时，按所开路由定向广播 `invalidate`（`/settings/providers` → `["models"]`、`/settings/extensions` → `["mcp","skills"]`、`/settings/search` → `["search"]`、`/settings/files` → `["files"]`），无需改动各 Web 设置页代码。

### 2.3 冷启动目标优先级与 Profile 生命周期
- **启动目标优先级**：
  1. **点击通知启动**：若携带的 `(serverId, path)` 与当前服务器匹配，直接打开该话题路径；
  2. **30 分钟内短时恢复**：读取本地记录的最后活跃非临时话题 `{ serverId, assistantId, topicId, backgroundedAt }`，若同服且 `now - backgroundedAt ≤ 30 min`，打开 `/assistant/<aid>/<tid>`（若该话题已被删，服务端 `AssistantTopicPage` 已自动 `redirect(assistantDraftHref(assistantId))`，壳端无需重复写 404 回退逻辑）；
  3. **默认新对话**：打开上次/首个助手的新对话草稿 `/assistant/<aid>`。
- **Profile 清理边界**：**切换服务器绝不清 Profile**（只更新 `connectedSince` 丢弃跨服草稿，各服务器会话保持独立常驻）；**仅在删除服务器或修改其规范化 origin 时清理旧 origin 的 Profile 数据**。

### 2.4 双向跟手侧滑（Kotlin 原生双层容器 + 网页确认式放行）
- 由自研模块内的 Kotlin `ExpoView` 容器 **`PikaSwipeDeck`** 同时容纳 Child 0（全屏导航页）与 Child 1（常驻聊天 `PikaWebView`），手势拦截、120 Hz 跟手位移（视差 **`-20% → 0%`**）与松手回弹完全在 Android UI 线程原生完成，不引入额外 RN 手势/动画库、不每帧跨 JS 桥，仅在切换稳定后向 JS 派发 `onOpenChange(open)` 事件（亦支持 JS 传入 `open` 属性驱动同等原生动画）。
- **聊天 → 导航（右滑，Opt-in 确认）**：
  - `PikaSwipeDeck` 每次 `ACTION_DOWN` 立即复位 `swipeAllowed = false`，始终跳过左边缘 `≤ 32dp` 系统返回区；接管拖动后忽略网页补发的 `touchcancel`。
  - 文档开始脚本在 `chat` WebView 注册被动捕获 `touchstart` 监听，**同时满足以下 4 项安全条件时**才通知 Kotlin 放行（`ChatPage` 直接在 UI 线程通知 `PikaSwipeDeck`，零 JS 往返）：
    1. 沿 `event.target` 向上不存在可向左横滚的祖先（`overflow-x: auto|scroll` 且 `scrollWidth > clientWidth + 1` 且 `scrollLeft > 0`）；
    2. 祖先不存在 `touch-action: none` 或 `pan-x`（保护 Mermaid 等自定义拖拽画布）；
    3. 当前页面无打开的浮层（直接读取注入脚本本地缓存的最近一次 `navigation.setCanGoBack(...)` 布尔值，因为在嵌入聊天模式下该值即等价于“有浮层或分享多选”，无需访问网页打包模块内的 `hasOpenOverlay()`）；
    4. 当前无激活文本选区（`window.getSelection()?.isCollapsed !== false`，防长按选字后横向拖选误触）。
  - 即使网页主线程繁忙，也只会保守不触发而绝不误触；须在 P1 真机实测代码块、表格、Mermaid 与选字场景。
- **导航 → 聊天（左滑）**：导航页打开状态下，触摸在 Hub 主体区且未落在可横滚子视图（顶部 `AssistantRail`）内时，`PikaSwipeDeck` 原生接管左滑把聊天层从右侧拉回。

### 2.5 分层返回栈与 `NavigationProvider` 按 `data-embed` 分支
- **IME 软键盘**由 Android 系统最先消费。
- **Compose `ModalBottomSheet` 独立窗口**：下钻子视图返回由 **`@expo/ui` 内置 Compose `BackHandler`**（58.2.1 已含）处理，主视图由原生 dismiss 关闭。
- **页面层 RN `BackHandler` 与 `window.pikaNative.navigation` 协同**：
  - Web 端 [NavigationProvider.tsx](../../../src/components/providers/NavigationProvider.tsx) 通过 **`document.documentElement.dataset.embed === "mobile"`**（而非 `pikaNative.mobile`）识别移动嵌入态，按路由区保留合理内部返回：
    - `chat` 路由（`mode === "app"` 且 `settingsStack === null`）：停用 `workspaceStack`，`canGoBack = overlayOpen`（仅关 `overlay-dismiss.ts` 浮层与 `shareSelection`）；
    - `embed` 设置路由（`settingsStack !== null`）：`canGoBack = overlayOpen || settingsStack.length > 1`（保留 `/settings/providers/[configId] → /settings/providers` 返回，顶层设置 Tab 返回交回原生关闭临时 WebView）；
    - `auth` 路由（`mode === "auth"`）：`canGoBack = overlayOpen || authStack.length > 1`（保留 `/sign-up` 与 `/two-factor` 退回 `/sign-in`）。
  - 页面返回顺序：`全屏图片预览 → 细分设置（若 embed 内 canGoBack 为 true 先走页内返回）→ 设置页 / 搜索 / 服务器管理 → 导航页滑回聊天 → 聊天页若 canGoBack 为 true 关页内浮层 → 退出回到桌面`。

---

## 3. 自研 Kotlin Expo Native Module 边界

模块位于 `native/mobile-expo/modules/pika-webview/`（目标 ~600–650 行 Kotlin）：

| 子职责 | 归属阶段 | 实现要点 |
| --- | --- | --- |
| **Per-Origin Profile & Cookie** | P1 | `ProfileStore.getOrCreateProfile(origin)` + `WebViewCompat.setProfile`；连接前写入 `pika_embed=mobile` Cookie；导航/认证后主动 `flush()`；删服或改 origin 时沿用 `removeAllCookies` + `webStorage.deleteAllData()`（禁止对已加载 Profile 调 `deleteProfile`）；`OnActivityDestroys` 销毁单例 `ChatPage` 防 Activity 重建泄漏；原生 API 直接用 JS `fetch` + `credentials: "omit"` 透传 Cookie 与 `Origin` |
| **脚本注入、角色过滤与基础健壮性** | P1 | `addDocumentStartJavaScript` + `addWebMessageListener("pikaNativeHost", {origin})`（校验 `sourceOrigin == origin`、`isMainFrame` 与 `role` 过滤，支持 `WEB_MESSAGE_ARRAY_BUFFER`）；注入脚本内置 Host 事件队列防 React 订阅前丢消息；包含 `onRenderProcessGone` 重建恢复、外链 `ACTION_VIEW`、非 `ERR_ABORTED` 主帧失败转连接失败页；外层 `PikaWebView` 容器处理底/左右安全区与键盘避让，并仅对 `chat`/`auth` 留出顶部状态栏安全区涂 `--sidebar` 色（`embed` 上方已有原生顶栏，顶部边距为 `0`） |
| **原生双层侧滑容器（`PikaSwipeDeck`）** | P1 | 单一 Kotlin `ExpoView` 同时承载 Hub 与 Chat，在 UI 线程原生完成手势接管、`-20%` 视差跟手位移与松手回弹，仅将最终开关状态通过 `onOpenChange` 通知 JS |
| **`SharedPreferences("pika")` 直接读写** | P1 | 原样读写 Capacitor 既有键名（`state`、`appearance_mode`、`appearance_preset`、`connected_since`、`temporary_topic`），零迁移代码、零额外存储库 |
| **附件选择与拍照** | P1 | `WebChromeClient.onShowFileChooser` 将扩展名转为 MIME（未知放宽至 `*/*`）；不含图片时直接调 `OpenDocument`；含图片时向 RN 发事件由 `@expo/ui` 弹出跟随主题的附件 Sheet（拍照无需声明 `CAMERA` 权限 / Photo Picker / 文件选择器），零 Web 改动 |
| **安全单图拉取与剪贴板复制** | P2 | 单跳带 Profile Cookie 拉取 `/api/files/<id>`（3xx 重定向丢弃 Cookie）缓存至 `cacheDir/preview`；支持 `FileProvider` URI 写入 `ClipboardManager` 复制图片 |
| **后台保活、下载/打开、MediaStore 保存与 LAN 权限** | P3 | 原样移植 `GenerationKeepAliveService.kt`（沿用 `notify` + `setGenerating`，**前台静默由 Android 原生端按 Activity 前台生命周期判断**，绝不依赖网页 `document.hasFocus()`，因为原生弹层/导航页/设置页会夺走 WebView 焦点导致网页误判应用在后台）；移植 `HEAD` 探测 + 去 Cookie 重定向 + API 37+ `downloadLan` + `DownloadManager` + `FileProvider` `ACTION_VIEW`（放行 `/api/files/<id>` 与 `/api/assistants/<id>/knowledge/<docId>/file`）；移植 `saveFile` 写 MediaStore 与 `isLanHost`/`ACCESS_LOCAL_NETWORK` 检查 |

---

## 4. 跨层契约：`window.pikaNative.mobile` 与 S3 直传

### 4.1 嵌入模式与视觉兼容层（P1 落入 Web 端）
- 连接前写入 1 年期 Cookie `pika_embed=mobile; Path=/; Max-Age=31536000; SameSite=Lax` 并 `flush()`；[layout.tsx](../../../src/app/layout.tsx) SSR 输出 `<html data-embed="mobile">`。
- 隐藏 `AppSidebar`、`SearchDialog` 与设置页移动端 `InsetHeader`；对齐 16dp 边距、隐藏设置页重复 `<h1>`、20dp 分层卡片、**`60dp`** 聊天顶栏、系统字体与消痕。
- 聊天页内点击 `/settings/*`（含 `ExtensionToolCall.tsx:89`）在 `pikaNative.mobile` 存在时转调 `openNativeRoute(href)`。

### 4.2 `window.pikaNative.mobile` 可选接口（仅 `chat` 实例注入，追加至 `src/global.d.ts`）

```ts
interface PikaNativeMobile {
  openHub(): void;
  openNativeRoute(href: string): void;
  onHostEvent(listener: (event: MobileHostEvent) => void): () => void;
  // 以下在 P2 随实现一并定义：
  reportChatState(state: {
    assistantId: string | null;
    topicId: string | null;
    topicTitle: string | null;
  }): void;
  /** 原语 1：列表 / 分组单选 Sheet（模型 / 推理强度 / 翻译语言 / 对话目录） */
  openListSheet(payload: MobileListSheetRequest): Promise<string | null>;
  /** 原语 2a：工具总面板实时事件会话（含 onClose 供网页清理订阅） */
  openToolsSheet(
    snapshot: MobileToolsSnapshot,
    onAction: (action: MobileToolsAction) => void,
    onClose: () => void,
  ): { update(next: MobileToolsSnapshot): void; close(): void };
  /** 原语 2b：生图参数面板 */
  openImageParamsSheet(payload: MobileImageParamsRequest): Promise<MobileImageParamsResult | null>;
  /** 原语 3：原生单图全屏预览器（缩放、复制、编辑此图、保存、分享） */
  previewImage(payload: {
    url: string;
    filename: string;
    canEdit: boolean;
  }): Promise<{ action: "edit" } | null>;
}
```

### 4.3 原生资产与接口对齐细节
- **11 个厂商矢量图标（P2）**：对齐 [src/components/provider/vendor-icons/marks.tsx](../../../src/components/provider/vendor-icons/marks.tsx) 的 11 个厂商标志，在 Expo 端使用 `react-native-svg` 提供同源矢量组件供紧凑模型列表与默认模型页复用。
- **原生知识库 S3 预签名 POST 直传（P4）**：严格对齐 [src/lib/api/files.ts](../../../src/lib/api/files.ts#L64-L118)：当 `GET /api/files/limits` 返回 `directUpload: true` 时，走 `POST /api/files/presign` → **`POST` `FormData` 至 `post.url`（先追加全部 `post.fields`，`file` 字段必须放最后）** → `POST /api/files/complete`；若直传或完成失败则尽力调用 `DELETE /api/files/<id>` 释放配额预留。
- **原生记忆接口路径（P4）**：`GET /api/assistants/[id]/memories`、`PATCH /api/assistants/[id]/memories/[memoryId]`、`DELETE /api/assistants/[id]/memories/[memoryId]`。

---

## 5. 主题系统：构建期生成预设（不提交 git）+ Material You 注入

- **7 套预设构建期生成（`oklch` → `#rrggbb`，不提交 git）**：在 `native/mobile-expo/` 增加轻量脚本，把 [src/app/theme-tokens.css](../../../src/app/theme-tokens.css) 中的 7 套纯不透明 `oklch(...)` 预设色值转换为 `#rrggbb` 十六进制，生成 gitignored 的 `src/theme/presets.generated.ts`。将该生成步骤显式写进 `package.json` 的 `prebuild` / `start` / `typecheck` / `test` 脚本（统一使用 `pnpm run prebuild` 而非 `pnpm exec expo prebuild`）；服务端返回未知预设名时统一回退 `default`。
- **`default` 主题（Android 12+ Material You）**：读取 `useMaterialColors()` 并把初始色板直接写进文档开始注入脚本，通过 **`document.adoptedStyleSheets`** 注入全部活跃 WebView（优先级压过页面样式表，首帧不闪烁、不被覆盖）；切回 7 套预设时清空该 `CSSStyleSheet`。
- **数据库权威偏好与刷新**：登录后调用 `GET /api/account/preferences` 同步；原生修改主题、语言或字号后写好 DB/Cookie，向 WebView 发送单一 `{ type: "refresh" }` 事件触发 `router.refresh()`，使 `ThemeSync`、语言与字号一次性同步生效且不丢聊天池状态。

---

## 6. 关键风险与缓解

| 风险 | 影响 | 缓解策略 |
| --- | --- | --- |
| 网页确认式侧滑在主线程极度繁忙时的触感延迟 | 极端卡顿下首次右滑可能不响应 | `touchstart` 回调体极简（仅读 3 个属性并 postMessage，耗时 <1ms）；P1 在实体机流式输出长对话时实测响应手感 |
| `@expo/ui` 58 无 `AnimatedContent` 且列表缺编程式滚动 | 下钻动画与长话题列表滚动位置受限 | 弹层内为 Compose 组件（`react-native-reanimated` 无法直接驱动），下钻动画明确采用 **`@expo/ui` `AnimatedVisibility` + `animateContentSize`**；长话题列表选用 RN `FlatList`/`FlashList` 承接滚动控制 |
| 覆盖安装老版 Capacitor APK（含 32 位旧设备） | 服务器列表丢失或 32 位设备无法升级 | 直接沿用 `SharedPreferences("pika")` 键名、原包名与原签名，且 Release 同时发布 `arm64-v8a` 与 `armeabi-v7a` 双架构包；P5 实体机覆盖安装实测 |
