# P2 · Expo 移动端主链路、全屏导航页与聊天全量原生弹层

> 所属总任务：[12-25-expo-mobile](../12-25-expo-mobile/prd.md)
> UI 规格权威文档：[ui-spec.md](../12-25-expo-mobile/research/ui-spec.md)
> 技术设计：[design.md](design.md) · 实施计划：[implement.md](implement.md)
> 前置依赖：P1（已归档 [12-25-expo-mobile-foundation](../archive/2026-12/12-25-expo-mobile-foundation/prd.md)）

## Goal

打通日常对话完整主链路与聊天页全量原生弹层：实现原生服务器管理（含 `mobileApi` 能力门禁）、WebView 登录与会话失效同步、全屏原生导航页（含「等待确认 / 生成中 / 草稿 / 相对时间」状态、活跃生成 15s 轮询、前台刷新、聊天→原生同步刷新与双向跟手侧滑）、全局搜索（含同话题命中上下切换）、快速冷启动恢复、分层返回栈、基础临时 `embed` 设置容器、11 个厂商矢量图标、方案 C 聊天工具栏全量原生弹层（含 `onClose` 与下钻动画）及原生单图全屏预览器。

## Confirmed Facts

以下事实已通过代码库核查与规划确认：

1. **P1 基座已就绪**：`native/mobile-expo/` 已具备 Expo SDK `~58.1.5`、`@expo/ui` `~58.2.1`（含 `AnimatedVisibility`、`animateContentSize`、`BackHandler`、`ModalBottomSheet`、`RNHostView`、`FilterChip`、`FlowRow`、`TopAppBar`）、`PikaWebView`（Per-Origin Profile / Cookie / `onShowFileChooser` / 4 条件确认式侧滑）、`PikaSwipeDeck`（`-20% → 0%` 视差原生跟手容器）、`SharedPreferences("pika")` 兼容读写、`health.mobileApi: 1`、`GET /api/account/preferences` 及 Web `data-embed="mobile"` 视觉兼容层（契约已记录于 [native-expo.md](../../spec/guides/native-expo.md)）。
2. **搜索消息定位与队列**：按 [SearchDialog.tsx](../../../src/components/assistant/SearchDialog.tsx#L125-L139) 与 [ChatView.tsx](../../../src/components/chat/ChatView.tsx#L920)，消息跳转查询参数为 `?m=<groupId>`，且同话题多命中通过 [search-hit-queue.ts](../../../src/lib/search-hit-queue.ts) `writeHitQueue` 驱动页内「上一条 / 下一条」切换。
3. **工具面板技能子视图语义**：按 [SkillPicker.tsx](../../../src/components/chat/SkillPicker.tsx#L33-L46)，工具面板内的「技能」子视图为多选绑定开关列表（`Switch` 切换 `onToggle({ skillId, enabled })`），单轮斜杠调用保留在聊天输入框 `/` 菜单。
4. **导航页草稿标记**：按 [AssistantTree.tsx](../../../src/components/assistant/AssistantTree.tsx#L628-L632) 与 [L937-L1062](../../../src/components/assistant/AssistantTree.tsx#L937-L1062)，草稿存储于网页 `useComposerStore`（`localStorage` 按 `connectedSince` 与 14 天 TTL 裁剪），话题行状态优先级为 **等待确认 > 生成中 > 草稿 > 相对时间**；本阶段纳入导航页草稿标记同步。
5. **P2 / P4 导航页入口分工**：
   - 导航页底栏「设置」在 P2 打开轻量临时设置菜单 Sheet，直接经 P2 基础 `embed` 容器打开 `/settings/*` 页面（P4 整体替换为原生设置中心）；
   - 助手操作 Sheet 在 P2 做实「删除助手」，隐藏 P4 尚未落地的 `+` / 全部助手 / 编辑 / 原生记忆 / 原生知识库入口；
   - 「导入对话 ZIP」归入 P4（已补录至 [P4 prd.md](../12-25-expo-mobile-settings-assistants/prd.md)）。

## Requirements

1. **原生服务器管理与 `mobileApi` 门禁（替代 `shell-ui` 与 `ServerMenuDialog`）**：
   - 首次欢迎页（展示版本号）、管理服务器页（编辑/删除二次确认、「当前」徽章）、添加/编辑服务器页（可选名称 + 自动补全协议与规范化 URL 校验）、连接中/失败重试页（网络不可达支持「重试」与「仍然保存」），以及导航顶栏呼出的「切换服务器 Bottom Sheet」，直接读写 `SharedPreferences("pika")` 的 `state` 与 `connected_since`。
   - 添加服务器与每次连接/重连检测 `GET /api/health`：缺失 `mobileApi` 或 `< 1` 时**直接拦截连接并展示升级服务端提示**（允许返回管理或切换其他服务器）。
   - **Profile、`connected_since` 与活跃服变更生命周期**：
     - **`connected_since` 规则**：仅在连接到另一台服务器（`targetId !== lastServerId` 或 `lastServerId` 为空）或编辑活跃服务器导致规范化 origin 变更时更新为 `Date.now()`；**冷启动、重连或重试同一服务器仅读取已有 `connected_since`（缺省为 `0`），严禁覆写**，防止网页按 `connectedSince` 误清未发送草稿；
     - 切换服务器仅更新 `connected_since` 与 `lastServerId`，**绝不清理 Profile**（保持各服务器会话常驻）；
     - 仅在删除服务器或修改其规范化 origin 时清理旧 origin 的 Profile（若涉及当前正在连接的服务器，**必须先关闭 `ChatPage` 与清空查询缓存，再调用 `clearProfile`**，防止未关闭页面把数据写回）；
     - **删除当前正在连接的服务器**：先关闭 `ChatPage`、清空查询缓存、再 `clearProfile` 并清空 `lastServerId`，无剩余服务器退回欢迎页，有剩余服务器退回未连接的管理服务器列表；
     - **编辑当前服务器且规范化 origin 变更**：先关闭 `ChatPage`、清空查询缓存、再 `clearProfile(oldOrigin)`、刷新 `connected_since` 并立即重连新地址（仅改名称时不断开、不清 Profile）。
2. **认证接入与会话同步**：
   - 未登录（`GET /api/auth/get-session` 返回 `null`）、原生 API 请求返回 `401`，或**常驻聊天 WebView / 临时 `embed` 设置 WebView 导航进入认证路由（`/sign-in`、`/sign-up`、`/setup`、`/two-factor`）**时，一律按会话失效处理：关闭临时 `embed` 容器（如有）与 `ChatPage`、清空查询缓存并切至 `role="auth"` WebView（`/sign-in`，覆盖注册/Setup/2FA/Demo，支持页内子路由返回，并提供切换服务器出口）。
   - 登录成功导航离开认证页并确认会话有效后（Cookie 已 `flush()`），进入主工作区并在后台拉取 `GET /api/account/preferences` 同步主题与预设。
   - 原生退出登录（非访客）调用 `POST /api/auth/sign-out`（由服务端 `Set-Cookie` 令会话失效并经 `apiFetch` 回写，**严禁调用 `clearProfile` 清空 Cookie** 以免误删 `pika_embed=mobile` 导致再登录出现网页侧边栏），关闭常驻 `ChatPage` 与查询缓存并退回登录页。（退出前清理临时对话归 P3 接通 `setTemporaryTopic` 时一并补齐。）
3. **全屏原生导航页（[ui-spec.md §4.2](../12-25-expo-mobile/research/ui-spec.md#42-全屏原生导航页workspace-hub)）与全局搜索（[§4.3](../12-25-expo-mobile/research/ui-spec.md#43-全屏原生搜索页global-search)）**：
   - 顶栏（`60dp`）：左侧服务器切换胶囊、右侧搜索图标与返回聊天按钮（无常驻搜索框）。
   - 横向助手胶囊栏：展示全部助手（Emoji 头像 + 名称，选中态 `primaryContainer`）；再次点击当前助手或长按任意助手弹助手操作 Sheet（P2 提供「删除助手」及二次确认，仅剩最后一个助手时禁止删除；删除聊天页当前打开助手时在后台同步令聊天页切至当前浏览助手或剩余首个助手的新草稿，导航页不跳走）。
   - 主体区：访客 Demo 用量条（`GET /api/demo/usage`）+ 可折叠收藏分组 + 最近话题 keyset 分页列表（对接 `/api/assistants`、`/topics/favorites`、`/topics?cursor=...`、`/api/chat/generations?active=true`），状态优先级：**等待确认 > 生成中 > 草稿 > 相对时间**；含骨架屏/空态/错误重试与当前打开话题 `primaryContainer` 高亮；长按或 `⋯` 弹话题操作 Sheet（收藏/取消收藏、重命名弹窗、删除二次确认；**删除当前打开话题时同步令聊天 WebView 切回新对话草稿**）；右下角悬浮「新对话」Extended FAB（列表向下滚动收起；当前助手存在未发送新对话草稿时展示草稿角标）。
   - **聊天页 → 导航页同步刷新、草稿同步、前台刷新与活跃轮询**：
     - 在 [ChatView.tsx](../../../src/components/chat/ChatView.tsx) 接入 `pikaNative.mobile.reportChatState(...)`（上报 `assistantId`、`topicId`、`topicTitle`、`isTemporary`）；在 [MobileEmbedBridge.tsx](../../../src/components/providers/MobileEmbedBridge.tsx) 订阅 `useComposerStore` 非空非临时草稿键集合：**网页每次加载后必上报一次完整草稿键列表（为空时也上报 `[]` 以清除旧残留）**，后续仅在键集合变化时上报（不随每次击键发送）；
     - 导航页每次滑出显示（`hubOpen: true`）及收到 `reportChatState` 发现新 `topicId` 或 `topicTitle` 变更时自动刷新；
     - 接入 `AppState` → TanStack Query `focusManager`，切回前台时若停留在导航页自动刷新列表（即使无活跃生成任务）；
     - 当导航页处于可见状态且存在活跃生成任务时，每 15 秒轮询一次 `GET /api/chat/generations?active=true`（任务全部结束或导航页收起即停止，活跃任务结束时顺带刷新话题与收藏列表）。
   - 底栏（拇指热区）：左侧账号入口（账号 Sheet：用户名与角色/访客标识、服务器地址、切换服务器、非访客退出登录）、右侧快捷深浅模式切换（三选 Sheet：`浅色`/`深色`/`跟随系统`，写入 `PATCH /api/account/preferences` + `SharedPreferences("pika")` + 发送 `refresh` 同步 WebView）与设置图标入口（打开 P2 临时设置菜单 Sheet，按角色/访客过滤并经基础 `embed` 容器打开 `/settings/*`）。
   - 全屏原生搜索页：自动聚焦弹键盘，防抖 250ms 调用 `GET /api/search`，按与 Web 一致的词条/短语规则高亮话题标题与 2 行消息摘要；点击话题跳 `/assistant/<aid>/<tid>`，点击消息跳 `/assistant/<aid>/<tid>?m=<groupId>` 并随 `navigate` 透传同话题命中队列（`searchHitQueue`，网页端复用 `writeHitQueue` 支持「上一条 / 下一条」切换），随后关闭搜索与导航页。
4. **常驻聊天 WebView 联动、快速冷启动、双向侧滑与分层返回栈**：
   - **快速冷启动恢复与连接超时**：并发请求 `GET /api/health` 与 `GET /api/auth/get-session`（均设 **5 秒超时**，1 次 RTT；先校验 `mobileApi` 门禁，任一请求网络失败或超时均进入失败重试页而非误判未登录）；认证通过后直接用本地缓存解析首屏路径（**`30 分钟内退到后台的最后活跃非临时话题 > 上次打开的助手草稿 (/assistant/<aid>) > 首页默认草稿 (/)`**，已删话题或已删助手由服务端路由自动重定向，无需等待 `GET /api/assistants`），立即挂载 `ChatPage` 并在后台拉取 `GET /api/account/preferences` 同步主题。
   - **命令式切话题、加载中/失败态处理与聊天页集成**：切话题通过命令式 `navigate(path, searchHitQueue?)`；按 `ChatPage` 状态分 3 路处理——① 已关闭/失败（`page == null`）：用新路径重建页面并清除失败覆盖层（直接加载目标 URL，不补发搜索命中队列）；② 尚在加载中（`!booted`）：直接 `webView.loadUrl(origin + path)` 改载新路径；③ 已加载就绪（`booted`）：走客户端 `router.replace` 不重载不闪旧话题（切回草稿路径时同步触发离开临时对话）；离开聊天期间流式输出继续；嵌入态隐藏 `AssistantPicker`，模型按钮保持 `iconOnly`；**任意 WebView 内点击同源 `/s/*` 分享链接（聊天分享弹窗或嵌入「我的分享」页）均交由系统浏览器（`ACTION_VIEW`）打开**。
   - **聊天页原地失败重试态与慢加载放行**：常驻聊天 WebView 发出 `onFail`（含 3 秒内连续崩溃两次的 `"renderer"` 或网络加载失败）时，在原位渲染带「重试」按钮的失败页并调用 `reload()` 恢复；**当聊天网页尚未就绪或已失败关闭时，`PikaSwipeDeck` 直接放行右滑（仍避开左边缘 `32dp`）**，确保失败态与慢加载期随时可右滑呼出导航页。
   - **软键盘自动收起与系统栏单一控制**：右滑拉出导航页（手势启动瞬间）或点击打开导航页（动画入口）均由 `PikaSwipeDeck` 在 Android UI 线程主动收起软键盘，避免键盘挡住底栏与 FAB；移除 `_layout.tsx` 中重复的 `expo-status-bar` `<StatusBar>`，统一由 Kotlin `setSystemBarsStyle` 同步状态栏与底部系统导航栏配色及浅/深图标对比度（关闭 API 29+ 强制对比遮罩，消除深色模式白条）。
   - **双向跟手侧滑**：复用 P1 `PikaSwipeDeck`（`-20% → 0%` 视差，聊天网页确认式右滑 + 失败/未就绪直通放行 + 导航页避开顶部助手横滑栏的左滑）。
   - **分层返回栈**：IME 软键盘由系统优先收起；Compose `ModalBottomSheet` 下钻返回由 `@expo/ui` Compose `BackHandler` 处理；页面层严格按 `全屏单图预览 → 一级/临时全屏页（embed 内先走子路由返回 / 搜索 / 添加编辑服 / 服务器管理）→ 导航页 → 聊天页（复用 navigation + overlay-dismiss.ts 先关浮层）→ 退出回到桌面`。
5. **方案 C：聊天页全量原生弹层与原生单图预览（[ui-spec.md §5](../12-25-expo-mobile/research/ui-spec.md#5-聊天页全量原生弹层家族方案-c)）**：
   - 原生移植 [marks.tsx](../../../src/components/provider/vendor-icons/marks.tsx) 的 **11 个厂商矢量图标**（`react-native-svg`）与 `GenericMark`（Web 侧已先调用 `resolvedVendorKey` 传入最终厂商键，原生端不重复维护正则推断表）。
   - Web 端接入 `pikaNative.mobile` 可选分支（不影响普通浏览器、Tauri 桌面端与旧 Capacitor 壳）：[ModelPicker.tsx](../../../src/components/chat/ModelPicker.tsx)、[Composer.tsx](../../../src/components/chat/Composer.tsx)（`ReasoningEffortSelect`）、[MessageActions.tsx](../../../src/components/chat/MessageActions.tsx)（消息翻译语言选择）、[ChatMapDialog.tsx](../../../src/components/chat/ChatMapDialog.tsx)、[SearchModePicker.tsx](../../../src/components/chat/SearchModePicker.tsx)、[ImageParamsPicker.tsx](../../../src/components/chat/ImageParamsPicker.tsx)、[ImagePreviewDialog.tsx](../../../src/components/common/ImagePreviewDialog.tsx)（仅单图聊天路径，多图 `FilesScreen` 不变）。
   - **重载/崩溃时自动清理滞留弹层**：常驻聊天 WebView 收到二次 `ready`（重载）或 `onFail` 时，自动关闭所有由聊天页打开的原生弹层与单图预览（并取消挂起附件选择），防止失效弹层残留在屏幕上。
   - **原语 1（列表/分组单选 Sheet）**：模型选择紧凑单行（`48dp` 高，左 11 厂商 SVG 图标 + 模型名，右上下文 + 视觉 `Eye` / **灯泡 `Lightbulb` 推理** / 生图 `Image` 图标，无打勾仅 `primaryContainer` 高亮，带粘性搜索与 `allowClear`）；覆盖推理强度、翻译语言（含已翻译标记）与左右气泡对话目录（含消息条数徽章）。
   - **原语 2（事件驱动复合工具面板 & 生图参数）**：`openToolsSheet(snapshot, onAction, onClose)` 实时事件会话，Web 状态变更实时 `update` 推送，用户下滑/点击遮罩/按返回关闭时必调 `onClose` 清理网页订阅；下钻（联网搜索单选 / 技能开关列表 / MCP 服务器列表 → 单个服务器工具开关与搜索/快捷筛选）锁定使用 **`@expo/ui` `AnimatedVisibility` + `animateContentSize`** 实现横向滑入/滑出与高度平滑过渡（尊重系统减弱动效）；子视图右上角「管理」/「设置」由原生直接关闭弹层（同步通知 `onClose`）并打开基础 `embed` 容器（不绕回网页）。生图参数含尺寸 `FilterChip` + 自定义尺寸校验与规则提示 + 画质 + 清晰度 + 张数步进器（≥`48dp`）+ 恢复默认。
   - **原语 3（原生单图全屏预览器）**：深黑沉浸底（`#0B0C0E`）、单击显隐顶/底条、双指 1×–5× 缩放、双击 1×↔2.5× 缩放、放大拖移、未放大下滑关闭、**复制图片**（`FileProvider` URI 写入系统剪贴板）与**编辑此图**（`canEdit` 为真时显示并回调回传聊天输入框）；图片由原生单跳带 Profile Cookie 下载、3xx 重定向绝不转发 Cookie 落盘 `cacheDir/preview`（**仅在应用启动 `OnCreate` 时清理旧缓存**，确保切出应用粘贴刚复制的图片仍有效）。（底栏「保存相册」与「系统分享」按钮在 P3 接通 MediaStore 与系统分享后显示并验收。）
6. **基础临时 `embed` 设置容器**：
   - 原生 `60dp` M3 `TopAppBar`（路由标题 + 返回键）+ 临时 `role="embed"` WebView（关闭即销毁），承接 P1 拦截的聊天内 `/settings/*` 链接、工具面板「管理」/「设置」、导航页 P2 临时设置菜单以及 P3 MCP OAuth 所需的 `/settings/extensions`，保留设置页内子路由返回（如服务商详情退回列表）。

## Out of Scope

- Android 后台保活/通知（含点击通知直达启动）、LAN 权限、临时对话退出/切服清理、图片保存相册/系统分享、完整下载与 MCP OAuth（归 P3）
- 原生设置中心与 5 个原生二级页（含手动检查更新）、新建/编辑助手与全部助手、原生记忆与知识库管理、导入对话 ZIP、5 个嵌入设置页视觉消痕走查与关闭后 `invalidate` 缓存同步（归 P4）
- 替换 `native/mobile`、移除 Capacitor 与发布配置（归 P5）

## Acceptance Criteria

- [x] 缺失 `mobileApi` 或 `< 1` 的旧服务端被明确拦截并提示升级；连接不可达在 5 秒超时后进入失败重试页；切换服务器保持原服务器登录态不退出，冷启动与重试不覆写 `connected_since`（草稿保留）；仅删服或改规范化 origin 时先关闭 `ChatPage` 再清 Profile；登录、退出登录（不删 `pika_embed`，再登录无网页侧边栏）、`401` 及聊天/嵌入页跳 `/sign-in` 同步切回原生登录流均通过。
- [x] 冷启动并发校验健康与会话、不阻塞等待助手列表或主题接口，严格遵循 `30 分钟内最后活跃非临时话题 > 上次助手草稿 > 首页默认草稿`；停在导航页等回复时 15s 轮询自动更新「等待确认 / 生成中 / 结束」并在结束时刷新话题与收藏；切回前台时导航页自动刷新；聊天页新建话题、自动生成标题与输入/清空草稿后导航页及时同步；导航页删当前话题或当前助手后聊天页安全切回新对话；聊天或嵌入页内 `/s/*` 分享链接由系统浏览器打开。（注：真机验收按用户决定跳过 MCP 等待确认态与访客 Demo 模式实测。）
- [x] 聊天页失败或未就绪时右滑可直接拉出导航页，且从导航页选话题可重建页面并撤掉失败页；原地重试 `reload()` 可恢复；键盘弹起时右滑或点开导航页立即收起键盘不遮挡底栏/FAB；双向跟手侧滑无误触；切话题不闪旧页且后台持续流式。
- [x] 话题行严格按「等待确认 > 生成中 > 草稿 > 相对时间」展示状态；全局搜索高亮标题与片段，点击消息精确定位至 `?m=<groupId>` 并支持同话题命中「上一条 / 下一条」切换。
- [x] 聊天工具栏全部弹窗均唤起原生 M3 Sheet（模型紧凑单行 + 11 厂商 SVG 图标 + 灯泡推理图标；工具开关含技能/MCP 实时生效、关闭触发 `onClose` 无泄漏、下钻用 `AnimatedVisibility` + `animateContentSize` 带横向与高度动画；软键盘弹起时 Back 先收键盘，下钻时 Back 先退主视图；网页重载/崩溃自动关弹层）；系统状态栏与底部导航栏由单一控制器同步无冲突无白条；基础 `embed` 容器可打开 `/settings/*` 并保留子路由返回；单图预览支持缩放/下滑关闭/复制（切应用粘贴有效）/编辑此图且重定向不泄露 Cookie。
- [x] 根目录 `pnpm lint`、`pnpm typecheck`、`pnpm check:themes`、`pnpm test`，桌面端 `pnpm --dir native/shell-ui test`、`pnpm --dir native/desktop typecheck`，以及 `native/mobile-expo` `typecheck`、`test` 与 `assembleDebug` 全绿。
