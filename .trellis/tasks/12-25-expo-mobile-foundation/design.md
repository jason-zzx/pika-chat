# P1 技术设计：Expo 移动端基座、WebView 原生模块与 Web 嵌入契约

> 所属子任务：`12-25-expo-mobile-foundation`（总任务：[12-25-expo-mobile](../12-25-expo-mobile/prd.md)）
> 参考实现：[spike/tauri-expo:native/spike-expo](../../tasks/archive/2026-12/12-22-native-tauri-expo-spike/research/phase2-expo.md) · [总任务 design.md](../12-25-expo-mobile/design.md) · [ui-spec.md](../12-25-expo-mobile/research/ui-spec.md)

---

## 1. 目标与边界

P1 交付后续 P2–P5 依赖的工程地基，拆为四块且每块可独立测试：
1. **后端 2 处极简接口补充**：`GET /api/health` 返回 `mobileApi: 1`、`GET /api/account/preferences` 读取当前用户主题偏好。
2. **Web 端移动嵌入模式与视觉兼容层**：通过 `pika_embed=mobile`（SSR 输出 `<html data-embed="mobile">`）和可选 `window.pikaNative.mobile` 实现嵌入适配、视觉消痕、网页侧 `/settings/*` 拦截、`NavigationProvider` 分区返回与 Host → Web 事件处理。
3. **Expo CNG 并行工程（`native/mobile-expo/`）**：独立 `pnpm-workspace.yaml`（`nodeLinker: hoisted`，无 `.npmrc`）、开发包名 `io.github.jasonzzx.pikachat.dev`、`singleTask`、`prebuild` 脚本把 `theme-tokens.css` 的 7 套纯不透明 `oklch` 转为 `#rrggbb` 生成 gitignored 预设表、API 客户端、双语/主题底座，以及含**最小可滑动侧滑容器**的 P1 真机验证页。
4. **自研 Kotlin WebView 原生模块（`modules/pika-webview/`）**：继承 spike 已验证的 `ExpoView` + `androidx.webkit:webkit:1.17.1`，拆清 `ChatPage` 单例与 `EphemeralPage`（`embed`/`auth`）生命周期、`OnActivityDestroys` 销毁清理、全角色基础注入 + 原生按角色过滤、Host 事件队列、`adoptedStyleSheets` 动态取色、顶部状态栏安全区、`SharedPreferences("pika")` 读写、`onShowFileChooser` + `@expo/ui` 附件菜单与 4 条件网页确认式右滑。

**回归范围声明**：Web 新增的移动嵌入逻辑均由 `pika_embed=mobile` / `pikaNative.mobile` 门控；唯 `overlay-dismiss.ts` 纳入斜杠菜单与分享多选由桌面端和旧 Android 共用，会提升两端的 Escape/Back 关闭体验，须在桌面端与 Web 测试中一并回归验证。

---

## 2. 后端改动设计（2 处）

### 2.1 `GET /api/health` 新增 `mobileApi`
- 文件：[src/server/services/health.service.ts](../../../src/server/services/health.service.ts)
- 改动：导出 `export const MOBILE_API_VERSION = 1;`，`checkHealth()` 返回 `{ ok: true, version: pkg.version, mobileApi: MOBILE_API_VERSION }`。
- 测试：更新/补充 health service 与 route 单测验证返回 `mobileApi: 1`。

### 2.2 `GET /api/account/preferences` 读取主题偏好
- 文件：[src/app/api/account/preferences/route.ts](../../../src/app/api/account/preferences/route.ts)
- 改动：复用已有 [getUserThemePreference](../../../src/server/services/user-preferences.service.ts#L20) 新增 `GET`：
  ```ts
  export const GET = withErrorHandling(async (request) => {
    const actor = await requireActor(request.headers);
    const preference = await getUserThemePreference(actor.userId);
    return Response.json({
      themeMode: preference.mode,
      themePreset: preference.preset,
    });
  });
  ```
- 测试：补充路由测试验证未登录返回 `401`、已登录返回与数据库一致的 `{ themeMode, themePreset }` 且 `PATCH` 后立即读到最新值。

---

## 3. Web 端嵌入契约与视觉兼容层设计

### 3.1 嵌入标记常量与 SSR 落地
- 新增 `src/lib/embed.ts`：`EMBED_COOKIE_NAME = "pika_embed"`、`EMBED_MOBILE_VALUE = "mobile"`、`isMobileEmbedCookie(value)`、`isMobileEmbedDocument()`。
- [src/app/layout.tsx](../../../src/app/layout.tsx)：读取 `pika_embed === "mobile"` 在 SSR 输出 `<html data-embed="mobile">`（覆盖 `(app)` 与 `(auth)` 全部路由，零水合闪烁）。
- [src/app/(app)/layout.tsx](../../../src/app/(app)/layout.tsx)、[src/hooks/use-instance-mode.tsx](../../../src/hooks/use-instance-mode.tsx)、[src/components/layout/AppShell.tsx](../../../src/components/layout/AppShell.tsx)：
  - `InstanceMode` 增加可选 `embedded?: boolean`；
  - `AppShell` 在 `embedded` 时不渲染 `<AppSidebar>` 与 `<SearchDialog>`，且移除桌面 inset 边框与移动端顶部安全区 border（顶部状态栏安全区已由原生留出并涂 `--sidebar` 色）。
- [src/app/(app)/settings/layout.tsx](../../../src/app/(app)/settings/layout.tsx)：`isMobileEmbedCookie(...)` 为真时跳过移动端 `<InsetHeader title={t("settingsNav.label")} className="md:hidden" />`。
- [src/components/layout/InsetHeader.tsx](../../../src/components/layout/InsetHeader.tsx)：`embedded` 为真时左按钮渲染 `48×48px` 热区菜单图标并调 `window.pikaNative?.mobile?.openHub()`。

### 3.2 `[data-embed="mobile"]` 视觉兼容层
在 [src/app/globals.css](../../../src/app/globals.css) 新增 `[data-embed="mobile"]` 作用域规则，搭配 3 个公共容器的 `data-slot` 标记：
- [PageContainer.tsx](../../../src/components/layout/PageContainer.tsx)（`data-slot="page-container"`）：嵌入态 `px-4 pt-2 pb-8 gap-4`（16dp 边距与节奏）。
- [PageHeader.tsx](../../../src/components/layout/PageHeader.tsx)（`data-slot="page-header"`）：嵌入态隐藏重复 `h1`（无 `description` 时整体隐藏）。
- [SettingsCard.tsx](../../../src/components/settings/SettingsCard.tsx)（`data-slot="settings-card"`）：嵌入态 `rounded-[20px]`、去 `shadow-xs`、边框弱化。
- [InsetHeader.tsx](../../../src/components/layout/InsetHeader.tsx)：嵌入态固定 `min-h-15`（`60px`），匹配原生 `60dp` `TopAppBar`。
- 通用消痕：系统无衬线字体、隐藏滚动条、关闭点击高亮蓝框、非消息正文/输入框禁长按选字。

### 3.3 `overlay-dismiss.ts`、斜杠菜单/分享栏 Escape 与 `NavigationProvider` 分区返回
- [src/lib/overlay-dismiss.ts](../../../src/lib/overlay-dismiss.ts)：`DISMISSIBLE_OVERLAY_SELECTOR` 追加 `[data-pika-overlay="open"]`，`MutationObserver` 的 `attributeFilter` 追加 `"data-pika-overlay"`。
- **独立处理 Escape（不挂 `document`）**：
  - [use-slash-menu.tsx](../../../src/components/chat/use-slash-menu.tsx)：`menu` 容器 `div[role="listbox"]` 挂 `data-pika-overlay="open"` 与自身 `onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}`（解决原监听只在 `<textarea>` 导致 `dismissTopOverlay()` 发给菜单容器的 Escape 无法关闭菜单的缺陷）。
  - [ShareSelectionBar.tsx](../../../src/components/share/ShareSelectionBar.tsx)：根节点挂 `data-pika-overlay="open"` 与 `tabIndex={-1}` 及自身 `onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}`。
- [src/components/providers/NavigationProvider.tsx](../../../src/components/providers/NavigationProvider.tsx)：在 `syncNativeCanGoBack()` 与 `goBack()` 通过 `isMobileEmbedDocument()` 分三区处理：
  - `mode === "auth"`：`overlayOpen || authStack.length > 1`（保留注册/2FA 退回登录页）；
  - `settingsStack !== null`：`overlayOpen || settingsStack.length > 1`（保留 `/settings/providers/[configId]` 退回列表，顶层设置 Tab 返回 `false` 交由原生关闭临时 `embed` WebView）；
  - `mode === "app" && settingsStack === null`（`chat`）：仅 `overlayOpen`（停用 `workspaceStack`）。

### 3.4 `src/global.d.ts`（P1 最小集合）与 `MobileEmbedBridge`
- [src/global.d.ts](../../../src/global.d.ts) 在 P1 仅追加本阶段使用的成员（`reportChatState` 与 4 个弹层方法留待 P2 随实现一起定义）：
  ```ts
  type MobileInvalidateDomain =
    | "assistants" | "topics" | "models" | "preferences"
    | "memories" | "knowledge" | "mcp" | "skills" | "search" | "files";

  type MobileHostEvent =
    | { type: "navigate"; path: string }
    | { type: "invalidate"; domains: MobileInvalidateDomain[] }
    | { type: "refresh" };

  interface PikaNativeMobile {
    openHub(): void;
    openNativeRoute(href: string): void;
    onHostEvent(listener: (event: MobileHostEvent) => void): () => void;
  }
  ```
- 导出真实 QueryKey 工厂以防硬编码漂移：`use-mcp.ts` 导出 `mcpKeys`（`all: (userId) => ["mcp", userId] as const`）、`use-skills.ts` 导出 `skillKeys`（`all: (userId) => ["skills", userId] as const`）、`use-knowledge.ts` 新增 `all: (userId) => ["knowledge", userId] as const` 并导出 `knowledgeKeys`。
- 新增 `src/components/providers/MobileEmbedBridge.tsx`（挂载于 `AppProviders`，仅 `native?.mobile` 存在时激活）：
  1. `document` 捕获 `click` 监听：点击同源 `/settings` 或 `/settings/*` 链接时 `preventDefault()` + `stopPropagation()` + `native.mobile.openNativeRoute(href)`。
  2. 订阅 `native.mobile.onHostEvent`：
     - `navigate` → `router.replace(event.path)`；
     - `refresh` → `router.refresh()`（原生写好 DB/Cookie 后发此单一事件，让 `RootLayout`/`AppLayout` 重新水合 `ThemeSync`、语言与 `data-chat-size`，绝不会因 `ThemeSync` 旧状态在切后台后回弹）；
     - `invalidate` → 按精确 QueryKey 工厂映射失效：
       - `assistants` → `assistantKeys.all`
       - `topics` → `assistantKeys.all` + **`topicKeys.all`**
       - `models` → `availableModelKeys.all` + `providerConfigKeys.all`
       - `preferences` → `modelPreferencesKeys.all`
       - `memories` → `memoryKeys.all(userId)`
       - `knowledge` → `knowledgeKeys.all(userId)`（`["knowledge", userId]`）
       - `mcp` → `mcpKeys.all(userId)`（`["mcp", userId]`）
       - `skills` → `skillKeys.all(userId)`（`["skills", userId]`）
       - `search` → `searchProviderKeys.all`
       - `files` → `fileKeys.all`

---

## 4. Expo CNG 工程与构建期主题生成设计（`native/mobile-expo/`）

### 4.1 目录结构（无自定义 Config Plugin、无 `.npmrc`）
```
native/mobile-expo/
├── .gitignore                      # 忽略 android/, src/theme/presets.generated.ts, node_modules/
├── pnpm-workspace.yaml             # packages: [] + nodeLinker: hoisted + minimumReleaseAgeExclude
├── package.json                    # generate:themes, prebuild, prestart, pretypecheck, pretest
├── app.config.ts                   # 开发包名 io.github.jasonzzx.pikachat.dev, intentFilters(MCP OAuth), expo-build-properties
├── tsconfig.json
├── metro.config.js
├── scripts/
│   └── generate-presets.mjs        # 解析 ../../src/app/theme-tokens.css 7 套纯不透明 oklch -> #rrggbb
├── modules/pika-webview/
│   ├── expo-module.config.json
│   ├── index.ts
│   └── android/
│       ├── build.gradle            # androidx.webkit:webkit:1.17.1 + androidx.activity:activity-ktx
│       └── src/main/
│           ├── AndroidManifest.xml # FileProvider + <queries>(VIEW content:*/* & IMAGE_CAPTURE), 不声明 CAMERA
│           ├── res/xml/pika_file_paths.xml
│           └── java/io/github/jasonzzx/pikawebview/
│               ├── PikaPrefs.kt
│               ├── PikaSwipeDeck.kt # 原生双层侧滑容器（同时承载 Hub 与 Chat，UI 线程跟手与回弹）
│               ├── PikaWebView.kt
│               └── PikaWebViewModule.kt
└── src/
    ├── lib/
    │   ├── storage.ts              # 基于 PikaWebView prefs 读写 SharedPreferences("pika")
    │   ├── api.ts                  # fetch(credentials:"omit") + Profile Cookie + Origin + Set-Cookie 回写 + 401
    │   └── bridge-script.ts        # 按 role + 初始动态色生成文档开始注入脚本（含事件队列与 4 条件确认侧滑）
    ├── theme/
    │   ├── presets.generated.ts    # (gitignored) 构建期生成
    │   ├── dynamic-tokens.ts       # Material You ColorScheme -> WebView CSS 变量映射表 (ui-spec §2.2)
    │   └── PikaThemeProvider.tsx   # @expo/ui Host + default 动态取色 / 7 预设 colorOverrides
    ├── i18n/                       # zh-CN / en
    ├── components/
    │   └── AttachmentMenuSheet.tsx # @expo/ui 跟随主题的附件选择 Bottom Sheet
    └── app/
        ├── _layout.tsx
        └── index.tsx               # P1 真机/模拟器验证调试页（挂载 PikaSwipeDeck 实测，P2 替换为正式主工作区）
```

### 4.2 构建期 `oklch` → `#rrggbb` 生成脚本（`scripts/generate-presets.mjs`）
- 7 套命名预设在 `theme-tokens.css` 中均为纯不透明 `oklch(L C H)`（仅默认深色主题含透明度，不在 7 套预设中），脚本无需透明度分支，纯 Node 实现标准 CSS Color 4 `oklch` → OKLab → linear sRGB → `#rrggbb`。
- 不重复做预设清单校验（`pnpm check:themes` 已覆盖），直接输出 gitignored `src/theme/presets.generated.ts`；单测验证代表性色值转换精度（误差 ≤ 1/255）。
- `package.json` 钩子：`"generate:themes": "node scripts/generate-presets.mjs"`、`"prebuild": "pnpm run generate:themes && expo prebuild --platform android --no-install"`、`"prestart"`/`"pretypecheck"`/`"pretest"` 均先执行 `generate:themes`。

### 4.3 Manifest 与 `app.config.ts`
- `app.config.ts`：
  - `android.package = "io.github.jasonzzx.pikachat.dev"`（P5 切回 `io.github.jasonzzx.pikachat`）；
  - 保留 Expo 默认 `launchMode: "singleTask"`（MCP OAuth 与防多实例必需）；
  - `android.intentFilters` 声明 `io.github.jasonzzx.pikachat://mcp/oauth/return`；
  - `expo-build-properties`：`usesCleartextTraffic: true`、`useLegacyPackaging: true`、`minSdkVersion: 26`。
- `modules/pika-webview/android/src/main/AndroidManifest.xml`：直接声明 `FileProvider`（`authorities="${applicationId}.fileprovider"` + `pika_file_paths.xml` 暴露 `camera/`、`share/`、`open/`、`preview/`）与 `<queries>`（`ACTION_VIEW` + `IMAGE_CAPTURE`）；**绝不声明 `CAMERA` 权限**。

---

## 5. 自研 Kotlin WebView 原生模块详细设计（`modules/pika-webview/`）

### 5.1 生命周期、Cookie 写入时机与 Profile 清理
- **`ChatPage`（`role == "chat"`，同 origin 单例）**：跨视图复用，挂接时 `parent.endViewTransition(webView)` 防空白；`PikaWebViewModule` 注册 **`OnActivityDestroys { ChatPage.close() }`**，防止系统语言/显示大小变化重建 Activity 时单例仍绑着已销毁 Activity。
- **`EphemeralPage`（`role == "embed" | "auth"`）**：绑定单个 `PikaWebView` 视图，同 origin 共享 Profile Cookie，`OnViewDestroys` 立即 `destroy()`，绝不影响 `ChatPage`。
- **何时写入 `pika_embed=mobile`**：每次连接/切换/冷启动打开服务器前，TS 连接入口统一调用 `PikaWebView.setCookies(origin, ["pika_embed=mobile; Path=/; Max-Age=31536000; SameSite=Lax"])`（内部立刻 `flush()`）后再挂载 WebView。
- **如何清空 Profile（`clearProfile(origin)`）**：沿用 `PikaHostPlugin.kt:482-488` 已验证方式——`profile.cookieManager.removeAllCookies(null)` + `flush()` + `profile.webStorage.deleteAllData()`，绝不对已加载 Profile 调用 `ProfileStore.deleteProfile`（会抛异常）。
- **键盘避让与分角色顶部安全区**：外层 **`PikaWebView`（`ExpoView`）** 的 `OnApplyWindowInsetsListener` 读取 `systemBars() or displayCutout() or ime()`：
  - 将 `left`、`right`、`bottom` 设在**外层 `PikaWebView` 容器自身的 `setPadding(...)`**（绝不设在内部 `WebView` 上，因为 `WebView` 不会按自身 padding 压缩网页视口；设在外层容器才能让 `MATCH_PARENT` 的子 `WebView` 随软键盘收缩，延续 spike 已验证行为）；
  - **顶部状态栏安全区按角色区分**：仅 `role == "chat" || role == "auth"` 时将 `top = covered.top` 设在外层容器并把容器背景涂为当前 `--sidebar` / `surfaceContainer` 色（避免 `WindowInsetsCompat.CONSUMED` 吞掉状态栏安全区导致聊天顶栏被状态栏覆盖）；**`role == "embed"` 时 `top = 0`**（其上方已有原生 `60dp` `TopAppBar` 处理状态栏，避免多出一条空白）。

### 5.2 注入脚本：首包握手、事件缓存队列、`adoptedStyleSheets` 与角色过滤
- **按角色注入原则**：
  - 所有 3 种角色均注入必需基础方法（`serverName`、`appVersion`、`connectedSince`、`notify`、`showServerMenu`、`openServers`、`navigation`）；**所有可选能力 `setGenerating` / `setTemporaryTopic` / `shareLink` / `shareFile` / `saveFile` / `mcpOAuth` 在 P3 真正实现前均不注入**；
  - Kotlin `WebMessageListener` 校验 `sourceOrigin == origin` 与 `isMainFrame`，当 `role != "chat"` 时静默丢弃 `notify`（及 P3 后的 `setGenerating`、`setTemporaryTopic`）；
  - `window.pikaNative.mobile` 仅注入 `role == "chat"`。
- **防启动丢消息队列**：
  - 注入脚本立即 `post({ type: "ready" })` 绑定 `JavaScriptReplyProxy`；
  - 维护 `pendingHostEvents = []`，在 `MobileEmbedBridge` 调用 `onHostEvent(listener)` 前收到的 `navigate`/`invalidate`/`refresh` 全部暂存队列，首次订阅时按序同步回放。
- **首帧无闪烁动态色（`adoptedStyleSheets`）**：
  - 生成注入脚本时直接把当前 `default` 主题 M3 变量（或预设时为 `null`）序列化为初始常量，创建单个 `CSSStyleSheet` 追加到 `document.adoptedStyleSheets`（在 CSS 级联中后于页面 `<link>` 样式表，同优先级必胜、首帧不闪）；收到 Host `applyDynamicTheme(tokens | null)` 时调用 `sheet.replaceSync(...)` 即时更新或清空。

### 5.3 原生双层侧滑容器（`PikaSwipeDeck.kt`）与 4 条件网页确认式右滑
- **为什么在 Kotlin 原生层做双层容器**：不每帧跨 JS 桥、无需引入手势库或动画库，`ChatPage` 收到 `swipeAllow(true)` 后直接在 Android UI 线程通知父容器 `PikaSwipeDeck`，消除额外桥接延迟，跟手帧率跑满 120 Hz。
- **注入脚本（`role == "chat"`）**：
  - 缓存 `let chatHasOverlay = false`（随 `navigation.setCanGoBack(v)` 同步更新）；
  - 被动捕获 `touchstart` 监听同时检查：① 祖先无 `overflow-x: auto|scroll && scrollWidth > clientWidth + 1 && scrollLeft > 0`；② 祖先无 `touch-action: none` 或 `pan-x`（如 Mermaid）；③ `!chatHasOverlay`；④ `window.getSelection()?.isCollapsed !== false`。全部通过才发送 `{ type: "swipeAllow", allowed: true }`；`touchend`/`touchcancel` 发送 `false`。
- **`PikaSwipeDeck`（`ExpoView`，承载 Child 0 = Hub 与 Child 1 = Chat `PikaWebView`）**：
  - 每次 `ACTION_DOWN` 立即复位 `swipeAllowed = false` 并记录起点 `(downX, downY)`；
  - **聊天 → 导航（`!isOpen`）**：起点 `downX > 32dp`、收到 `swipeAllowed == true` 且水平右拖越过 `touchSlop`（`dx > |dy| * 1.35`）时 `onInterceptTouchEvent` 返回 `true` 接管手势；**一旦进入 `isDragging = true`，忽略网页因 `ACTION_CANCEL` 补发的 `swipeAllow(false)`**；跟手平移 Child 1（`0 → width`）与 Child 0（`-0.20 * width → 0`）；松手按位移/速度执行原生 M3 Emphasized 动画回弹或展开，稳定后通过 `onOpenChange(open)` 通知 JS。
  - **导航 → 聊天（`isOpen`）**：触摸未落在可横滚子视图（顶部 `AssistantRail`）且水平左拖越过阈值时原生接管，把 Child 1 从 `width → 0` 拉回并稳定后触发 `onOpenChange(false)`。
  - 支持 `open: boolean` 属性由 JS 按钮（顶栏按钮、点击话题、返回键）驱动同一套原生动画。P1 验证页直接挂载 `PikaSwipeDeck`（底层调试 Hub + 顶层 `ChatPage`）上真机实测。

### 5.4 `onShowFileChooser` + MIME 转换 + `@expo/ui` 附件菜单
- Kotlin 收到 `WebChromeClient.onShowFileChooser(webView, callback, params)`：
  1. 先取消任何旧挂起回调（`pending?.onReceiveValue(null)`），保存新 `requestId` 与 `callback`；
  2. **扩展名 → MIME 转换**：遍历 `params.acceptTypes`（逗号拆分、去空白），以 `.` 开头的扩展名通过 `MimeTypeMap.getSingleton().getMimeTypeFromExtension(...)` 转 MIME；若任一项无法映射（如 `.md`），将文件选择器的 MIME 列表放宽为 `arrayOf("*/*")`；
  3. **判定可选模式**：
     - 含图片（`image/*` 或图片扩展名或 `*/*`）且含其他类型 → 发 `onFileChooserRequest({ requestId, modes: ["camera", "photo", "file"], multiple, mimeTypes })` 给 RN 弹出 `@expo/ui` `AttachmentMenuSheet`；
     - 仅图片 → 发 `modes: ["camera", "photo"]` 给 `@expo/ui` `AttachmentMenuSheet`；
     - **不含图片（如 `.zip` 技能上传）** → 不弹菜单、不显示拍照/相册，直接启动 `OpenDocument` / `OpenMultipleDocuments`！
  4. 用户在 `@expo/ui` Sheet 选择后调用 `resolveFileChooser(requestId, mode)` 触发对应 `ActivityResultLauncher`（拍照写 `cacheDir/camera/<uuid>.jpg` 经 `FileProvider` 传入 `TakePicture`；相册用 Photo Picker；文件用 `OpenDocument`）；用户点遮罩或按返回取消时必调 `cancelFileChooser(requestId)` 执行 `callback.onReceiveValue(null)`。
