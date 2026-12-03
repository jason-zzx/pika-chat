# Research: 对话 JSON 导出 / 导入 / 分享复刻中的文件处理（LobeChat、Open WebUI、LibreChat）

- **Query**: 三个开源项目的对话导出格式、导出里的文件（附件 / 生成图片）、导入、分享链接的继续 / 复刻、相关 issue
- **Scope**: external（读源码 + 官方文档 + GitHub issue / discussion）
- **Date**: 2026-12-02
- **Source snapshots**（浅克隆，下文路径都相对各仓库根目录）:
  - LobeChat（仓库已改名为 `lobehub/lobehub`）@ `b9cdebcf020fa1a661625def659b65aef063ca04`（2026-12-02）
  - Open WebUI `open-webui/open-webui` @ `926f826eaef6179c092a936eede6c7363e425975`（2026-11-25）
  - LibreChat（仓库已改名为 `LibreChat-AI/LibreChat`）@ `bb99552a252732dc4f50f37eff037982c0a7e0ba`（2026-12-01）

## 结论速览

**三个项目都不在 JSON 导出里嵌入文件字节，也都没有提供 ZIP 打包。** LobeChat 直接丢掉附件字段；Open WebUI 和 LibreChat 只保留文件引用（id / URL），所以导入到同一实例还能显示，换到别的实例就是坏链接。Open WebUI 早期把图片以 base64 内嵌在聊天 JSON 里，导出时会一起带走，但这种做法导致聊天 JSON 体积膨胀、加载变慢（discussion #13122），后来改成文件引用，结果跨实例迁移图片又失效了（issue #20119，仍未解决）。

复刻分享链接时，三个项目都**不复制文件字节**。Open WebUI 原样保留引用，访问权依赖原分享。LibreChat 去掉 `file_id`，只保留指向分享专用路由的 `filepath`。LobeChat 的开源代码里没有复刻功能。

## 对比表

| 维度 | LobeChat | Open WebUI | LibreChat |
|---|---|---|---|
| 导出格式 | 单话题：图片 / 文本(Markdown) / PDF / JSON（`full` 默认 + `simple` OpenAI 兼容）；全量：服务端后台任务生成 JSON 数据库导出 | 单聊天：JSON / PDF / TXT 等；用户设置里「Export Chats」导出全部；管理员可导出所有用户聊天和整个 SQLite 数据库 | 单会话：markdown / text / json / csv / screenshot(png)；**没有批量导出**（issue #3768 仍开着） |
| JSON 结构 | 话题：`{version:'2.0', title, messages[], exportedAt}`；全量：`{data:{<table>:rows[]}, mode:'postgres', schemaHash}` | `[ChatResponse]` 数组：`{id,user_id,title,chat:{history:{messages:{},currentId},models,...},meta,pinned,folder_id,created_at,...}`；**没有版本字段** | `{conversationId,endpoint,title,exportAt,branches,recursive,options?, messages \| messagesTree}`；**没有版本字段** |
| 导出里的文件 | **不导出**：话题 JSON 不写 `fileList/imageList/videoList`；全量导出把 `files`/`messagesFiles`/`globalFiles` 等表注释掉了 | **只导出引用**：`files[]` 里有 `id`、`url`（文件 id 或 `/api/v1/files/<id>/content`）、`name`；只有临时聊天把图片以 base64 内嵌 | **只导出引用**：消息原样导出，`files[]`/`attachments[]` 带 `file_id`、`filepath` 等元数据，不含字节 |
| 导入格式 | 话题导入：自家 `full`（带 `version`）或消息数组（simple / OpenAI 风格）；全量导入只接受自家 pg 导出；另有 Claude Code / Codex 会话导入；**不支持 ChatGPT** | 自家格式（新格式 / 旧版无 `chat` 包裹的格式）+ ChatGPT `conversations.json`（检测 `mapping` 键） | 自家 JSON + ChatGPT + Claude + ChatbotUI v1（按内容判断格式） |
| 导入入口和归属 | 侧栏话题下拉菜单「Import Topics」→ 导入到**当前助手**（`activeAgentId`/`activeGroupId`）；全量导入在 设置→数据存储 | 设置→数据控制→Import Chats；也可以把文件拖进侧栏或文件夹；`folder_id` 无效或不可写时置空 | 设置→数据与隐私→Import；endpoint 不可用时退回第一个可用 endpoint；model 用 `resolveImportDefaultModel` 决定 |
| id 重映射 | 新 topicId、新 messageId，并按 `idMapping` 重建 `parentId`；system 消息丢弃 | 新 chat id（uuid4）；消息 id 原样保留（行主键是 `{chat_id}-{message_id}`，靠 chat id 区分） | 新 conversationId；`cloneLineage` 为每条消息生成新 messageId 并重建父子关系 |
| 大小限制和校验 | 话题导入：zod 只校验 `data: string`，代码里没看到大小上限（未验证 body 上限）；全量导入超过 500 条时先把 JSON 传到 S3 再导入 | 文档写明「没有硬编码上限」；后端 `ChatImportForm.chat: dict`，几乎不校验 | 默认 250 MiB（`CONVERSATION_IMPORT_MAX_FILE_SIZE_BYTES`）；单文档约 16 MB（Mongo BSON 上限）；按用户和 IP 限流；只收 `.json` |
| 导入后的文件 | 本来就没有附件，导入后没有附件 | 引用原样写入；同实例能显示，跨实例坏图；继续聊天可能报 `illegal base64 data`（#20119） | `files` 原样写入（默认 `excludeFiles=false`）；跨实例时引用指向不存在的文件（根据代码推断，没找到专门 issue） |
| 公开分享链接 | 有：`topic_shares`，可见性 `private`/`link`；`link` 不需要登录 | 有：`/s/<share_id>` 快照；可见性分 Private / Public（实例内登录用户）/ Open（不用登录） | 有：`/share/<shareId>`；默认实例内登录用户可见，`ALLOW_SHARED_LINKS_PUBLIC` 打开后无需登录 |
| 从分享复刻 / 继续 | **开源代码里没有**（i18n 里有 `sharePage.actions.tryItYourself`「做同款」，但开源代码没用到，可能只在云版闭源代码里，未验证） | 有：「Clone Chat」（`POST /chats/{id}/clone/shared`）+ 每条回复下的「Fork chat」（`POST /chats/{id}/fork`）；需要登录 + `chat.import` 权限 | 有：「Continue this chat」（`POST /api/share/:shareId/fork`）；需要登录（`requireJwtAuth`）+ 限流；只复制当前分支 |
| 复刻时的文件 | — | **不复制**：引用原样写进新聊天；能否读取取决于 `has_access_to_file` 能否经「包含该文件的分享聊天」授权 | **不复制字节**：去掉 `file_id`，保留 `filepath`（已改写成 `/api/share/<shareId>/files/<fileId>`）；分享的文件快照本身也只是元数据，「no byte copy」 |
| 复刻落点 | — | 复刻者自己的聊天列表，不放进文件夹；标题 `Clone of …` / `… (fork)`；去掉原主的 params、tool、filter、variables | 复刻者自己的新会话；endpoint / model / preset 由 `resolveSharedForkSelection` 按分享的 spec 和复刻者权限决定 |

## 各项目要点

### LobeChat

- **话题 JSON 导出**（前端生成）：`src/features/ShareModal/ShareJSON/generateFullExport.ts:17-72` 的字段白名单里只有 content、时间戳、id、parentId、model/provider、插件和工具字段、metadata、reasoning、search、traceId，**没有** `fileList`/`imageList`/`videoList`（类型定义见 `packages/types/src/message/ui/chat.ts:256-266`）。`simple` 模式（`generateMessages.ts`）只有 `role/content/tool_call_id/tools`。类型和 `version: '2.0'` 定义在 `packages/types/src/export.ts:14-85`。
- 官方文档明说导出不包含附件：`docs/usage/agent/topic.mdx:161`：「A conversation export is not a complete account backup or a package of every attachment and Agent setting.」
- **话题导入**：入口 `src/features/AgentSidebar/Topic/useDropdownMenu.tsx:68-83`（`file.text()` → `JSON.parse` 检查 → `importTopic`）。`src/store/chat/slices/topic/action.ts:413` 写入当前 `activeAgentId`/`activeGroupId`。tRPC 定义在 `apps/server/src/routers/lambda/topic/create.ts:238-258`（`data: z.string()`，先用 `assertCanUseConversationTargets` 检查目标助手）。核心逻辑在 `packages/database/src/repositories/topicImporter/index.ts:69-243`：解析数组或带 `version` 的对象，过滤 system 消息，在一个事务里插入 topic、messages、messagePlugins；`idGenerator` 生成新 id，`idMapping` 重建 `parentId`；数据里没有 parentId 时串成线性链；时间戳缺失时用 `now + index`。
- **全量导出**：`apps/server/src/services/dataExport/index.ts:203-214` 由后台任务生成 `{data, mode:'postgres', schemaHash}`，存到对象存储 `exports/<ws|user>/<taskId>.json`，下载用短期签名链接；只有工作区 Owner 能用（`withRbacPermission('workspace:delete:all')`，`apps/server/src/routers/lambda/exporter.ts:29-30`）。`packages/database/src/repositories/dataExporter/index.ts:54-110` 把 `files`、`messagesFiles`、`globalFiles`、`knowledgeBases` 等表**注释掉**了，所以文件不进全量导出。导入端 `packages/database/src/repositories/dataImporter/index.ts` 按 `clientId` 去重 / 跳过，并维护 `idMaps`。
- **分享**：`topic_shares` 表（`packages/database/src/schemas/topic.ts:251-276`），可见性 `private | link`；`TopicShareModel.findByShareIdWithAccessCheck` 只在 `private` 时拒绝非所有者。分享页在 `apps/share/src/features/topic/*`，开源代码里没有复刻 / 继续入口，只有「Copy for AI」（复制一段提示词）。站内的「Duplicate」「Fork from message」（`cloneTopic`/`forkTopic`）只能在自己的话题内使用。
- 相关 issue：#23327（open，话题 JSON 导出会漏掉内容恰好是 `...` 的用户消息）；#12164（2.x 去掉了「导出数据」后又被要求加回）；#7727、#13339、#11396（全量导入后助手或分组恢复不正确）。**没有找到**关于导出丢图片的 issue，可能是因为文档已经声明导出不含附件。

### Open WebUI

- **单聊天导出**：`src/lib/components/layout/Navbar/Menu.svelte:102-117`（以及 `Sidebar/ChatMenu.svelte:118`）把 `getChatById` 的结果包成数组 `JSON.stringify([chatObj])`，文件名 `chat-export-<ts>.json`。**导出全部**：`src/lib/components/chat/Settings/DataControls.svelte:93-98`（`getAllChats`）。管理员的「Export All Chats (All Users)」和「Download Database」在 `src/lib/components/admin/Settings/Database.svelte`。
- **文件在消息里怎么存**：
  - 普通聊天：图片也走 `uploadFileHandler`，上传后 `fileItem.id = uploadedFile.id; fileItem.url = \`${uploadedFile.id}\``，`fileItem.file = uploadedFile`（`src/lib/components/chat/MessageInput.svelte:1236-1241`）。
  - 临时聊天：图片以 `readAsDataURL` 得到的 base64 data URL 内嵌（同文件 `:1384-1400`）。
  - 生成图片：`backend/open_webui/routers/images.py` 的 `upload_image` 存成 file 行，URL 用 `request.app.url_path_for('get_file_content_by_id')`，即 `/api/v1/files/<id>/content`（约 `:535`）。
- 官方文档原话（`open-webui/docs` 仓库 `docs/features/chat-conversations/data-controls/import-export.md:23-26`）：「Images and attached files are not in the export … keeps only each file's ID and name … Import the chat on another Open WebUI instance and those images do not load … A temporary chat is the exception. Images stay inside the chat as base64 data and other files as their extracted text」。
- **导入**：`DataControls.svelte:36-91` 在前端读文件 → `getImportOrigin`（任一元素有 `mapping` 键就当作 ChatGPT 导出，`src/lib/utils/index.ts:849`）→ `convertOpenAIChats`。`extractOpenAIMessageContent`（`:889`）只保留字符串 parts，DALL·E 等图片 part 被丢掉；`validateChat` 要求 content 是字符串，不满足就整条会话丢弃。后端 `POST /api/v1/chats/import`（`backend/open_webui/routers/chats.py:934`）→ `Chats.import_chats`（`backend/open_webui/models/chats.py:829-898`）：新 uuid4 chat id，无效的 `folder_id` 置空，`set_message_authors` 把消息作者改成导入者，消息写入 `chat_message`，主键 `f'{chat_id}-{message_id}'`（`models/chat_messages.py:343-349`）。没有任何文件重建或校验。文档说「没有硬编码大小上限」，重复导入会产生重复聊天。
- **分享和复刻**：`shared_chat` 表存分享时的 chat JSON 快照（`backend/open_webui/models/shared_chats.py`）。另有 `share_mode='continue'`（Allow replies，多人在同一个实时聊天里回复）。
  - 复刻接口：`clone_shared_chat_by_id`（`routers/chats.py:2143-2215`）和 `fork_chat_by_id`（`:1956-2083`，截取到指定消息为止的单条分支，逻辑在 `utils/chat_fork.py`）。两者都要求 `get_verified_user` + `require_chat_import_permission`。
  - 复刻内容经 `shared_chat_response`（`:187-217`）去掉原主的 `params/tool_servers/tool_ids/filter_ids/variables` 和消息 `meta`，原主的消息改归复刻者，然后走同一个 `Chats.import_chats`。
  - **文件引用原样复制**。前端入口在 `src/routes/s/[id]/+page.svelte:52-54, 162-202`（`canClone` = 已登录且是 admin 或有 `permissions.chat.import`）。
- 复刻后文件的可读性：`backend/open_webui/utils/access_control/files.py:50-120` 的 `has_access_to_file` 会在「文件属于某个分享聊天，且用户能读该分享」时放行读取。由此推断：复刻出的聊天能显示原图，前提是原分享还在；原分享删除后会怎样，没有验证。
- **已知问题**：
  - issue #20119（open，被重新标为 feature）：维护者 Classic298 说明，图片改成服务器文件之后，导出只带引用，同实例导入正常，跨实例没有图片；目前跨实例迁移只能搬整个数据目录。有用户报告导入后继续聊天报 `illegal base64 data at input byte 8`。
  - discussion #31833：第三方脚本 `mozzie49/owui-image-carry`，把已授权的上传图片字节嵌进导出 JSON，作为过渡方案。
  - discussion #13122：旧方案（base64 内嵌在聊天 JSON）的代价，例如单张 PNG 让聊天 JSON 增大约 9.8 MB；有用户报告 3 张 JPEG（约 6.4 MB）时响应达到约 149 MB，加载慢且无法利用缓存。
  - issue #19393：分享链接里的图片不显示（401 / not found）；已关闭，但 2026-07 和 2026-10 仍有人复现。
  - discussion #16535：用户希望能导出 Markdown + ZIP（带图片），尚未实现。

### LibreChat

- **导出**：`client/src/hooks/Conversations/useExportConversation.ts:315-347` 在前端组装 `{conversationId, endpoint, title, exportAt, branches, recursive, options?}`，再加 `messages`（顺序）或 `messagesTree`（递归）。消息来自 `dataService.getMessagesByConvoId`；`useBuildMessageTree.ts:7-10` 只去掉 `trigger`，`files`/`attachments` 等字段原样导出（只有引用和元数据，不含字节）。官方文档（`LibreChat-AI/docs` 仓库 `content/docs/features/import_convos.mdx:56-68`）写明 json 是「可再次导入」的格式，并且「There's no export of all your conversations at once」。
- **导入**：`POST /api/convos/import`（`api/server/routes/convos.js:784-833`，multer 只收 `.json`，`importFileFilter` 在 `routes/files/multer.js:52`；上限 `resolveImportMaxFileSize()` 默认 262144000 字节，见 `packages/api/src/utils/import.ts:4`；有 IP 和用户两级限流）。格式识别在 `api/server/utils/import/importers.js:96-124`：数组且有 `chat_messages` → Claude；数组且有 `mapping` → ChatGPT；有 `version` 和 `history` → ChatbotUI；有 `conversationId` 和 `messages`/`messagesTree` → LibreChat。
  - `importLibreChatConvo`（`:297-409`）：endpoint 不可用时退回第一个可用 endpoint，`resolveImportDefaultModel` 决定 model；`sanitizeImportedMessage`（`:62-90`）去掉私有字段和 MCP-UI 资源；`cloneMessagesWithTimestamps`（`api/server/utils/import/fork.js:48-74`）用 `cloneLineage` 生成新 messageId。
  - 默认 `excludeFiles=false`，`forkFileScope` 原样保留 `files`（`packages/api/src/conversations/files.ts:86-96`）。**没有任何文件重建代码**，所以跨实例导入后 `file_id`/`filepath` 指向不存在的文件（根据代码推断，没找到专门 issue）。
  - ChatGPT 导入：`formatMessageText`（`importers.js:570-599`）把非字符串的 part（例如图片指针）转成一段 ```json 代码块文本，**图片不导入**。Claude 导入只取 text 和 thinking。
- **分享和继续**：
  - 公共只读接口 `GET /api/share/:shareId`（`api/server/routes/share.js:306-356`，`optionalJwtAuth`）。分享快照里的文件 URL 被改写为 `/api/share/<shareId>/files/<fileId>`（`packages/data-schemas/src/methods/share.ts:578-605`），并去掉 `storageKey`、`user` 等敏感字段。`fileSnapshots` 的 schema 注释写明「References the original stored object (no byte copy)」（`packages/data-schemas/src/schema/share.ts:22-30`）。
  - 「Continue this chat」= `POST /api/share/:shareId/fork`（`share.js:358-404`，`requireJwtAuth` + fork 限流）→ `forkSharedConversation`（`fork.js:396-552`）：
    - 只克隆当前分支（客户端传 `targetMessageIndex` 和 `shareRevision`；分享在此期间被更新会拒绝请求，返回 `SHARE_REVISION_MISMATCH`）；
    - `stripSharedFileIds`（`:356-369`）去掉 `files`/`attachments` 里的 `file_id`，只保留 `filepath` 等「render-only」元数据，注释说明这样做是为了防止复刻者在下一轮把原主的文件重新喂给模型；
    - 写入复刻者自己的 tenant 和新会话，endpoint、model、preset 由 `resolveSharedForkSelection` 按分享的 spec 和复刻者有权使用的 agent 决定。
  - 文档 `shareable_links.mdx:30, 67`：分享时可开关「Share files in this conversation」；「The files are copied as they were when you shared; if you later delete or replace the original, the link stops serving it」。这里的「copied」与代码里「no byte copy」的注释不一致，代码层面只复制了元数据。复刻时「plus any shared files on it」。由此推断：复刻出的会话里图片仍走 `/api/share/<shareId>/files/...`，删掉分享或原文件后会失效（未验证）。
  - 站内 fork 有「Leave out files」选项（`excludeFiles`，`content/docs/features/fork.mdx:33-37`）。
- **已知问题**：
  - #3768（open，最高票之一）：没有批量导出；维护者认为批量导出需要服务端路由。
  - #18468（closed）：在 `modelSpecs.enforce` 下复刻分享链接，生成的会话没有 model spec，第一条消息被拒。
  - #15229（open）、#13630：ChatGPT 导入失败。
  - **没有找到**关于「导出 / 导入后图片丢失」的 issue（搜索覆盖有限）。

## 与本项目相关的事实对照（只陈述，不做建议）

- 三家都没有 ZIP 包或 base64 内嵌的「可移植 JSON」；唯一内嵌过 base64 的是 Open WebUI 的旧方案和临时聊天，旧方案已因性能问题放弃。
- 复刻分享链接时，三家（有此功能的两家）都没有把文件复制到复刻者名下：Open WebUI 依赖原分享的文件授权，LibreChat 依赖分享专用的文件路由，并主动去掉 `file_id`，防止复刻者在后续轮次把原主文件发给模型。
- 导入时都会重新生成会话 id；LobeChat 和 LibreChat 还重新生成消息 id 并重建父子关系，Open WebUI 靠 `{chat_id}-{message_id}` 复合主键避免冲突。

## External References

- LobeChat: https://github.com/lobehub/lobehub/blob/b9cdebcf020fa1a661625def659b65aef063ca04/src/features/ShareModal/ShareJSON/generateFullExport.ts
- LobeChat: https://github.com/lobehub/lobehub/blob/b9cdebcf020fa1a661625def659b65aef063ca04/packages/database/src/repositories/topicImporter/index.ts
- LobeChat: https://github.com/lobehub/lobehub/blob/b9cdebcf020fa1a661625def659b65aef063ca04/packages/database/src/repositories/dataExporter/index.ts
- LobeChat: https://github.com/lobehub/lobehub/blob/b9cdebcf020fa1a661625def659b65aef063ca04/docs/usage/agent/topic.mdx
- LobeChat issues: https://github.com/lobehub/lobehub/issues/23327 , https://github.com/lobehub/lobehub/issues/12164
- Open WebUI: https://github.com/open-webui/open-webui/blob/926f826eaef6179c092a936eede6c7363e425975/backend/open_webui/routers/chats.py
- Open WebUI: https://github.com/open-webui/open-webui/blob/926f826eaef6179c092a936eede6c7363e425975/backend/open_webui/models/chats.py
- Open WebUI: https://github.com/open-webui/open-webui/blob/926f826eaef6179c092a936eede6c7363e425975/src/lib/components/chat/MessageInput.svelte
- Open WebUI: https://github.com/open-webui/open-webui/blob/926f826eaef6179c092a936eede6c7363e425975/backend/open_webui/utils/access_control/files.py
- Open WebUI docs: https://github.com/open-webui/docs/blob/main/docs/features/chat-conversations/data-controls/import-export.md , https://github.com/open-webui/docs/blob/main/docs/features/chat-conversations/chat-features/chatshare.md
- Open WebUI issues/discussions: https://github.com/open-webui/open-webui/issues/20119 , https://github.com/open-webui/open-webui/discussions/31833 , https://github.com/open-webui/open-webui/discussions/13122 , https://github.com/open-webui/open-webui/issues/19393 , https://github.com/open-webui/open-webui/discussions/16535
- LibreChat: https://github.com/LibreChat-AI/LibreChat/blob/bb99552a252732dc4f50f37eff037982c0a7e0ba/api/server/utils/import/importers.js
- LibreChat: https://github.com/LibreChat-AI/LibreChat/blob/bb99552a252732dc4f50f37eff037982c0a7e0ba/api/server/utils/import/fork.js
- LibreChat: https://github.com/LibreChat-AI/LibreChat/blob/bb99552a252732dc4f50f37eff037982c0a7e0ba/api/server/routes/share.js
- LibreChat: https://github.com/LibreChat-AI/LibreChat/blob/bb99552a252732dc4f50f37eff037982c0a7e0ba/packages/data-schemas/src/methods/share.ts
- LibreChat: https://github.com/LibreChat-AI/LibreChat/blob/bb99552a252732dc4f50f37eff037982c0a7e0ba/client/src/hooks/Conversations/useExportConversation.ts
- LibreChat docs: https://github.com/LibreChat-AI/docs/blob/main/content/docs/features/import_convos.mdx , https://github.com/LibreChat-AI/docs/blob/main/content/docs/features/shareable_links.mdx , https://github.com/LibreChat-AI/docs/blob/main/content/docs/features/fork.mdx
- LibreChat issues: https://github.com/LibreChat-AI/LibreChat/issues/3768 , https://github.com/LibreChat-AI/LibreChat/issues/18468

## Related Specs

- `.trellis/spec/backend/chat-share.md`：本项目第一期分享契约（`buildShareMessages`、分享文件 URL `/api/shares/<shareId>/files/<fileId>`），与 LibreChat 的分享专用文件路由形态相近，可对照阅读。

## Caveats / Not Found

- LobeChat 分享页「做同款 / Try it yourself」的 i18n key 在开源代码里没有被使用，是否在云版闭源代码里实现了复刻：**未验证**。
- LobeChat 话题导入的请求体大小上限（tRPC / 部署层）：**未验证**。
- Open WebUI 删除分享后，复刻出的聊天里图片是否失效：根据 `has_access_to_file` 推断，**未实测**。Open WebUI 从 base64 内嵌改为文件引用的确切版本：只知道 v0.6.43 时已经是引用（据 #20119），**未确认**。
- LibreChat 跨实例导入后图片坏链、复刻后删除分享导致图片失效：根据代码推断，**没有找到对应 issue**，也未实测。官方文档对分享文件「copied」的说法与代码注释「no byte copy」不一致，以代码为准。
- GitHub 搜索结果受关键词限制，"没有找到 issue" 不代表不存在。
