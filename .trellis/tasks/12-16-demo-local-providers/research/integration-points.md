# Demo 直连：现有能力和复用边界

核对版本：`9d8d7d0`。此前约 1,000–1,800 行的估算只涵盖文本聊天及辅助用途，不适用于已确认的完整首版，也不是验收指标。

## 分段阅读的规范

上下文清单只预载贯穿回合的关键约束。按 [实施计划](../implement.md) 进入对应段落时，实施和检查均从 `.trellis/spec/` 读取下列原文，避免长规范注入截断；先看 `backend/index.md`、`frontend/index.md` 的分层要求。

| 阶段 | 需核对的规范（相对 `.trellis/spec/`） |
|---|---|
| 1 配置与偏好 | `backend/provider-configs.md`、`backend/model-preferences.md`、`frontend/hook-guidelines.md`、`frontend/i18n.md` |
| 2 回合与历史 | `backend/chat-message-versions.md`、`backend/chat-message-metadata.md`、`backend/temporary-chat.md`、`backend/error-handling.md` |
| 3 工具 | `backend/chat-search-tools.md`、`backend/assistant-memory.md`、`backend/chat-share.md` 的存储与分享投影 |
| 4 辅助调用 | `backend/model-preferences.md`、`backend/chat-history-compression.md`、`backend/chat-message-translation.md` |
| 5 文件与图片 | `frontend/chat-attachments.md`；`backend/chat-attachments.md` 从第 8 行的附件场景和第 713 行的直传场景；`backend/image-generation.md` 第 17 行专用生图和第 479 行混合输出两个场景，勿只读首段 |
| 6 整体检查 | `backend/quality-guidelines.md`、`frontend/quality-guidelines.md`、`backend/logging-guidelines.md` |

## 配置与选择

- `src/components/layout/SettingsNav.tsx:44`、`src/app/(app)/settings/providers/page.tsx:21` 和 `src/app/(app)/settings/providers/[configId]/page.tsx:26` 分别限制导航、列表及详情。`src/components/provider/ProviderConfigsScreen.tsx:89` 在移动端进入详情子页；`ProviderConfigForm.tsx:163` 已有 `canShare`。开放页面不等于开放 `/api/providers/*`。`src/server/services/demo-mode.integration.test.ts:224` 覆盖访客接口限制。
- `src/components/provider/use-provider-configs.ts:39` 起集中维护配置、发现、同步和模型增删改；`src/server/services/provider.service.ts:418`、`:473`、`:577` 中模型元数据合并和去重规则与数据库写入在一起。表单、协议校验和这些规则可以共用；SQLite、凭据加解密、站点权限不能搬进浏览器。浏览器侧用 IndexedDB 将配置和其模型一起存放，无需通用仓储框架。
- `src/server/services/demo-cleanup.service.ts:14`、`:43` 清理连续 7 天不活跃的匿名访客；`src/components/auth/DemoEntry.tsx:20` 重新匿名登录可产生新的访客 ID。模型和搜索配置及四项全局偏好按本站浏览器数据保留，不绑定访客 ID；助手偏好在浏览器按助手 ID 保存，已用模型的 UUID 随站点消息版本保存。
- `src/server/ai/model-catalog.ts:21`、`:229`、`:338` 读取的是固定的 models.dev 全量目录，不是逐个模型的远程查询；可在浏览器按原规则匹配、填缺和识别生图系列。`src/components/provider/ProviderConfigsScreen.tsx:89` 调用 `src/components/providers/NavigationProvider.tsx:251` 的 `openProviderDetail`，已处理窄屏入栈和返回。路径用 `newId()` 生成的 ID 即可，不用配置名、模型名或凭据。
- `src/components/provider/use-available-models.ts:11` 是选择器、聊天和助手编辑共用的数据入口。`src/lib/schemas/provider.ts:162` 已区分 `own` / `shared`，`src/components/chat/ModelPicker.tsx:188` 已显示共享标记。`src/server/ai/model-resolution.ts:52` 按归属设置 `provenance`。访客不能创建站点配置，合并后的访客 `own` 才是直连。普通用户的 `own` 仍是站点模型。
- `src/components/chat/resolve-composer-model.ts:15` 按话题上次模型、助手默认、全局默认选取；`src/components/chat/ChatView.tsx:1145` 会将切换结果写入助手，`src/components/assistant/AssistantEditorDialog.tsx:109` 提交时带默认模型。`src/server/services/assistant.service.ts:104` 只接受站点可解析的模型。`src/server/db/schema/chat.ts:29` 的消息供应商字段是可空外键，不是本地配置 ID 的存放位置。仅合并可选列表无法保证刷新后选对模型。

## 一轮对话

- `src/server/ai/discovery.ts:129`、`provider-factory.ts:83`、`builtin-search.ts:85`、`model-messages.ts:22`、`instructions.ts:62` 分别包含基于 Fetch 的发现、三种 SDK 模型构造、供应商原生联网参数、历史转换和指令拼接。现有 `server-only`、`AppError` 和日志依赖须与可共用逻辑区分。保持 `replayModelMessages` 对中断工具调用的处理和 `buildChatInstructions` 的日期、摘要、指令语义。
- `src/server/ai/generation-turn.ts:839` 的 `streamText` 与 `:933` 附近的 UI 消息流转换可复用；计时与用量不是另写一份协议的理由。`src/components/chat/chat-pool.ts:132` 处理普通发送，`src/components/chat/ChatView.tsx:1267` 的编辑及重新生成另行消费流，`src/lib/api/chat.ts:30` 停止的是站点生成任务。`ChatView-pool.test.tsx:385`、`:543`、`:930` 覆盖站内切换话题、后台重新生成及提前停止。
- `src/server/services/generation.service.ts:497` 至 `:559` 把访客扣额、消息及版本写入和站点推理入队绑定在同一事务。直连结果的保存不是一次新的站点推理。`src/server/services/message.service.ts:340`、`:391`、`:509`、`:680`、`:862` 已有消息写入、分组、结果更新及重新生成定位能力。归属、版本选中、删除与写入顺序仍由服务端负责，不能接受任意客户端覆盖整段历史。参见 `.trellis/spec/backend/chat-generation-lifecycle.md`、`chat-message-versions.md`。

### 回合边界复核

- `src/server/ai/generation-turn.ts:127`、`:145` 的两种请求摘要显式枚举字段。`src/server/services/generation.service.ts:400` 在 SQLite `immediate` 事务内复查回执；`:484` 拒绝同话题冲突，`:497–514` 另查同一访客的活动行并扣额。`src/server/db/schema/chat.ts:185` 只对话题建活动唯一索引，不需要改表。`src/server/services/demo-mode.integration.test.ts:501` 的异话题 `demo.busy` 仍适用于共享→共享。
- **两边都要区分来源。** 直连不进访客忙碌与扣额分支；共享查询也要排除直连，否则直连先发仍会挡住共享。可按 `src/server/db/schema/chat.ts:71` 的 JSON 输入是否带站点 `providerConfigId` 筛选。活动列表和话题检查不加此条件。内存 SQLite 对拟议谓词核对了 200 种组合（两轮各 5 种输入 × 同/异话题 × 排队/运行/停止中/已完成），与 AC6 一致；不是应用集成测试。
- `src/app/api/chat/_lib/generation-response.ts:54` 先 `ensureGenerationRunning` 后订阅；`src/server/ai/generation-runner.ts:424`、`:694` 的命名和回合执行可能早于订阅。首次 POST 与重试均是 `follow`，不能用 `follow` 或 `data-topic` 判断谁有权执行。`src/components/chat/ChatView.tsx:1385` 的重生成直接读 chunk，不能只在 `chat-pool.ts` 的 `onData` 处理浏览器工作。`src/server/ai/generation-stream.ts:470` 的恢复前缀只应还原显示状态。`src/components/providers/ChatPoolBridge.tsx:168` 刷新时查回执，不重发 POST；`src/app/api/chat/route.ts:34` 已有 `duplicate`，无需再实现去重。
- `src/server/ai/generation-turn.ts:904`、`:990` 的站点流不传 `onEnd`，因为有服务端累积状态。浏览器不做检查点和恢复前缀，可直接用 SDK `createUIMessageStream.onEnd`。用已安装 SDK 输入 `start`、`start-step` 和文本增量：正常 `finish` 可取正文和用量，未发 `text-end` 就 `abort` 仍可取已显示文字，二者各回调一次。这里只验证了 SDK 事件，不等于关页后还能保存。`src/server/ai/generation-runner.ts:622` 在保存后发终态。
- `src/server/ai/generation-registry.ts:26` 已有进程内活动项、取消信号和订阅；`src/server/services/generation.service.ts:780` 统一处理停止、删除和最终写入，`:897` 做启动恢复。`src/server/services/memory.service.ts:273` 要求当前访客的 `running` 回合、授权快照、选中原文和可见目标；`:391` 按回执恢复变更卡片。单独提供“追加一条助手消息”接口既绕开版本规则也无法使用记忆写入。
- `src/server/ai/memory-tools.ts:118` 的历史/知识命中集、可见记忆、首步权限和字符预算跨多次工具调用共享；不能在每次 HTTP 请求重新创建。`src/server/ai/memory-stream.ts` 的 `projectMemoryStream` 在累积前过滤私有结果。`src/lib/schemas/chat.ts:277` 的存储联合还包含用户引用等，不等于允许客户端提交的助手输出。

## 默认模型和能力范围

- `src/components/settings/models/ModelPreferencesScreen.tsx:56` 限制访客只见聊天项，`ModelPreferencesScreen.test.tsx:204` 固化了旧行为。`src/server/services/model-preferences.service.ts:65` 拒绝访客写入非聊天项，`:112` 读取运营者偏好；把页面改成四行不会自动改变执行模型。
- `src/server/ai/generation-runner.ts:859` 触发标题，`src/server/ai/generation-turn.ts:742` 触发自动压缩。两者不另扣站点次数，前提是绑定到已扣额的站点回合。`src/server/services/translation.service.ts:99`、`compression.service.ts:318` 分别在翻译未命中缓存、手动压缩确有内容时计费。混用时要明确谁执行，避免重复调用和直连回合隐式消耗站点资源。参见 `.trellis/spec/backend/demo-mode.md:76`、`model-preferences.md:64`。
- `src/server/ai/output-budget.ts:12` 先取模型输出和上下文预算的较小值，访客再受 `DEMO_MAX_OUTPUT_TOKENS` 限制。后者只在站点聊天和翻译调用中使用（`generation-turn.ts:846`、`translation.service.ts:120`），无需下发给浏览器。标题与摘要使用各自固定预算。
- `src/components/chat/ChatView.tsx:1593`、`:1732` 在翻译和手动压缩时传入操作当下选中的聊天模型，不是被翻译消息的原模型。`src/server/ai/generation-turn.ts:730` 的自动压缩阈值取本轮聊天模型的上下文长度，不取压缩模型。`src/server/services/title.service.ts:95` 起优先使用标题偏好；未指定且本轮是纯生图模型时直接截取首条消息。回归依据：`title.service.test.ts:261`、`translation.service.integration.test.ts:309`、`compression.service.integration.test.ts:332`。允许直连回合指定站点辅助模型会改变标题和自动压缩依附于已计费回合的前提。
- `src/server/ai/generation-turn.ts:290`、`:782` 处理本轮及历史附件；`src/server/ai/image/turn.ts:22` 依赖文件存储。`src/server/ai/memory-tools.ts:118` 把记忆、历史检索、知识库和写入授权与当前用户和生成任务绑定。上述能力均在首版范围，涉及站点数据的操作仍须按现有身份、消息和话题授权。
- `src/server/ai/attachments.ts:178`、`:285` 区分文档提取、原生媒体和助手生成图片；`src/app/api/files/[id]/route.ts:54` 已有 `?relay=1` 供浏览器按所有权读取站内原件（对象存储可能只允许跨域 POST），不必让供应商访问站内 URL。`src/server/ai/image/generate.ts:14`、`:308` 和 `src/server/ai/chat-image-output.ts:108` 需拆开字节/Fetch 处理与站点文件写入。`src/server/ai/image/turn.ts:165` 的默认文件名含模型名，直连不可照搬。`src/server/files/file.service.ts:298` 的 `skipSizeLimit` 会同时跳过每日上传计数，只能用于可信的站点生成字节。
- `src/server/ai/generation-turn.ts:719` 起：有消息条数限制时不用摘要；自动压缩只覆盖发送/编辑前的冻结前缀。`src/server/services/compression.service.ts:235`、`:359` 的空闲检查和条件更新不可由浏览器指定任意边界。`src/server/services/translation.service.ts:73` 先查版本及目标语言缓存。`src/server/services/title.service.ts:157` 只更新仍为默认名的话题。

## 搜索 BYOK

- `src/components/layout/SettingsNav.tsx:45` 和 `src/app/(app)/settings/search/page.tsx:20` 隐藏并拦截访客入口。`src/components/search/SearchProvidersScreen.tsx:48`、`use-search-providers.ts:22` 已支持添加、编辑、删除、顺序及自定义地址，编辑不填新密钥时保留旧值。`src/app/api/search-providers/` 的站点管理接口均为会员专用。
- `src/components/chat/SearchModePicker.tsx:92` 不向访客查询运营者配置。`off` 不联网，`builtin` 是模型原生联网，只有 `tool` 使用独立搜索凭据。`src/server/ai/generation-turn.ts:689` 在服务端注册搜索工具；`src/server/services/search-provider.service.ts:271` 对访客读取运营者凭据。当前工具执行没有向浏览器索取搜索结果的步骤。
- `src/lib/schemas/search-provider.ts:3`、`src/server/ai/search/providers.ts:34`、`:311`、`:505`：Tavily、Exa、Firecrawl 和 Brave 均支持搜索，只有前三种支持按 URL 读取。适配器使用标准 Fetch；浏览器能否直连取决于目标端点的跨域策略。`src/server/ai/search/chain.ts:31` 按配置顺序遇错切换，空结果视为成功，取消后停止。`src/server/ai/search/tool.ts:45`、`:121`、`:187`、`:251` 管理引用编号、调用额度和工具注册。沿用 `.trellis/spec/backend/chat-search-tools.md` 语义。
- 混用规则已确认，见 PRD R9、AC11。自带模型使用站点搜索时，站点持有密钥并扣搜索额度；共享模型使用自带搜索时，页面执行工具并交回搜索结果，不交出凭据。后台共享模型不应因页面关闭而改用站点搜索。
- `src/lib/schemas/search-provider.ts:76`、`:114` 的成功值含 `provider`，全失败值含 `attemptedProviders`。两者只是服务枚举名，不含密钥和自定义地址。`src/server/ai/search/chain.ts:39` 只记录实际尝试；`fetchPage` 先排除 Brave。保留这些值即可复用 `src/components/chat/{SearchToolCall,FetchToolCall,WebToolNotice}.tsx`、`src/lib/citation-sources.ts` 和 `src/lib/share/content.ts:23`。`src/server/ai/search/providers.ts:13` 的 10 秒超时按单个服务计算，不是整条链的时限。
- 现有回归依据：`src/components/search/SearchProvidersScreen.test.tsx:126`、`:183` 验证密钥与排序；`src/server/ai/search/chain.test.ts:48` 验证空结果；`src/server/ai/search/tool.test.ts:211`、`:294` 验证只有 Brave 时不注册网页读取，以及并行结果按调用顺序编号。
