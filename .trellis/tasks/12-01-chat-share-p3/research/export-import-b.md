# Research: 同类项目的对话导出 / 导入 / 分享复刻（文件如何携带）— B 组

- **Query**: Cherry Studio、NextChat、Chatbox、big-AGI、ChatGPT 官方、Claude.ai 的对话导出格式、文件（附件 / 生成图）在导出中的携带方式、导入入口与归属、分享链接能否「继续 / 复刻」、相关已知问题
- **Scope**: external（源码 + 官方帮助中心）
- **Date**: 2026-12-02
- **源码快照**（`git clone --depth 1`，均为 2026-12 的 main）：
  - CherryHQ/cherry-studio `1aaa9413`（package.json 2.2.6）
  - ChatGPTNextWeb/NextChat `1d3dc331`
  - chatboxai/chatbox `44cf903f`
  - enricoros/big-AGI `efd57c6e`

## 总表

| 项目 | 单对话导出格式 | 可重新导入的格式 | 文件在导出里怎么走 | 导入后归属 | 分享链接 → 继续 / 复刻 |
|---|---|---|---|---|---|
| Cherry Studio (2.2.x) | Markdown（含/不含思考）、纯文本、图片、DOCX、Notion / 语雀 / Obsidian / Joplin / 思源 | **没有本应用的单话题 JSON**；只有整机备份 ZIP，外加 ChatGPT / Claude 官方导出的 JSON | Markdown 导出会弹框让用户选：`embed`（base64 data URI，单图上限 10 MiB）/ `folder`（`assets/` 目录与 .md 同级）/ `none`。整机备份是 ZIP，把整个 `Data/` 目录（含文件）一起打包；「精简备份」不带文件 | 每次导入都新建一个助手（「ChatGPT 导入」/「Claude 导入」），对话作为话题挂在它下面；源 id 一律映射成新 id | 无（桌面应用，没有托管的分享链接） |
| NextChat | 图片、Markdown、「JSON」（OpenAI 微调格式 `{messages:[{role,content}]}`，只导不入） | 整机备份 JSON（所有 store 一次导出） | **只放引用**：上传的图片存在浏览器 Service Worker 的 Cache Storage，消息里只有 `/api/cache/<nanoid>.<ext>` URL，备份不带字节；SW 不可用时退化成 ≤256 KB 压缩后的 base64 内联 | 按会话 id、消息 id 合并进本地 store | 分享走第三方 ShareGPT（`shareg.pt`），NextChat 里没有「继续」入口 |
| Chatbox | Markdown、TXT、HTML（图片以 base64 内联）；另有「查看原始 JSON」，只用于查看 | 备份 V3 ZIP（默认）、V2 ZIP、V1 JSON；可只选部分会话 | **V3 / V2 用 ZIP，附件单独成文件**：`resources/000000.png` + `resources.jsonl` 索引（记录原 storageKey）。V1 JSON 明确不含图片和附件 | 按原 id 覆盖同 id 会话和资源，其他本地会话保留。DeepSeek 导入则总是新建会话，资源用新 key | 无托管分享链接 |
| big-AGI | `<name>_agi.json`（该对话及其依赖项）、Markdown | 统一的 `vnd.agi.export` JSON（新旧格式都能读）；整机 flash backup JSON | **默认不带图片**：只保留 `dblob` 引用，导入后显示图片缺失（文档写明的 Gap）。只有「设备备份」勾选 *Include Binary Images* 时，才把 IndexedDB 里的 base64 图片直接塞进同一个 JSON（界面警告 "Files too large may get corrupted"）。单文件上限 500 MB | 按 id 合并（new / same / ahead / conflict…），先预览再写入；冲突时可选「keep both」，此时分配新 id | 有。链接查看页有「Import on big-AGI」「Import as New」「Import Over」，导入到查看者本地浏览器存储；消息原样复制，图片引用不可用（据代码推断） |
| ChatGPT 官方 | 无单对话导出；整号导出 ZIP | 官方无对话导入（未找到文档） | ZIP 内有 `conversations*.json`；附件和生成图作为独立文件放在 ZIP 根目录（`file_<hex>-*.dat`，旧版放在 `dalle-generations/`），消息里用 `sediment://file_…` / `file-service://file-…` 指针引用（第三方逆向文档，置信度 high） | — | **可以**：「Continuing a shared conversation creates a separate, private conversation in the recipient's account」。复制时图片 / 文件是否一起复制，官方未说明（**未验证**） |
| Claude.ai | 无单对话导出；整号导出（邮件链接） | 「Exported data can't be imported into another personal Claude account」 | 导出不含原始上传文件（"They don't include the original files you uploaded"） | — | **不可以**：分享为只读快照，"Viewers can't continue the chat"，不能复制到自己账号；附件不进入快照（同组织内共享除外） |

## 分项目说明

### Cherry Studio

- 话题导出菜单：`src/renderer/hooks/chat/useConversationExportMenuOptions.ts:3-14`，可选 docx / image / joplin / markdown / markdown_reason / notion / obsidian / plain_text / siyuan / yuque，**没有 JSON**。
- Markdown 导出携带图片的三种模式：`src/renderer/services/markdownImageExport.ts:1-12`（文件头注释）、`:34`（`ImageExportMode = 'embed' | 'folder' | 'none'`）、`:37`（`MAX_EMBED_IMAGE_BYTES = 10 * 1024 * 1024`，注释为 "Base64 inline payloads beyond this size bloat the .md past ~13 MiB"）。导出时由 `buildMarkdownWithImages`（`src/renderer/services/ExportService.ts:548-583`）询问用户选哪种模式。单张图片读取失败或超出上限会跳过并计数，不会中断导出。`folder` 模式写入 `<dir>/assets/`，写入失败的图片会再从 .md 中删掉对应链接（`ExportService.ts:585-656`）。
- 移动端文档 `docs/website/content/mobile/sharing-and-export.md` 写道：「附件说明也不等于已打包附件原件」，即附件只保留一段说明文字。
- 整机备份：`src/renderer/services/BackupService.ts:63-71` 生成 `cherry-studio.<时间>.zip`。主进程 `src/main/services/LegacyBackupManager.ts`：`DIRECT_BACKUP_VERSION = 7`（`:67`）；`metadata.json` 字段包括 `version` / `appVersion` / `platform` / `resources{database,cache,indexedDB,localStorage,data}`（`:248-264`）；完整复制 `Data/` 目录（`:436-472`）；slim 模式只保留 sqlite 和 `cache.json`。i18n `settings.data.backup.skip_file_data_help`（「精简备份」）的文案是：「备份时跳过备份图片、知识库等数据文件，仅备份聊天记录和设置」。恢复会整机替换并重启；版本更新的备份会报 `BACKUP_NEWER_VERSION` 并拒绝恢复（`:1037-1049`）。
- 导入：入口在 设置 → 数据设置 → 导入（`src/renderer/pages/settings/DataSettings/ImportMenuSettings.tsx`），文件选择器只允许 `.json`（`ImportPopup.tsx:73-74`）。`ImportService`（`src/renderer/services/import/ImportService.ts`）的流程：
  - 注册的导入器只有 ChatGPT 和 Anthropic 两个（`:20`），按内容自动识别格式。
  - 先完整解析，再开始写入（`:119`）。
  - 每次导入新建一个助手（`:130`，名称取自 `import.<name>.assistant_name`，如「ChatGPT 导入」）。
  - 每个对话建一个话题，按 parent 关系逐层写入消息，源 id 映射为新 id（`:300-365`）。
  - 写入失败时回滚本次新建的话题和助手（`:153`，`rollbackCreatedAssistant`）。
- 导入器只取文本，丢弃文件：
  - `ChatgptImporter.ts:144-153` 只保留 `parts` 中的字符串，生成单个 text part。助手消息一律标记为 `gpt-5`（`:157`），仅用于显示 logo。
  - `AnthropicImporter.ts` 只处理 text / thinking / tool_use，不读 `attachments` / `files`（`:265-313`、`:328-331`）。
- 另有面向 Agent 会话的本地历史导入（Claude Code、Codex、DeepSeek ZIP 等，目录 `src/main/services/conversationImport/`、`src/main/ai/agentSession/import/`）。其中 DeepSeek ZIP 导入有限额：单条目 32 MiB、归档 512 MiB、解压总量 1 GiB、最多 20,000 个条目（`deepseekArchive.ts:12-14, 45-56`）。
- 已知问题：没有找到「备份后图片丢失」类 issue（整机 ZIP 本身带着文件）。相关问题集中在备份体积和恢复失败，例如 #22904「完整备份无法恢复，而精简备份可以」、#22918「希望增加仅配置的备份」，以及 WebDAV 上传遇到 HTTP 413 时报 `BACKUP_WEBDAV_TOO_LARGE`（`src/main/services/WebDav.ts:91`）。

### NextChat

- 整机备份：`app/store/sync.ts:58-83`。
  - `export()` 把 `getLocalAppState()` 序列化为 `Backup-<日期>.json`。顶层键是各 store 名：`chat-next-web-store` / `access-control` / `app-config` / `mask-store` / `prompt-store`（`app/constant.ts:91-96`，`app/utils/sync.ts:41-47`）。没有 version 字段，各 store 自己带 persist version。
  - `import()` 执行 `mergeAppState` 后 reload：会话按 id 合并，同 id 会话里只追加缺失的消息 id（`app/utils/sync.ts:66-100`）。
  - 入口在 设置 → 同步 → 本地数据 的「导出 / 导入」（`app/components/settings.tsx:562,570`）。没有大小限制，也没有校验，解析失败只弹 toast。
- 单会话导出（`app/components/exporter.tsx:153`，可选 text / image / json）：JSON 实际是 `{messages:[{role:"system",…},{role,content}…]}`（`:655-679`，即 OpenAI 微调格式），**没有对应的导入**。
- 图片存储方式：`uploadImage`（`app/utils/chat.ts:144-166`）把图片 POST 到 `/api/cache/upload`，由 Service Worker（`public/serviceWorker.js:22-40`）写入 Cache Storage `chatgpt-next-web-file`，返回 `/api/cache/<nanoid>.<ext>` URL 存进消息。SW 不可用时改用 `compressImage(file, 256*1024)`，把 base64 data URL 内联进消息。所以备份 JSON 里通常只有 URL，**不带图片字节**。
- 分享：`app/client/api.ts:191-226` 把消息 POST 到 sharegpt.com，返回 `https://shareg.pt/<id>`。NextChat 本身没有分享查看页，也没有「继续 / 复刻」。另有本地 `forkSession()`（`app/store/chat.ts:243-267`），复制当前会话并给消息分配新的 nanoid。
- 已知问题：
  - #5509「Webdav sync image is missing」（2024-09）：新设备同步后其他内容正常，只有图片不显示。
  - #6970（2026-12）：备份 / 同步默认带上 API key；`clearAllData()` 不清 SW 图片缓存。

### Chatbox

- 权威说明在仓库文档 `docs/technical/data-backup.md`（Last updated 2026-11-17）。
  - **V3 ZIP（默认）**：`sessions/<id>.jsonl`（每个会话一个 JSONL，头行是会话设置）、`settings.json`、`copilots.json`、`session-settings.json`，附件独立存为 `resources/000000.<ext>`，另有 `resources.jsonl` 索引（记录原 storageKey / 路径 / MIME）和 `complete.json`（统计，仅供参考）。路径规则见 `packages/chatbox-core/src/backup-v3/layout.ts:4, 21-31, 63-67`。
    - 容量限制：单条 JSONL 记录 16 MiB、结构化数据合计 2 GiB、单资源 512 MiB、解压总量 3 GiB、ZIP < 4 GiB（不支持 ZIP64）、最多 65,534 个 entry。
    - 允许用户解压、编辑后重新打包再导入。
  - **V2 ZIP（兼容旧版）**：`manifest.json`（带 SHA-256）+ `sessions/<id>/session.json` + `resources/`；单个 JSON 上限 128 MiB。原先以 `data-url-base64` 存储的资源，在 ZIP 里改存原始二进制。
  - **V1 JSON（兼容旧版）**：顶层是 `configVersion: 15`、`__exported_items`、`__exported_at`、`chat-sessions-list`、`session:<id>`。文档原话：「图片、附件、网页缓存及其引用……不写入此选项」，附件消息只保留身份和空正文。
  - 导入语义：「本客户端导入按原 ID 覆盖会话及资源，其他本地会话保留」。先提交附件，再写配置，最后逐个会话事务替换。缺附件时保留正文和资源引用并汇总报告；中途取消时已提交的部分保留。入口在 设置 → 数据（`src/renderer/components/settings/DataSections.tsx`），可以只选部分会话。
- 单会话输出：`src/shared/types.ts:22`（`'Markdown' | 'TXT' | 'HTML'`）。HTML 用 `data:<mime>;base64,` 内联图片（`src/renderer/lib/format-chat.tsx:71-83`）；附件在各格式里都只列文件名。工具栏的「Session Raw JSON」（`src/renderer/components/layout/Toolbar.tsx:87-92`，`formatSessionAsJson` 位于 `packages/chatbox-core/src/utils/row-chat-export.ts:238`）只在 JSON viewer 里查看，文档明确它「不作为整包恢复文件」。
- DeepSeek 导入（`docs/technical/deepseek-import.md`）：接受 DeepSeek 的 V3 导出 ZIP 或下载链接。每个源对话新建一个本地会话，重复导入就再复制一份。图片原件进入资源存储并使用新 key；缺失的原件和非图片附件变成提示占位。历史消息不带模型身份，新会话使用当前默认模型。
- 已知问题：
  - #2673（2025-10，open）「数据备份中包含聊天中的图片」，维护者回复：「目前版本不支持导出图片，已经在未来的规划中了」。
  - #3746（2026-06，open）「Image backup not working」：在另一台设备恢复后图片空白，回到原设备才显示，说明备份只记录了引用路径。
  - 两者都对应旧的 JSON 备份。V2 / V3 ZIP 才把附件作为独立文件带上。

### big-AGI

- 设计说明 `kb/modules/TRADE.md`。导出文件是一个 JSON 文本：`{schema:'vnd.agi.export', schemaVersion:1, origin{app,tenantSlug,exported}, requires?, sections:[{type, schema, requires?, items:[{id,data,meta?}]}]}`（`src/modules/trade/trade.types.ts:13-38`）。
  - 导入时 id 不变，按 id 与本地对比得出 relation（new / same / ahead / behind / mergeable / conflict / removed），预览确认后才写入。
  - 冲突时用户可选「keep both」，这时分配新 id。
  - 单文件超过 500 MB 时双向拒绝（`trade.files.ts:36-37`）。
  - 单对话下载文件名为 `<name>_agi.json`，内容是该对话加上它依赖的项（personas）。
- 图片明确不进入导出：TRADE.md 的 Gaps 一节写道 "Images and other binaries are not in the export; chats import with their image references and show a missing image where the device does not have it. Both dialogs say so."。导出对话框中 Images 一行固定写着 'not exported: only a device backup holds them'（`TradeExportAll.tsx:159`）。
- 图片存储：图片以 base64 字符串存在 IndexedDB `Big-AGI.largeAssets`（`src/modules/dblobs/dblobs.images.ts:24-30`），消息 fragment 里只存 `{reftype:'dblob', dblobAssetId, mimeType, bytesSize}`（`src/common/stores/chat/chat.fragments.ts:379-381`）。
- 设备备份（flash backup，`src/modules/trade/BackupRestore.tsx`）：
  - schema 为 `vnd.agi.flash-backup`（`:48-62`）；默认排除 `Big-AGI` 这个 IDB，也就是图片（`:39-41`）。
  - 勾选「Include Binary Images」后，把整个 IDB（含 base64 图片）写进同一个 JSON，文件名带 `+images`，界面以红色警告 "Files too large may get corrupted."（`:1052-1058, 1107-1112`）。
  - 这种带图片的备份只能走「整机替换」式恢复（`TradeImport.tsx:307-308`）。
- 分享链接：
  - 服务端：`src/modules/trade/server/link.ts`，Prisma `LinkStorage`，存 `CHAT_V1` JSON；默认 30 天过期（`:12`）；提供 deletionKey；没有显式大小上限（只记录 `dataSize` 估算值，`:117`）。
  - 上传内容：`ChatLinkExport.tsx:49-55` 上传 `DataAtRestV1.formatChatToJsonV1(conversation)`，即原样的 `messages`（`chats.converters.ts:307-317`），不处理图片。
  - 查看页：`LinkChatViewer.tsx:56-60, 161-179` 提供「Import on big-AGI」/「Import as New」/「Import Over」，调用 `importConversation(conversation, preventClash)`（`store-chats.ts:91-108`）写入查看者本地浏览器。big-AGI 开源版没有账号体系，所以「复刻」就是写进本地 store。
  - 图片：消息里的 dblob 引用在其他设备上不存在，**据代码推断**会显示为缺失；未找到专门的 issue。
- 历史：v1.16.10 曾支持导入 ChatGPT 分享链接（`src/modules/trade/ImportChats.tsx`，`importChatGptShare` 抓取 `chat.openai.com/share/` 页面），当前 main 的 trade router 只剩 storage* 四个过程，该功能已不存在。
- 已知问题：#733「error when import JSON exported by older version — Image asset not found」（2025-01）。维护者回复："v2-dev is not exporting images in the JSON … won't probably implement the export, as images can be very large blobs (easy a few megabytes each)"；之后改为忽略缺失图片、继续导入。

### ChatGPT 官方

- 数据导出（help.openai.com/articles/7260999）：设置 → 数据控制 → 导出，通过邮件 / 短信发下载链接，24 小时内有效，生成最长需要 7 天。ZIP 内含 `index.html` 查看器（旧版为 `chat.html`），对话为 JSON，其余数据可能是 CSV 等格式。Business / Enterprise 工作区不能自助导出。
- ZIP 结构（OpenAI 未公开文档，引自第三方逆向文档 convoviz `docs/dev/export-format.md`，2026-11）：
  - 对话：`conversations.json`，大导出会分片为 `conversations-000.json`…，由 `export_manifest.json` 描述分片。
  - 每个对话的字段：`mapping`（只有 parent 指针，2026 年起不再列 children）、`current_node`、`default_model_slug` 等。
  - 文件：附件和生成图作为独立文件放在 ZIP 根目录（`file_<hex>-<suffix>.dat`；旧版放在 `dalle-generations/`、`user-<id>/`）。消息用 `sediment://file_<hex>` 或 `file-service://file-<id>` 指针引用；`conversation_asset_file_names.json` 记录原文件名，`library_files.json` 记录文件库。
  - 超大导出会拆成多个 ZIP 分卷，后面的分卷放附件。
  - 2026 年年中出现生成图 / 文件库文件从导出中缺失的情况（社区报告）。
- 导入：没有找到官方的对话导入功能（**未验证为不存在**）。
- 分享链接（help.openai.com/articles/7925741）：
  - 个人账号：任何持有链接的人都能看；内容是创建 / 更新时的快照。
  - 工作区：仅同工作区成员可看，且可以包含分享之后新增的消息。
  - 分享可以包含 "supported images, or uploaded files"。
  - **"Continuing a shared conversation creates a separate, private conversation in the recipient's account."**；Business 文档（articles/8798634）补充："A new private conversation is created in that viewer's workspace. The new conversation is not shared by default."
  - 删除分享链接不会删除别人已经保存的副本。
  - 继续时图片 / 文件是否复制、是否计入接收者额度：**官方未说明，未验证**。
  - 账号导出里的 `shared_conversations.json` 只含分享元数据（分享 id、对话 id、标题、是否匿名）。

### Claude.ai

- 导出（support.claude.com/articles/9450526）：设置 → 隐私 → Export data，通过邮件链接下载，24 小时内有效，可能只能下载一次。原文："They don't include the original files you uploaded"；"Exported data can't be imported into another personal Claude account"。ZIP 内部文件结构**未核实**（帮助中心没有写）。
- 分享（articles/10593882、16762437、16762496）：
  - 分享内容是快照，包含分享时刻之前的全部消息和 artifacts。
  - 公开链接 "It's view only. Viewers can't continue the chat." 且 "Files you attached to the chat are not included."；MCP 工具的原始数据也隐藏。
  - 按邮箱邀请的分享 "Recipients can't continue the chat, copy it to their account, or download files from it."（组织内分享时可以看到附件）。
  - Team / Enterprise 不能建公开链接。

## 方案归类（仅描述现状）

| 携带方式 | 出现在 |
|---|---|
| 单个 JSON 里内联 base64 | big-AGI 设备备份（勾选「Include Binary Images」，有损坏警告）；NextChat 在 SW 不可用时的退化路径（≤256 KB 压缩图）；Chatbox 旧 V2 的 `data-url-base64` 资源（新 ZIP 中已改存二进制）。Markdown / HTML 一类只供阅读的导出也常用内联：Cherry Studio 的 `embed`（单图 10 MiB 上限）、Chatbox HTML |
| 只放引用，不带字节（导入后显示缺失或占位） | big-AGI 的 trade JSON 和分享链接；NextChat 的备份 JSON；Chatbox V1 JSON；Cherry Studio 的 ChatGPT / Claude 导入（连引用都丢弃，只取文本）；Claude.ai 导出和分享（排除原始文件） |
| ZIP：结构化数据 + 独立文件 + 索引 / manifest | Chatbox V3 / V2；Cherry Studio 整机备份（整个 `Data/` 目录 + `metadata.json`）；ChatGPT 官方导出（JSON + 根目录文件 + 文件名映射 JSON）；DeepSeek 导出（Chatbox 与 Cherry Studio 都按 ZIP 读取） |
| 导入时 id 处理 | 重新分配新 id：Cherry Studio、Chatbox 的 DeepSeek 导入、big-AGI 的「keep both / Import as New」、NextChat 的 forkSession。保留原 id 覆盖或合并：Chatbox V3、big-AGI 默认、NextChat 备份 |
| 导入后的归属 | Cherry Studio 每次导入新建一个专属助手；Chatbox DeepSeek 导入使用当前默认模型；ChatGPT 的「继续」落在接收者自己的账号 / 工作区，默认不共享 |

## Caveats / Not Found

- ChatGPT「继续分享对话」时附件 / 生成图是否被复制、是否计入接收者额度：官方文档没有说明，未验证。
- ChatGPT 导出的 ZIP 结构来自第三方逆向文档（convoviz），OpenAI 没有公开规范，格式会不经通知变化。
- Claude.ai 导出 ZIP 的内部文件结构：帮助中心没有说明，未核实。
- big-AGI 分享链接中的图片在其他设备上显示为缺失：根据代码推断（消息原样上传、dblob 引用只存在于本地 IndexedDB），没有找到对应 issue。
- Cherry Studio 当前 main 是 v2.x 重写版本；本文只描述 v2 源码，没有核对 v1.x 发布版的行为。
- GitHub issue 搜索受限于关键词，「未找到 issue」不代表不存在。
