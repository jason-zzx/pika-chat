# P2 · Expo 移动端主链路、全屏导航页与聊天全量原生弹层

> 所属总任务：[12-25-expo-mobile](../12-25-expo-mobile/prd.md)
> UI 规格权威文档：[ui-spec.md](../12-25-expo-mobile/research/ui-spec.md)
> 前置依赖：P1（[12-25-expo-mobile-foundation](../12-25-expo-mobile-foundation/prd.md)）

## Goal

打通日常对话完整主链路与聊天页全量原生弹层：实现原生服务器管理（含 `mobileApi` 能力门禁）、WebView 登录同步、全屏原生导航页（含「等待确认」态、聊天→原生同步刷新与双向跟手侧滑）、全局搜索、冷启动优先级、分层返回栈、11 个厂商矢量图标、方案 C 聊天工具栏全量原生 Bottom Sheet（含 `onClose` 与下钻动画）及原生单图全屏预览器。

## Requirements

1. **原生服务器管理与 `mobileApi` 门禁（替代 `shell-ui` 与 `ServerMenuDialog`）**：
   - 首次欢迎页、管理服务器页、添加/编辑服务器页、连接中/失败重试页，以及导航顶栏呼出的「切换服务器 Bottom Sheet」（直接读写 `SharedPreferences("pika")`）。
   - 添加服务器与重连检测 `GET /api/health`：缺失 `mobileApi` 或 `< 1` 时**直接拦截连接并提示升级服务端**（允许返回管理/切换服务器）。
   - **Profile 生命周期**：切换服务器只更新 `connectedSince`，**绝不清理 Profile**（保持各服务器登录态常驻）；仅在删除服务器或变更规范化 origin 时清理旧 Profile。
2. **认证接入与会话同步**：
   - 未登录或原生请求返回 `401` 时切至 `role="auth"` WebView（`/sign-in`，覆盖注册/Setup/2FA/Demo，支持子页内返回）；登录成功 `flush()` Cookie、调 `GET /api/account/preferences` 同步主题并进入主工作区。
   - 原生退出登录时调用登出接口、清 Profile Cookie 并退回登录页。
3. **全屏原生导航页（[ui-spec.md §4.2](../12-25-expo-mobile/research/ui-spec.md#42-全屏原生导航页workspace-hub)）与全局搜索（[§4.3](../12-25-expo-mobile/research/ui-spec.md#43-全屏原生搜索页global-search)）**：
   - 顶栏（`60dp`）：左侧服务器切换胶囊、右侧搜索图标与返回聊天按钮（无常驻搜索框）。
   - 横向助手胶囊栏：展示全部助手（Emoji 头像 + 名称，选中态 `primaryContainer`），末尾 `+` / 全部助手入口；再次点击当前助手或长按弹助手操作 Sheet（编辑、原生记忆、原生知识库、导入 ZIP、删除）。
   - 主体区：收藏分组 + 最近话题分页列表（对接 `/api/assistants`、`/topics/favorites`、`/topics?cursor=...`、`/api/chat/generations?active=true`），状态优先级：**等待确认 > 生成中 > 相对时间**；含骨架屏/空态/错误重试与当前打开话题高亮；长按或 `⋯` 弹话题操作 Sheet（收藏/重命名/删除；**删除当前打开话题时同步令聊天 WebView 切回新对话草稿**）；右下角悬浮「新对话」Extended FAB。
   - **聊天页 → 导航页同步刷新与活跃轮询**：在 P2 中于聊天页接入 `pikaNative.mobile.reportChatState(...)`；导航页每次滑出显示（`hubOpen: true`）以及收到 `reportChatState` 发现新建 `topicId` 或 `topicTitle` 变更时自动刷新；当导航页处于可见状态且存在活跃生成任务时，每 15 秒轮询一次 `GET /api/chat/generations?active=true`（任务全部结束或导航页收起即停止，任务结束时顺带刷新话题与收藏列表），避免停在导航页等回复时状态过时。
   - 底栏（拇指热区）：左侧账号入口（账号 Sheet）、右侧快捷深浅切换与设置图标入口。
   - 全屏原生搜索页：自动聚焦弹键盘，防抖调用 `GET /api/search`，高亮标题与片段，点击跳常驻聊天 WebView 定位至 `?m=<messageId>`。
4. **常驻聊天 WebView 联动、启动优先级、双向侧滑与分层返回栈**：
   - **冷启动恢复**：实现 `30 分钟内退到后台的最后活跃非临时话题 > 当前助手新对话草稿 (/assistant/<aid>)`（已删话题由服务端 `AssistantTopicPage` 自动重定向，壳端不重复写 404 回退），并预留最高优先级的外部路径入口供 P3 通知直达接入。
   - 切话题走客户端路由切换不重载、不闪旧话题（采用命令式 `hostEvent: navigate` 或同步更新当前路径，避免在 WebView 内部新建/切换话题后再次点击之前的话题因 `path` prop 未变化而跳过跳转）；离开聊天期间流式输出继续；输入框不显示 `AssistantPicker`，模型按钮 `iconOnly`；**聊天内分享弹窗的「打开」链接（同源 `/s/*`）交由系统浏览器（`ACTION_VIEW`）打开**，避免把常驻聊天 WebView 带走到无顶栏分享页。
   - **聊天页原地失败重试态**：Android WebView 的常驻聊天页与临时嵌入页共用同一渲染进程，若 3 秒内连续崩溃两次（或网络加载失败），常驻聊天页会放弃自动重建并发出 `onFail`（含 `renderer`）。聊天页容器收到 `onFail` 时必须在原位渲染带「重试」按钮的失败页并调用 `reload()` 恢复，不可留空或导致右滑失效。
   - **系统导航栏主题同步**：在主题切换时同步更新 Android 系统底部导航栏配色与浅/深图标对比度（与状态栏一致，避免应用深色 + 系统浅色时底部出现白色导航条）。
   - 双向跟手侧滑（视差 **`-20% → 0%`**）：聊天非边缘右滑（受 P1 网页确认式放行保护）拉出导航页；导航页主体左滑（避开顶部助手栏）跟手回聊天。
   - 分层返回栈：IME 软键盘由系统优先收起；Compose `ModalBottomSheet` 下钻返回用 **`@expo/ui` Compose `BackHandler`**；页面层按 `单图预览 → 一级原生页（搜索/服务器管理/设置）→ 导航页 → 聊天页（复用 navigation + overlay-dismiss.ts 先关浮层）→ 退出回到桌面`。
5. **方案 C：聊天页全量原生弹层与原生单图预览（[ui-spec.md §5](../12-25-expo-mobile/research/ui-spec.md#5-聊天页全量原生弹层家族方案-c)）**：
   - 原生移植 [marks.tsx](../../../src/components/provider/vendor-icons/marks.tsx) 的 **11 个厂商矢量图标**（`react-native-svg`）。
   - Web 端接入 `pikaNative.mobile` 可选分支：`ModelPicker`、`ReasoningEffortSelect`、消息翻译语言选择、`ChatMapDialog`、`SearchModePicker`、`ImageParamsPicker`、`ImagePreviewDialog`。
   - **原语 1（列表/分组单选 Sheet）**：模型选择紧凑单行（左 11 厂商图标+模型名，右上下文+视觉 `Eye`/**灯泡 `Lightbulb` 推理**/生图 `Image` 图标，无打勾仅 `primaryContainer` 高亮，带搜索）；覆盖推理强度、翻译语言与左右气泡对话目录。
   - **原语 2（事件驱动复合工具面板 & 生图参数）**：`openToolsSheet(snapshot, onAction, onClose)` 实时事件会话，用户下滑/点击遮罩关闭时回调 `onClose` 清理网页订阅；下钻与返回锁定使用 **`@expo/ui` `AnimatedVisibility` + `animateContentSize`** 实现横向滑入/滑出与高度平滑过渡（尊重减弱动效）；生图参数含尺寸 FilterChip + 自定义尺寸校验 + 画质 + 张数步进器。
   - **原语 3（原生单图全屏预览器）**：支持双指/双击缩放、下滑关闭、**复制图片**（`FileProvider` URI 写入剪贴板）与**编辑此图**（`canEdit` 回调回传聊天输入框）；图片拉取单跳带 Profile Cookie、3xx 重定向去 Cookie 落盘 `cacheDir/preview` 后渲染。（底栏「保存相册」与「系统分享」按钮在 P3 接通 MediaStore 与系统分享后验收。）
6. **基础临时 `embed` 设置容器（承接聊天链接、工具面板「管理」与 P3 MCP OAuth）**：
   - 实现通用临时嵌入容器：原生 `60dp` `TopAppBar`（标题 + 返回键）+ 临时 `role="embed"` WebView（用完即销毁），支持打开任意 `/settings/*` 路由（包括 P1 拦截的聊天内设置链接、工具面板「管理」按钮以及 P3 验收 MCP OAuth 所需的 `/settings/extensions`），保留设置页内子路由返回（如服务商详情退回列表）。（5 个嵌入设置页的逐页视觉消痕走查与关闭后 `invalidate` 缓存同步留在 P4。）

## Out of Scope

- Android 后台保活/通知、LAN 权限、临时对话清理、图片保存/分享与完整下载/MCP OAuth（归 P3）
- 原生设置中心与二级页、助手编辑、原生记忆与知识库管理（归 P4；导航页底栏设置与助手菜单先预留入口）

## Acceptance Criteria

- [ ] 缺失 `mobileApi` 的旧服务端被明确拦截并提示升级；切换服务器保持原服务器登录态不退出，仅删服/改 origin 清 Profile；登录、登出与 401 同步通过。
- [ ] 冷启动严格遵循 `30 分钟内原话题 > 新对话`；停在导航页等回复时 15s 轮询自动更新「生成中 / 等待确认 / 结束」状态；聊天页新建话题/自动生成标题后导航页及时刷新；导航页删当前话题后聊天页切回新对话；双向跟手侧滑无误触；切话题不闪旧页且后台持续流式。
- [ ] 话题行正确显示「等待确认」>「生成中」> 相对时间；搜索点击精确定位消息。
- [ ] 聊天输入框工具栏全部按钮均唤起原生 M3 Sheet（模型紧凑单行 + 11 厂商图标 + 灯泡推理图标；工具开关实时生效、关闭触发 `onClose` 无泄漏、下钻用 `AnimatedVisibility` + `animateContentSize` 带横向与高度动画；键盘弹起时 Back 先收键盘，下钻时 Back 先退主视图）；聊天内 `/settings/*` 链接与工具面板「管理」按钮可通过基础临时 `embed` 容器正常打开并返回；单图预览支持缩放、复制与编辑此图且重定向不泄露 Cookie。
- [ ] 根目录 `pnpm lint`、`pnpm typecheck`、`pnpm test` 及 Expo `typecheck`/`test` 全绿。
