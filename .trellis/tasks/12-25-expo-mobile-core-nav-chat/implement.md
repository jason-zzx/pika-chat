# P2 实施计划：Expo 移动端主链路、全屏导航页与聊天全量原生弹层

> 所属子任务：`12-25-expo-mobile-core-nav-chat`
> 需求与验收：[prd.md](prd.md) · 技术设计：[design.md](design.md)

---

## 1. 有序实施清单（按可独立验证提交点拆分）

### 阶段 A · Web 端 `PikaNativeMobile` 契约、草稿/搜索队列与方案 C 可选分支（提交点 1）
- [x] 扩展 [src/global.d.ts](../../../src/global.d.ts)：补齐 `MobileHostEvent` 的可选 `searchHitQueue`、`MobileChatState`、`MobileListSheetRequest`、`MobileToolsSnapshot`、`MobileToolsAction`（不含 `openRoute`）、`MobileImageParamsRequest`、`MobileImageParamsResult` 及 `PikaNativeMobile` 6 个 P2 方法（含 `reportChatState` 与 `reportDraftKeys`，零 `any`）。
- [x] 更新 [src/components/chat/ChatView.tsx](../../../src/components/chat/ChatView.tsx) 与 [src/components/providers/MobileEmbedBridge.tsx](../../../src/components/providers/MobileEmbedBridge.tsx)：
  - 嵌入态强制隐藏 `AssistantPicker`（`!embedded`）；
  - 接入 `reportChatState({ assistantId, topicId, topicTitle, isTemporary })`；
  - `MobileEmbedBridge` 订阅 `useComposerStore`：首次挂载必上报一次完整草稿键列表（含空数组 `[]`），后续仅在非空非临时草稿键集合变化时调用 `reportDraftKeys(keys)`；
  - `MobileEmbedBridge` 处理 `navigate` 时：如有 `searchHitQueue` 先调用 `writeHitQueue`，若为草稿路径同步触发离开临时对话，再 `router.replace`。
- [x] 为 7 个聊天弹窗接入 `pikaNative.mobile` 可选分支并补齐单测（确认浏览器/桌面端零回归，mobile 存在时跳过 Web 弹窗并正确回调）：
  - [src/components/chat/ModelPicker.tsx](../../../src/components/chat/ModelPicker.tsx)（`openListSheet` `kind: "models"`，传入已 `resolvedVendorKey` 解析的厂商键）
  - [src/components/chat/Composer.tsx](../../../src/components/chat/Composer.tsx)（`ReasoningEffortSelect` → `openListSheet` `kind: "select"`）
  - [src/components/chat/MessageActions.tsx](../../../src/components/chat/MessageActions.tsx)（翻译语言 → `openListSheet` `kind: "select"`）
  - [src/components/chat/ChatMapDialog.tsx](../../../src/components/chat/ChatMapDialog.tsx)（`openListSheet` `kind: "chat-map"`）
  - [src/components/chat/SearchModePicker.tsx](../../../src/components/chat/SearchModePicker.tsx)（`openToolsSheet` 实时事件会话 + `update` + `onClose` 清理）
  - [src/components/chat/ImageParamsPicker.tsx](../../../src/components/chat/ImageParamsPicker.tsx)（`openImageParamsSheet`）
  - [src/components/common/ImagePreviewDialog.tsx](../../../src/components/common/ImagePreviewDialog.tsx)（单图聊天路径 → `previewImage`；多图 `FilesScreen` 不变）
- [x] 校验：`pnpm lint && pnpm typecheck && pnpm check:themes && pnpm test && pnpm --dir native/shell-ui test && pnpm --dir native/desktop typecheck`。

### 阶段 B · Kotlin 原生模块增量与 Expo 基础设施（提交点 2）
- [x] 在 `native/mobile-expo/` 安装兼容 Expo SDK 58 的 `react-native-svg`，并添加所需 Material Symbols Rounded Android Vector Drawable XML 图标至 `native/mobile-expo/assets/icons/`。
- [x] 扩展 `native/mobile-expo/modules/pika-webview/`：
  - `PikaWebViewModule.kt`：新增 `setSystemBarsStyle`、`fetchPreviewImage`、`copyImageToClipboard`；`PikaWebView` 新增命令式 `navigate(path, searchHitQueueJson?)`；`PikaSwipeDeck` 新增 `requireWebSwipeOptIn` prop；注册 `PikaImageZoomView`；**仅在 `OnCreate` 清理 `cacheDir/preview/`**；
  - `PikaSwipeDeck.kt`：`requireWebSwipeOptIn == false` 时跳过网页放行等待直接允许右滑（仍避开 `≤ 32dp` 左边缘）；右滑开始拖动及 `animateTo(targetOpen = true)`（置于 `reducedMotion` 早退前）在 UI 线程主动收起软键盘；
  - `PikaWebView.kt`：同源 `/s/*` 链接全角色统一走 `ACTION_VIEW` 系统浏览器打开；`navigate` 完整覆盖 3 态——`page == null` 重建页面（丢弃搜索队列）、`!booted` 直接 `loadUrl`、`booted` 始终发 `hostEvent: navigate`（含可选 `searchHitQueue`）并更新 `lastVisitedPath`；`CHAT_ONLY_MESSAGES` 补齐 P2 消息类型；
  - 新增 `PikaPreviewImage.kt`（单跳带 Profile Cookie、3xx 重定向去 Cookie、落盘 `cacheDir/preview`、`FileProvider` 写入 `ClipboardManager`）；
  - 新增 `PikaImageZoomView.kt`（双指 1×–5× 缩放、双击 1×↔2.5×、放大拖移、未放大下滑关闭与 `onDismissDrag`、单击显隐控制条、限幅 `4096px` 防 OOM）；
  - 更新 `modules/pika-webview/index.ts` TS 声明。
- [x] 扩展 Expo 基础层与单测：
  - `src/theme/PikaThemeProvider.tsx` 暴露完整 `colors: PikaColorTokens`；`src/app/_layout.tsx` **移除 `expo-status-bar` `<StatusBar>`**，改由 `setSystemBarsStyle` 单源控制系统栏，并接入 `AppState` → TanStack Query `focusManager`；
  - `src/lib/storage.ts` 补齐服务器列表写入、`connected_since`（冷启动/重试只读不写，切服/改 origin 才更新）、`resume_topic`、`last_assistant_by_server`；
  - `src/lib/api.ts` 补齐认证（连接阶段 `health` 与 `getSession` 设 5 秒超时）/助手/话题/活跃生成/搜索/Demo 用量/主题偏好 PATCH 接口；
  - `src/lib/bridge-script.ts` 补齐 P2 6 个 `pikaNative.mobile` 方法、单飞防重 RPC 与 Tools 实时会话协议及单测；
  - 新增纯逻辑模块及 Vitest 单测：`src/lib/cold-start.ts`（30 分钟窗口与本地首屏路径解析）、`src/lib/search-highlight.ts`、`src/lib/relative-time.ts`、`src/lib/image-validation.ts`；
  - 完善 `src/i18n/index.ts` 双语（`zh-CN` / `en`）文案字典。

### 阶段 C · 服务器管理、`mobileApi` 门禁、登录与会话失效同步及基础 `embed` 容器（提交点 3）
- [x] 实现服务器管理流（`src/features/servers/`）：`WelcomeScreen`、`ServerListScreen`、`ServerFormScreen`（含 `mobileApi` 拦截提示、不可达「重试 / 仍然保存」）、`ConnectingScreen`（连接中 / 版本不兼容拦截 / 失败重试）、`ServerSwitcherSheet`；落实 Profile 生命周期与**删除/改址正在连接服务器时先 `closeChatPage()` 再 `clearProfile()` 及正确退回目标页**。
- [x] 实现快速冷启动与认证同步：并发 `health` + `get-session`（5 秒超时，任一失败进重试页）、冷启动/重试保留已有 `connected_since`、后台同步 `account/preferences`、不阻塞等 `assistants`；`role="auth"` 登录成功同步；`401` 及 `chat` / `embed` WebView 跳入 `/sign-in` 等认证页三路切回 `auth`；原生退出登录不调 `clearProfile`（保留 `pika_embed=mobile`）。
- [x] 实现基础临时 `embed` 设置容器（`src/features/embed/EmbedSettingsOverlay.tsx`）：`60dp` M3 `TopAppBar` + 临时 `role="embed"` WebView，保留子路由返回，监听 `onLocation` 进入认证页时关闭自身并触发统一会话失效处理，退出销毁。
- [x] 实现 `src/app/index.tsx` 完整主状态机（替换 P1 调试页）：`ChatHost`（含 `onFail` 原地失败重试页、重载/失败自动关滞留弹层、`navigate` 重建清失败态）、`AppState` 后台记录 30 分钟非临时话题、完整分层 `BackHandler`。

### 阶段 D · 全屏原生导航页（Workspace Hub）与全局搜索（提交点 4）
- [x] 实现 `src/features/hub/`：
  - `useHubData.ts`（多服/多账号隔离 QueryKey、导航页显示 / 前台恢复 / `reportChatState` 触发刷新、可见且有活跃任务时 15s 轮询并在结束时刷新话题与收藏）；
  - `WorkspaceHub.tsx`（60dp TopBar、横向 `AssistantRail`、Demo 用量条、可折叠收藏 + keyset 分页最近话题 `FlatList`、「等待确认 > 生成中 > 草稿 > 相对时间」状态显示、当前话题 `primaryContainer` 高亮、骨架/空态/错误重试、折叠 Extended FAB「新对话」含草稿圆点、底栏账号/快捷深浅切换/P2 临时设置菜单）；
  - `TopicActionSheet.tsx`、`RenameTopicDialog.tsx`、`AssistantActionSheet.tsx`（P2 删除助手与末位保护）、`AccountSheet.tsx`、`QuickThemeSheet.tsx`、`TempSettingsMenuSheet.tsx`。
- [x] 实现全屏原生搜索页（`src/features/search/GlobalSearchScreen.tsx`）：自动聚焦弹键盘、250ms 防抖 `GET /api/search`、标题与 2 行片段高亮、点击消息跳转 `?m=<groupId>` 并透传同话题 `searchHitQueue`（支持「上一条 / 下一条」切换）后关闭搜索与导航页。

### 阶段 E · 11 厂商 SVG 图标、方案 C 聊天全量原生弹层与原生单图预览（提交点 5）
- [x] 实现 `src/features/sheets/VendorMarks.tsx`（基于 `react-native-svg` 移植 11 个厂商图标 + `GenericMark`）。
- [x] 实现原语 1 `src/features/sheets/ListSheet.tsx`（紧凑单行模型选择含搜索/11 厂商图标/灯泡推理图标/`primaryContainer` 无勾高亮/`allowClear`、推理强度、翻译语言、左右气泡对话目录）。
- [x] 实现原语 2a `src/features/sheets/ToolsSheet.tsx`（实时事件会话、`@expo/ui` `AnimatedVisibility` + `animateContentSize` 下钻与返回动画 [尊重减弱动效]、Compose `BackHandler`、联网搜索/记忆/知识库/技能开关/MCP 列表与工具页、「管理」/「设置」由原生直接关闭并打开 `embed` 容器）。
- [x] 实现原语 2b `src/features/sheets/ImageParamsSheet.tsx`（`FlowRow` + `FilterChip`、自定义尺寸输入实时校验与规则提示、画质/清晰度、≥48dp 步进器、恢复默认）。
- [x] 实现原语 3 `src/features/sheets/ImagePreviewOverlay.tsx`（调用 `fetchPreviewImage`、`PikaImageZoomView` 缩放与下滑关闭、沉浸深色栏切换、复制图片、`canEdit` 编辑此图回传）。

---

## 2. 自动化验证命令

```bash
# 根目录 Web + 服务端回归
pnpm lint
pnpm typecheck
pnpm check:themes
pnpm test

# 桌面端与壳层回归（确认 global.d.ts 与聊天组件零破坏）
pnpm --dir native/shell-ui test
pnpm --dir native/desktop typecheck
pnpm --dir native/desktop build

# Expo 移动端类型、单测与 Android Debug 编译
pnpm --dir native/mobile-expo typecheck
pnpm --dir native/mobile-expo test
pnpm --dir native/mobile-expo run prebuild -- --clean
cd native/mobile-expo/android && ./gradlew assembleDebug
```

---

## 3. 真机 / 模拟器必测门禁（P2 关门验收）

1. **服务器管理、`mobileApi` 门禁与会话失效同步**：
   - 无服务器进欢迎页 → 添加不支持 `mobileApi` 的模拟旧服被明确拦截并提示升级；添加合法服务器成功连接；
   - 配置两个本地端口（如 `3101`、`3102`）分别登录不同账号，反复切换确认登录态均保留不掉线；删除或修改当前正在连接的服务器（含仅改名 vs 改 origin）验证 `ChatPage` 正确关闭、旧 Profile 清理及退回目标页正确；
   - 验证原生退出登录 → 再登录后无网页侧边栏（`pika_embed` 未被误删）；验证远端注销会话后切回应用，聊天页与嵌入设置页跳 `/sign-in` 均被立即接管切至原生登录流程；验证不可达地址在 5 秒超时后落入重试页而非无限卡在连接中。
2. **快速冷启动、导航页同步、草稿、15s 轮询与搜索队列**：
   - 冷启动验证：非临时话题退后台 ≤ 30 分钟强杀重开恢复原话题且已有未发送草稿不丢失（`connected_since` 未被覆写）；超 30 分钟或临时对话强杀重开直接进新对话草稿；
   - 在聊天输入框输入文字未发送后拉出导航页，确认该话题行显示「草稿」（且「等待确认 / 生成中」优先级高于「草稿」），发送或清空后「草稿」消失；新话题有未发送草稿时 FAB 显示草稿圆点；页面加载中滑出导航页并切选另一话题能立即改载新地址；
   - 停留在导航页等待长回复与 MCP 待审批时 15s 轮询自动更新，切回后台再切回前台即使无生成任务列表也自动刷新；
   - 导航页删当前话题/当前助手后聊天页安全切回新对话；
   - 全局搜索命中同话题多条消息时，点击跳转 `?m=<groupId>` 后页内出现「上一条 / 下一条」导航栏且可正常切换。
3. **失败恢复、键盘收起、系统栏与返回栈**：
   - 聊天页加载失败/渲染进程崩溃后，原地显示失败重试页；此时右滑可直接拉出导航页，点选另一话题可直接重建页面并撤掉失败页，点「重试」可原地恢复；
   - 输入框弹着软键盘时右滑或点击打开导航页，键盘立即收起不遮挡底栏和 FAB；
   - 聊天或嵌入页内点 `/s/*` 分享链接由系统浏览器打开；
   - 浅/深色、`default`（Material You）、7 预设及打开/关闭全屏图片预览时，状态栏与底部系统导航栏颜色和图标对比度完全一致，无冲突无白条；
   - 分层返回键全链路测试通过。
4. **方案 C 全量弹层与单图预览**：
   - 逐一实测：模型选择（搜索、11 厂商 SVG、灯泡推理图标、紧凑行、`primaryContainer` 高亮、长列表滚动不误关 Sheet）、推理强度、消息翻译语言、左右气泡对话目录、工具面板（记忆/知识库/联网搜索/技能开关/MCP 列表与工具、实时同步、下钻横向+高度动画、关闭清理无泄漏、「管理」直接进 `embed` 容器）、生图参数；
   - 打开弹层时触发网页重载/崩溃，确认弹层自动关闭不滞留；
   - 单图预览支持双指/双击缩放、拖移、下滑关闭、复制图片后切到其他应用（即使原 Activity 被重建）仍可成功粘贴、点「编辑此图」回传聊天输入框、3xx 重定向不泄露 Cookie。

---

## 4. 高风险文件与回退点

- **高风险文件**：
  - [src/global.d.ts](../../../src/global.d.ts)（共享全局契约，影响 Web 与 Tauri 桌面端）
  - [src/components/chat/ChatView.tsx](../../../src/components/chat/ChatView.tsx)、[Composer.tsx](../../../src/components/chat/Composer.tsx)、[ModelPicker.tsx](../../../src/components/chat/ModelPicker.tsx)、[SearchModePicker.tsx](../../../src/components/chat/SearchModePicker.tsx)、[ImageParamsPicker.tsx](../../../src/components/chat/ImageParamsPicker.tsx)、[ChatMapDialog.tsx](../../../src/components/chat/ChatMapDialog.tsx)、[MessageActions.tsx](../../../src/components/chat/MessageActions.tsx)、[ImagePreviewDialog.tsx](../../../src/components/common/ImagePreviewDialog.tsx)、[MobileEmbedBridge.tsx](../../../src/components/providers/MobileEmbedBridge.tsx)
  - `native/mobile-expo/modules/pika-webview/android/.../PikaWebView.kt`、`PikaSwipeDeck.kt`、`PikaPreviewImage.kt`、`PikaImageZoomView.kt`
- **回退点**：
  - 提交点 1（Web 可选分支）独立于原生目录，所有分支由 `pikaNative?.mobile` / `embedded` 守卫，可单独回退且零影响；
  - 提交点 2–5 均限定在并行目录 `native/mobile-expo/` 内，不影响现役 `native/mobile/` Capacitor 壳与桌面端。
