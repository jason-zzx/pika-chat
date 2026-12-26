# P2 技术设计：Expo 移动端主链路、全屏导航页与聊天全量原生弹层

> 所属子任务：`12-25-expo-mobile-core-nav-chat`
> 需求与验收：[prd.md](prd.md) · 总任务设计：[../12-25-expo-mobile/design.md](../12-25-expo-mobile/design.md) · UI 规格：[../12-25-expo-mobile/research/ui-spec.md](../12-25-expo-mobile/research/ui-spec.md)

---

## 1. 架构总览与边界

P2 在 P1 基座（`PikaWebView`、`PikaSwipeDeck`、`PikaPrefs`、主题预设生成、Web `data-embed="mobile"`）之上，用**单根状态机 + 原生覆盖栈**组装完整日常对话主链路，确保常驻 `ChatPage` 在整个会话期间绝不因页面切换而卸载或重建：

```
RootLayout (SafeAreaProvider + QueryClientProvider[AppState->focusManager] + PikaThemeProvider + SystemBarsSync)
└── AppShell (src/app/index.tsx — 状态机: booting | welcome | servers | connecting | incompatible | failed | auth | workspace)
    ├── [welcome / servers / connecting / incompatible / failed] -> 原生服务器管理流
    ├── [auth] -> Ephemeral PikaWebView(role="auth", /sign-in) + 切换服务器出口
    └── [workspace] -> PikaSwipeDeck(open={hubOpen}, requireWebSwipeOptIn={chatReady && !chatFailed})
        ├── Child 0: WorkspaceHub (60dp TopBar + AssistantRail + DemoUsage + Favorites/FlatList Topics + Extended FAB + BottomThumbBar)
        ├── Child 1: ChatHost (持久 PikaWebView(role="chat") + 原地 onFail 重试层)
        ├── Stack Overlays (叠放于上层，不卸载 PikaSwipeDeck):
        │     ├── GlobalSearchOverlay (全屏原生搜索页)
        │     ├── ServerListOverlay / ServerFormOverlay (已连接态打开的服务器管理流)
        │     └── EmbedSettingsOverlay (60dp 原生 TopAppBar + 临时 PikaWebView(role="embed"))
        ├── Modal Sheets (@expo/ui ModalBottomSheet):
        │     ├── AttachmentMenuSheet (P1 已有)
        │     ├── ServerSwitcherSheet / AccountSheet / QuickThemeSheet / TempSettingsMenuSheet
        │     ├── TopicActionSheet / RenameTopicDialog / AssistantActionSheet / DeleteConfirmDialog
        │     └── 方案 C: ListSheet (原语 1) / ToolsSheet (原语 2a) / ImageParamsSheet (原语 2b)
        └── Fullscreen Overlay: ImagePreviewOverlay (原语 3: PikaImageZoomView + 复制 / 编辑此图)
```

**关键设计决策与权衡**：
- **单根状态机 + 覆盖栈**：`ChatPage` 为单例 WebView，单根挂载 `PikaSwipeDeck` 让 `ChatPage` 始终处于视图树中，搜索/嵌入设置/服务器管理叠加于上层，返回时零重建、零闪烁，且全局分层 `BackHandler` 收敛于单一入口。
- **单图缩放使用自研 Kotlin `PikaImageZoomView`**：在 Android UI 线程用 `ScaleGestureDetector` + `GestureDetector` + `Matrix` + `ValueAnimator` 驱动 120 Hz 双指/双击/拖移/下滑关闭，不引入额外手势/动画库。
- **仅新增 1 个 npm 依赖**：`react-native-svg`（11 个厂商图标含线性渐变，Expo 调试态图标加载不支持 SVG 渐变；其余 M3 UI 图标使用 Android Vector Drawable XML 配合 `@expo/ui` `Icon` 原生着色）。

---

## 2. 自研 Kotlin 模块增量设计（`modules/pika-webview/`）

在 P1 模块上做 5 处精准扩展：

### 2.1 系统栏单一控制器（`PikaWebViewModule.kt`）
- 新增 `AsyncFunction("setSystemBarsStyle") { dark: Boolean, backgroundColor: String }`（`Queues.MAIN`）：
  - 解析 `backgroundColor` 设至 `activity.window.decorView.setBackgroundColor(...)`；
  - API 29+ 设 `window.isNavigationBarContrastEnforced = false`（消除系统浅色 + 应用深色时的底部白色遮罩条）；
  - `WindowCompat.getInsetsController(window, decor)` 同步设置 `isAppearanceLightStatusBars = !dark` 与 `isAppearanceLightNavigationBars = !dark`。
- **同步删除 `_layout.tsx` 中的 `expo-status-bar` `<StatusBar>`**，避免两处同时写状态栏标志互相打架；打开深黑 `ImagePreviewOverlay` 时切至 `dark = true, "#0b0c0e"`，关闭时恢复当前主题。

### 2.2 侧滑放行降级与打开导航页自动收键盘（`PikaSwipeDeck.kt`）
- 新增 Prop `requireWebSwipeOptIn: Boolean`（默认 `true`）：
  - `ChatHost` 传入 `requireWebSwipeOptIn={chatReady && !chatFailed}`；
  - 当 `!requireWebSwipeOptIn`（网页加载慢尚未 `ready` 或已 `onFail` 销毁）时，`onInterceptTouchEvent` 仍跳过左边缘 `≤ 32dp`，但**无需等待 `webSwipeAllowed`**，直接允许右滑拉出导航页。
- **拉出/打开导航页立即收键盘**：
  - 在 `PikaSwipeDeck.beginDrag`（`!isOpen` 时）与 `animateTo(targetOpen = true, ...)`（须置于 `reducedMotion` 早退分支之前）中直接在 Android UI 线程调用 `InputMethodManager.hideSoftInputFromWindow(windowToken, 0)`，无论是手势右滑还是点击按钮打开 Hub 均由原生单处同步收起软键盘（JS 端无需再重复调 `Keyboard.dismiss()`）。

### 2.3 命令式 `navigate`（含已关闭与加载中分支）与同源 `/s/*` 外开（`PikaWebView.kt`）
- **命令式 `navigate`**：在 `View(PikaWebView::class)` 新增 `AsyncFunction("navigate") { view: PikaWebView, path: String, searchHitQueueJson: String? -> view.navigate(path, searchHitQueueJson) }`：
  - 更新 `path = targetPath`、清空 `resumePath`；
  - **分支 1：`page == null`（已因 `onFail` 崩溃/断网关闭）**：设 `appliedPathProp = null` 并立即调 `update()` 重建 `ChatPage` 加载 `targetPath`（JS 侧同时清 `chatFailed` 撤掉失败重试页；此极少见路径下直接丢弃 `searchHitQueueJson`，URL `?m=<groupId>` 仍精准定位目标消息）；
  - **分支 2：`page != null && !page.booted`（尚在首次加载中）**：更新 `appliedPathProp = targetPath` 与 `page.lastVisitedPath = targetPath`，直接调 `page.webView.loadUrl(origin + targetPath)` 改载新路径（与现有 `go()` 保持一致）；
  - **分支 3：`page != null && page.booted && role == "chat"`**：更新 `appliedPathProp = targetPath`、`page.lastVisitedPath = targetPath`，始终向网页派发 `{ type: "hostEvent", event: { type: "navigate", path, searchHitQueue? } }`（不因 `appliedPathProp == path` 或 `webView.url == targetUrl` 跳过）。
- **同源 `/s/*` 拦截（全角色统一）**：在 `ManagedWebPage.Client.shouldOverrideUrlLoading` 中，当同源且 `url.path == "/s" || url.path?.startsWith("/s/") == true` 时（不限 `role`，聊天分享弹窗与嵌入「我的分享」页一并受益），若 `request.hasGesture()` 则启动 `Intent(Intent.ACTION_VIEW, url)` 并返回 `true`。
- **扩展 `CHAT_ONLY_MESSAGES`**：新增 `"chatState"`、`"draftKeys"`、`"listSheet"`、`"toolsSheetOpen"`、`"toolsSheetUpdate"`、`"toolsSheetClose"`、`"imageParamsSheet"`、`"previewImage"`，非 `chat` 实例一律静默丢弃。

### 2.4 安全单图拉取与剪贴板复制（新增 `PikaPreviewImage.kt`）
- **`fetchPreviewImage(origin: String, url: String, filename: String)`**（IO 线程执行）：
  1. 校验目标 URL 为 `http` / `https`（相对路径以 `origin` 解析）；
  2. 主线程读取当前 `origin` Profile Cookie；
  3. `HttpURLConnection`（`instanceFollowRedirects = false`，超时 20s）：仅首跳且目标 origin 等于 `origin` 时附带 `Cookie`；
  4. 遇 3xx 按 `Location` 跟随（最多 5 跳），**重定向后严禁携带 `Cookie` 头**；
  5. 仅接受 HTTP 200，流式写入 `cacheDir/preview/<uuid>.<ext>`，返回 `{ filePath, uri: "file://...", mimeType }`。
  6. **仅在 `OnCreate` 清理 `cacheDir/preview/` 旧缓存**（不在 `OnActivityDestroys` 清理），避免用户复制图片切到其他应用粘贴时文件已被删导致粘贴失败。
- **`copyImageToClipboard(filePath: String, filename: String)`**：
  - `filePath` 来自本模块 `fetchPreviewImage` 返回值，且 `FileProvider.getUriForFile` 本身已按 `pika_file_paths.xml` 限定目录，直接生成 `content://` URI 并调用 `ClipboardManager.setPrimaryClip(ClipData.newUri(contentResolver, filename, uri))`（不重复做冗余路径前缀校验）。

### 2.5 原生缩放图片视图（新增 `PikaImageZoomView.kt`）
- 注册为 `View(PikaImageZoomView::class)`，Props：`filePath: String`；Events：`onTap`、`onDismissDrag({ progress })`、`onDismiss`。
- 解码：API 28+ 用 `ImageDecoder`（自动处理 EXIF 旋转，并通过 `onHeaderDecoded` 将长边等比限幅至 `≤ 4096px` 防 OOM / GPU 纹理超限）；API 26–27 回退 `BitmapFactory` 采样解码；视图卸载时立即清空 `ImageView` drawable 释放位图。
- 手势：双指 `ScaleGestureDetector`（`1.0f..5.0f` 围绕双指中点缩放）、双击平滑 `ValueAnimator` 在 `1.0f ↔ 2.5f` 切换、单指放大时边界内平移、未放大（`scale <= 1.02f`）时向下拖动跟手缩小并派发 `onDismissDrag` 渐隐黑底，越过阈值（`> 120dp` 或快滑）触发 `onDismiss`，否则弹性复位；单击触发 `onTap` 切换控制条显隐。

---

## 3. 跨层契约：`window.pikaNative.mobile`（P2 扩展）与 Web 接入

### 3.1 `src/global.d.ts` 新增类型（零 `any`）
- `MobileHostEvent` 的 `navigate` 分支扩展为：
  `{ type: "navigate"; path: string; searchHitQueue?: { topicId: string; hits: string[]; current: string } }`
- `PikaNativeMobile` 追加 6 个方法：
  - `reportChatState(state: MobileChatState): void` — `{ assistantId: string | null; topicId: string | null; topicTitle: string | null; isTemporary: boolean }`
  - `reportDraftKeys(keys: string[]): void` — 网页 `useComposerStore.drafts` 中所有非空非临时草稿键（如 `"topic:<tid>"`、`"draft:<aid>"`），仅在非空键集合变更时上报
  - `openListSheet(payload: MobileListSheetRequest): Promise<{ value: string | null } | null>`
    - `{ value: string | null } | null` 区分「用户取消（`null`）」与「选中清空/自动项（`{ value: null }`）」；
    - `"models"` 项的 `vendorKey` 由 Web 侧先经 `resolvedVendorKey(model.vendorKey, model.modelId)` 解析后再传入；
    - 另支持 `"select"`（推理强度 / 翻译语言含 `checked`）与 `"chat-map"`（左右气泡对话目录）。
  - `openToolsSheet(snapshot: MobileToolsSnapshot, onAction: (action: MobileToolsAction) => void, onClose: () => void): { update(next: MobileToolsSnapshot): void; close(): void }`
    - `MobileToolsAction` 仅含真实网页业务动作：`toggleMemory`、`toggleKnowledge`、`selectSearchMode`、`toggleSkill`、`retrySkills`、`setMcpTools`、`retryMcp`（不含 `openRoute`——子视图右上角「管理」/「设置」由原生直接关闭弹层触发 `onClose` 并打开 `embed` 容器）。
  - `openImageParamsSheet(payload: MobileImageParamsRequest): Promise<MobileImageParamsResult | null>`
  - `previewImage(payload: { url: string; filename: string; canEdit: boolean }): Promise<{ action: "edit" } | null>`

### 3.2 `bridge-script.ts` 协议与单飞防重
- `openListSheet` / `openImageParamsSheet` / `previewImage` 在 `bridge-script.ts` 维护单个 `activeRpc`（因为弹层是模态的，快速连点时若已有同级 RPC 未结束直接返回 `Promise.resolve(null)`，不发重复请求，也无需原生顶替协议）；收到 `{ type: "rpcResult", reqId, result }` 后 resolve。
- `openToolsSheet` 登记 `activeToolsSession`，`update`/`close` 透传给原生；收到 `toolsSheetAction` 调 `onAction`，收到 `toolsSheetClosed` 清理并调 `onClose()`。
- **重载/崩溃防滞留**：原生端在 `ChatHost` 收到二次 `ready`（页面重载）或 `onFail` 时，主动关闭所有当前挂载的聊天弹层与图片预览（并调用 `cancelFileChooser` 取消挂起文件选择）。

### 3.3 Web 端接入点（全部由 `pikaNative?.mobile` / `embedded` 门控）
1. **[ChatView.tsx](../../../src/components/chat/ChatView.tsx)**：
   - `showAssistantPicker = !embedded && assistantId === undefined && activeTopicId === undefined`；
   - `useEffect` 监听 `(resolvedAssistantId, activeTopicId, topicDetail.data?.title, topicTitle, isTemporary)` 调用 `reportChatState(...)`（临时对话时 `topicId` / `topicTitle` 置 `null`、`isTemporary: true`）。
2. **[MobileEmbedBridge.tsx](../../../src/components/providers/MobileEmbedBridge.tsx)**：
   - 收到 `navigate` 时：若携带 `event.searchHitQueue` 先调用 [writeHitQueue](../../../src/lib/search-hit-queue.ts) 写入同话题命中队列；若目标路径为无话题 ID 草稿路由（`parseAssistantPath(path).topicId === undefined`）则同步调用 `useTemporaryTopicStore.getState().requestLeaveTemporaryTopic()`；再执行 `router.replace(event.path)`；
   - 订阅 `useComposerStore`（**挂载时必立即上报一次完整草稿键数组，空数组 `[]` 也要报**以清掉重载前的旧残留 + `subscribe` 监听）：提取所有 `!k.startsWith("temp-") && v.trim().length > 0` 的键排序后做浅比对，仅在键集合变化时调用 `mobile.reportDraftKeys(keys)`（零击键噪声）。
3. **[ModelPicker.tsx](../../../src/components/chat/ModelPicker.tsx)**：存在 `native?.mobile` 时跳过 `<Popover>`，构造含已解析 `resolvedVendorKey` 的 `models` payload 调 `openListSheet`。
4. **[Composer.tsx](../../../src/components/chat/Composer.tsx)**（`ReasoningEffortSelect`）、**[MessageActions.tsx](../../../src/components/chat/MessageActions.tsx)**（翻译语言）、**[ChatMapDialog.tsx](../../../src/components/chat/ChatMapDialog.tsx)**、**[SearchModePicker.tsx](../../../src/components/chat/SearchModePicker.tsx)**（打开时挂载内部 `NativeToolsSession` 实时 `update` 并在 `onClose` 卸载）、**[ImageParamsPicker.tsx](../../../src/components/chat/ImageParamsPicker.tsx)**、**[ImagePreviewDialog.tsx](../../../src/components/common/ImagePreviewDialog.tsx)**（仅 `!hasNavigation` 单图聊天分支）。

---

## 4. Expo 端核心数据流与状态机设计

### 4.1 主题、前台刷新与存储（`PikaThemeProvider` / `_layout.tsx` / `storage.ts`）
- `PikaThemeProvider` 暴露完整 `colors: PikaColorTokens`（19 个 M3 角色）供 RN 与 Compose 共享；
- `_layout.tsx` 将 `AppState` 绑定至 TanStack Query `focusManager.setFocused(status === "active")`，切回前台时导航页自动触发 `refetchOnWindowFocus`（即使无活跃生成任务）；
- `SharedPreferences("pika")` 读写：沿用既有键 `state`、`connected_since`、`appearance_mode`、`appearance_preset`、`temporary_topic`，新增 `resume_topic`（`{ serverId, assistantId, topicId, backgroundedAt }`）与 `last_assistant_by_server`（`Record<serverId, assistantId>`）。

### 4.2 快速冷启动、超时门禁、会话同步与服务器生命周期（`cold-start.ts` + `AppSession`）
1. **并发启动门禁（1 RTT，5 秒超时）**：
   - `ensureMobileEmbedCookie(origin)` 后，并发请求 `checkServerHealth(origin, { timeoutMs: 5_000 })` 与 `getSession(origin, { timeoutMs: 5_000 })`（`GET /api/auth/get-session` 未登录时返回 HTTP 200 `null`，不会触发 401 处理）；
   - 先检查 `health`：若健康请求返回且 `!isServerCompatible(health)`，直接进入 `incompatible` 拦截态（即使旧服务端 `getSession` 报错）；
   - 若健康检查或会话请求任一因网络错误/超时失败，进入 `failed` 重试态（严禁把网络失败误判成未登录）；
   - 若 `session === null` 进入 `auth` 态（`role="auth"` WebView `/sign-in`）；
   - **`connected_since` 读取规则**：冷启动、重试或重连当前 `lastServerId` 时**仅读取 `SharedPreferences("pika")` 既有 `connected_since`（缺失为 `0`），绝不覆写**；仅当切换到另一台服务器（`targetId !== lastServerId`）、`lastServerId` 为空或修改活跃服规范化 origin 时才写入 `connected_since = Date.now()`；
   - 若已登录，**不阻塞等待 `GET /api/assistants` 或 `GET /api/account/preferences`**，同步计算首屏路径：
     - `resumeTopic` 匹配 `serverId` 且 `now - backgroundedAt <= 30 * 60 * 1000` → `/assistant/<aid>/<tid>`；
     - 否则若 `lastAssistantByServer[serverId]` 存在 → `/assistant/<aid>`；
     - 否则 → `/`（服务端对已删话题/已删助手自动重定向，`/` 的 `<ChatView />` 在嵌入态隐藏 `AssistantPicker` 并自动落入首个助手）；
   - 立即进入 `workspace` 挂载 `ChatPage`，同时**后台异步**拉取 `GET /api/account/preferences`，若与本地缓存不同则更新 `PikaThemeProvider` + `SharedPreferences` 并同步 WebView。
2. **会话失效与退出登录**：
   - **三路会话失效检测**：任一原生 `apiFetch` 返回 `401`、`ChatHost` 的 `onLocation` 导航进入认证路径（`/sign-in`、`/sign-up`、`/setup`、`/two-factor`）、**或 `EmbedSettingsOverlay` 的 `onLocation` 导航进入认证路径** → 统一执行 `handleUnauthorized()`：关闭 `EmbedSettingsOverlay`（如有）、关闭 `ChatPage`、清空查询缓存与 `draftKeys`、关停所有弹层并切至 `auth` 态；
   - **认证成功**：`auth` WebView `onLocation` 离开认证路径 → 调 `getSession(origin)` 确认会话有效 → 切入 `workspace` 并后台同步 `GET /api/account/preferences`；
   - **原生退出登录（非访客）**：调用 `POST /api/auth/sign-out`（`apiFetch` 自动将服务端返回的过期 `Set-Cookie` 回写至当前 Profile，**严禁调用 `clearProfile`** 保留 `pika_embed=mobile`）→ `closeChatPage()` → `queryClient.clear()` → 清 `resume_topic` 与 `draftKeys` → 切至 `auth` 态。
3. **服务器增删改与切换规则（先卸载 Hub 防 401，先关页面再清 Profile）**：
   - **切换服务器**：先切 `connecting`（卸载 Hub 避免清缓存时发多余 401）→ `await closeChatPage()` → `queryClient.clear()` + 清 `draftKeys`；待健康检查与会话均通过后再按 `lastServerId !== server.id` 统一写入新 `lastServerId` 与 `connected_since = Date.now()`（首连失败后重试仍能正确更新，**绝不清 Profile**）；
   - **删除服务器**：若删除的是**当前正在连接的服务器**，**先**切目标界面（剩余服务器为空进 `welcome`，否则退至未连接态 `servers`，先卸载 Hub 防 401）→ `await closeChatPage()` → `queryClient.clear()`、清 `draftKeys` / `resume_topic` → **再** `await clearProfile(target.url)` 并清 `lastServerId`；删除非当前服务器直接 `await clearProfile(target.url)`；
   - **编辑服务器**：若编辑的是**当前正在连接的服务器**且规范化 origin 变化，**先**切目标界面（`connecting` 或 `servers`）→ `await closeChatPage()` → `queryClient.clear()`、清 `draftKeys` / `resume_topic` → **再** `await clearProfile(oldOrigin)`；仅当被编辑的是 `prev.lastServerId` 且 origin 变化时才将 `lastServerId` 置空（避免修改未连上的其他服时误清原服务器草稿），由 `connectToServer` 成功时统一写入新 `lastServerId` 与 `connected_since = Date.now()`；若编辑非当前服务器且 origin 变化，直接 `await clearProfile(oldOrigin)`；若仅改名则原地更新不重连、不清 Profile。

### 4.3 导航页同步刷新、草稿与 15s 活跃轮询（`features/hub/useHubData.ts`）
- QueryKey 均带 `(origin, userId)` 隔离；
- **状态优先级**：`(gen.pendingApprovalIds?.length ?? 0) > 0` →「等待确认」> 存在活跃 `gen` →「生成中」> `draftKeys.has("topic:" + topic.id)` →「草稿」> 相对时间；
- **助手新对话草稿提示**：因导航页覆盖整个输入框，只要 `draftKeys.has("draft:" + selectedAssistantId)`，右下角「新对话」Extended FAB 即显示主色草稿圆点；
- **刷新触发**：`hubOpen` 变为 `true`、`AppState` 回前台（`focusManager`）、`reportChatState` 报出新 `topicId` 或 `topicTitle` 变化、以及 15s 轮询（仅在 `hubOpen && activeCount > 0` 时运行）检测到活跃任务结束时刷新话题与收藏列表。

### 4.4 方案 C 原生弹层与分层返回栈
- **`ListSheet.tsx`**（原语 1）：`models` / `chat-map` 在 Compose `ModalBottomSheet` 内用单一 `RNHostView` 承载粘性搜索栏 + RN `FlatList`（直接渲染 `react-native-svg` 11 厂商图标）；`select` 用 Compose `ListItem`。
- **`ToolsSheet.tsx`**（原语 2a）：Compose `ModalBottomSheet` + Compose `<BackHandler enabled={stack.length > 1} onBack={popView} />` + `Box(animateContentSize())` + `AnimatedVisibility`（尊重减弱动效）；子视图右上角「管理」/「设置」由原生直接关闭 Sheet（回发 `toolsSheetClosed` 触发网页 `onClose`）并直接打开 `EmbedSettingsOverlay`。
- **`ImageParamsSheet.tsx`**（原语 2b）：Compose `ModalBottomSheet` + `FlowRow` + `FilterChip` + `OutlinedTextField` 实时校验 + ≥`48dp` 步进器 +「恢复默认」。
- **`ImagePreviewOverlay.tsx`**（原语 3）：深黑沉浸层、`PikaImageZoomView` 手势缩放与下滑关闭、顶栏关闭与文件名、底栏「复制」与条件显示「编辑此图」。
- **单一 RN `BackHandler` 返回链**：IME（系统）→ Compose `ModalBottomSheet`（Compose `BackHandler` 下钻 / 原生 dismiss）→ `ImagePreviewOverlay` → `EmbedSettingsOverlay`（先查 `embedCanGoBack`）→ `ServerForm` → `ServerList` → `GlobalSearch` → `Hub` → `Auth`（查 `authCanGoBack`）→ `Chat`（先查 `chatCanGoBack` 关页内浮层，否则退出桌面）。
