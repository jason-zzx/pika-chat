# 对话分享第三期（可导入 ZIP 与复刻）

> 状态：需求已收敛（2026-12-02 brainstorm），待最终评审。从 `11-30-chat-share-p2` 拆出（2026-12-01）。技术设计见 `design.md`，执行顺序见 `implement.md`。

## Goal

让分享出去的对话能重新进入某个用户的账号继续使用：
- 导出一个可以重新导入的包，用于跨实例迁移和备份；
- 本实例的登录用户可以把分享链接复刻成自己的话题，接着聊。

两者走同一条写入链路：分享格式的消息先写进用户选定的助手下的一个新话题，同时把文件复制成该用户自己的文件，并计入其配额。

## Background

- **依赖第一期**：
  - 数据表 `shares` / `share_file_refs`；
  - 内容过滤函数 `buildShareMessages`（白名单）；
  - 只读渲染组件 `SharedConversation` 和公开页 `/s/[id]`。
  - 契约见 `.trellis/spec/backend/chat-share.md`。
- **依赖第二期**：
  - ZIP 导出（`<标题>.md` + `files/`，`src/components/share/export-zip.ts`）；
  - 可见范围规则 `canViewShare`；
  - 登录回跳 `safeShareReturnPath`。
- 父任务 `11-30-chat-share-epic` 的 Cross-Phase Decisions 沿用：
  - 可导入文件同样经过 `buildShareMessages`，不含推理、时间戳、用量；
  - 用户附件受附件开关控制。
- 第一、二期只在 `feat/chat-share` 分支上，没有合并到 `main`，线上不存在分享数据。所以本期调整快照形态不用考虑兼容旧数据。

### 代码事实（2026-12-02 调查）

- **没有任何话题导入功能**。新话题只能挂在调用者自己的助手下（`createTopicForChat` / `requireOwnedAssistant`，`src/server/services/topic.service.ts:35`）。
- **快照形态**（`src/lib/share/content.ts`）：
  - 每个版本组只剩当前选中的版本；
  - 助手消息的 metadata 只留 `modelId`；
  - `tool-fetchPage` 的正文被清空；
  - 附件开关关闭时，用户附件变成 `data-attachment-omitted`；
  - 文件 URL 被改写为 `/api/shares/<sid>/files/<fid>`（`share.service.ts` `createShare`）。
- **存储 schema 不认识占位**：`chatStoredPartSchema`（`src/lib/schemas/chat.ts`）不包含 `data-attachment-omitted`。读取时 `uiPartsFromJson` 逐个片段解析，不认识的片段会被静默丢弃。
- **消息 id 必须重新分配**：`chat_messages.id` 是全局主键。`data-quote.messageKey` 指向被引用消息的版本组 key，只在前端用于跳转和高亮（`MessageList.tsx:743`），模型回放时只取引用文字（`src/server/ai/model-messages.ts`）。
- **写入顺序**：消息按 `groupCreatedAt`、再按 `(createdAt, id)` 排序（`message.service.ts` `groupRows`）。
- **文件必须属于当前用户**，否则后续功能会出问题：
  - 历史附件回放给模型时按 id 直接读文件行（`getFilesByIds`，`src/server/ai/attachments.ts:285`），前提是这些 id 来自用户自己的历史；
  - 生成的图片可以“作为附件再次使用”，这一步要过 `resolveOwnedFileParts` 的归属检查。
- **文件相关的限制**：
  - 存储接口只有 `put` / `get` / `delete`（`src/server/files/storage.ts:31`）；
  - 配额检查用 `quotaExceededError`（`src/server/files/quota.ts`）；
  - 单文件上限默认 20 MB（`FILE_UPLOAD_MAX_MB`，`src/lib/files/constants.ts:7`）；生成的图片不受这个上限约束，只算配额（`skipSizeLimit`）；
  - 每条用户消息最多 5 个附件（`src/lib/files/constants.ts:10`）。
- **Demo 访客**：默认存储 20 MB、每天上传 5 次（`src/server/env.ts:71`）。访客入口 `DemoEntry` 登录后固定跳到首页，不读取 `next`（`src/components/auth/DemoEntry.tsx:31`）。
- **`data-attachment-omitted` 的现有支持**：`MessageItem` 已经会渲染这个占位（`src/components/chat/MessageItem.tsx:590`），`sharesToMarkdown` 也会输出它。
- **本地模式**：没有链接分享，所以也就没有复刻入口；导出和导入不受影响。

### Research（详见 `research/export-import-a.md`、`research/export-import-b.md`）

| 做法 | 项目 | 结果 |
|---|---|---|
| 只存引用，或不带文件 | LobeChat、Open WebUI、LibreChat、NextChat、big-AGI 默认、Chatbox V1 | 跨实例或换设备后图片丢失。相关 issue：Open WebUI #20119（维护者已确认，未修）、NextChat #5509、Chatbox #2673 / #3746 |
| 单个 JSON 内嵌 base64 | big-AGI 整机备份的可选项；Open WebUI 早期 | 体积膨胀。Open WebUI 单图约 9.8 MB，后改为存引用（discussion #13122） |
| ZIP = 结构化数据 + 独立文件 | Chatbox V3、ChatGPT 官方导出、Cherry Studio 整机备份 | 唯一真正解决“带图跨实例迁移”的做法 |

- **复刻分享链接**：
  - ChatGPT 会在接收者账号里建私有副本；
  - Open WebUI 和 LibreChat 不复制文件，只引用原文件。LibreChat 为了不让接收者把分享者的文件发给模型，复刻时会去掉 `file_id`；
  - Claude.ai 的分享只读，不能继续。
- **导入后的 id**：各家都会重新分配。

## Decisions（2026-12-02 用户确认）

- **D1 导出载体**：
  - 在第二期的 ZIP 里加一份 `conversation.json`，文件以原始字节放在 `files/` 下，导入时接受这个 ZIP；
  - 不单独提供 `.json` 导出项，也不做 base64 内嵌。
- **D2 目标助手**：由用户选择。
  - 复刻时弹窗选助手，默认选与分享助手同名的那个，没有同名就选第一个；
  - 导入入口在侧栏的助手视图里，导入到当前助手；
  - 继续对话时使用目标助手的系统提示词和默认模型。
- **D3 复刻权限**：
  - 能查看该分享的已登录用户都可以复刻，包括 Demo 访客和分享者本人，配额照常计算；
  - 未登录的人也能看到复刻按钮，点击后去登录，登录完回到分享页。
- **D4 附件占位**：保留。
  - 话题里显示“附件未分享”；
  - 继续对话时，模型会收到一句说明，告诉它这里原本有一个附件；
  - 再次分享或导出时，占位照样保留。
- **D5 导入范围**：只导入 Pika Chat 自己导出的单个对话 ZIP。
  - 不含 `conversation.json` 的旧 ZIP 会提示“不是可导入的文件”；
  - 第三方格式（如 ChatGPT 导出）和整账号备份不在本期范围内。
- **D6 文件失败**：只要有一个文件放不进来，整体拒绝，什么都不写入。
  - 提示具体原因：配额不足时写出已用量和上限，文件问题时写出文件名。

## Requirements

### R1 可导入的 ZIP 导出（D1）
- 多选栏的「导出 → ZIP」产出的包里，除原有的 `<标题>.md` 和 `files/` 外，还有一份 `conversation.json`（格式标识 + 版本号 1 + 标题 + 消息）。消息内容与 Markdown 完全一致，都来自 `buildShareMessages`。
- 菜单文案改为“ZIP（Markdown + 附件，可导入）”。

### R2 导入（D2、D5、D6）
- 侧栏助手视图里新增「导入对话」，和「新话题」并列。选择 ZIP 后导入到当前助手，成功后打开新话题，标题沿用导出时的标题。
- 浏览器端解包，服务端只接收 `conversation.json` 和其中引用到的文件。服务端在边界做格式校验，格式不对、文件缺失或多出都统一按“不是可导入的文件”处理。
- 文件规则：
  - 用户附件要通过类型白名单和单文件上限；
  - 助手生成的图片只接受图片类型，不受单文件上限约束；
  - 所有文件合计受配额限制。
  - 任何一项不满足都整体拒绝（D6）。
- 导入的文件成为当前用户自己的新文件，文档类附件照常提取文字。
- 本地模式、Demo 模式都可以使用导入。

### R3 复刻（D2、D3、D6）
- 分享页上的复刻按钮：
  - 已登录：点击后弹窗选择助手（默认同名助手，没有则选第一个），确认后创建新话题并跳过去，标题沿用分享标题；
  - 未登录：按钮去登录页，登录后回到分享页。Demo 的访客入口同样会回到分享页。
- 复刻会把分享里的文件复制成复刻者自己的新文件，计入其配额。之后撤销分享、删除原话题或分享过期，都不影响已复刻的话题。
- 分享者本人复刻自己的分享时，文件同样会复制一份。
- Demo 访客：受存储配额限制；复刻和导入都不消耗每日上传次数，和生成图片的处理方式一致。

### R4 写入规则（复刻与导入共用）
- 每条消息分配新 id，作为单版本消息写入，保持原有顺序。
- 引用（`data-quote`）重新指向新话题里对应的消息，跳转和高亮照常可用，即使被引用的回答当初重新生成过（快照里的消息 id 改为使用版本组 key）。
- 助手消息保留模型名称，状态为已完成。
- 附件占位按 D4 存储、显示和回放。抓取网页工具的正文本来就为空，回放时就是空正文，属于接受的行为。
- 新话题出现在侧栏顶部，可以继续对话、重新生成、编辑、再次分享或导出。

## Acceptance Criteria

- [ ] **AC1（R1）** 导出的 ZIP 里有 `conversation.json`，它引用的每个文件都在 `files/` 下；`.md` 和 `files/` 与第二期一致；菜单文案已更新。
- [ ] **AC2（R2、R4）** 导出一个话题（含生成图片、用户附件、引用过重新生成的回答、带来源的搜索），导入到另一个助手后：
  - 内容与分享页显示一致，图片能显示；
  - 点击引用能跳到被引用的消息；
  - 可以继续对话；后续轮次能把导入的用户附件发给模型；
  - 生成的图片可以作为附件再次使用。
  - 跨实例（导入到另一个部署）同样成功。
- [ ] **AC3（R2、D5）**
  - 导入第二期的旧 ZIP（没有 `conversation.json`）、内容被改坏的 ZIP、或引用文件缺失的 ZIP，都提示“不是可导入的文件”，不产生任何数据；
  - 导入成功后，侧栏当前助手下出现新话题并自动打开。
- [ ] **AC4（R2、D6）** 以下情况都整体失败，不产生话题、文件记录或存储对象：
  - 总大小超出配额：提示已用量和上限；
  - 有用户附件超过单文件上限，或类型不支持：提示写出文件名。
  - 另外，超过单文件上限但仍在配额内的生成图片可以正常导入。
- [ ] **AC5（R3、D3）**
  - 已登录用户在公开分享和仅本实例分享上都能复刻；弹窗默认选中同名助手，没有同名则选第一个；复刻后跳到新话题并能继续对话；
  - 分享者本人也能复刻。
- [ ] **AC6（R3、D3）**
  - 未登录时点击复刻会去登录（包括需要两步验证的账号），登录后回到分享页；
  - Demo 站的访客入口登录后也回到分享页。
- [ ] **AC7（R3）** 复刻完成后撤销该分享并删除原话题，复刻出的话题里的图片和附件仍然可以打开；文件计入复刻者的配额（在文件管理页可见）。
- [ ] **AC8（R3、D6）** Demo 访客复刻超过 20 MB 的分享时提示配额不足，不产生任何数据；复刻和导入都不消耗每日上传次数。
- [ ] **AC9（D4）** 分享时关闭附件开关，复刻或导入后：
  - 话题里显示“附件未分享”；
  - 只有附件、没有文字的用户消息仍然保留；
  - 继续对话时模型知道这里原本有附件；
  - 再次分享或导出时，占位仍然存在。
- [ ] **AC10（epic）** 第一、二期功能不回退：复制、`.md`、`.html`、长图导出、公开链接、可见范围、文件占住语义都保持原样。
- [ ] **AC11** 以下检查全部通过：
  - `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build`；
  - 中英文文案齐全；
  - `.trellis/spec/backend/chat-share.md` 已同步更新（内容规则表、复刻和导入契约、`conversation.json` v1）。

## Out of Scope

- 导入第三方格式（ChatGPT、Claude 等）、整账号备份或批量导入（D5）。
- 单独的 `.json` 导出、base64 内嵌（D1）。
- 在分享页给访客提供 ZIP 下载。
- 在复刻出的话题上标注来源（“复刻自……”），以及统计复刻次数。
- 复制分享者的系统提示词（快照里本来就没有）。
- 浏览次数、密码访问、OG 链接预览、PDF 导出、按翻译语言分享（父任务已确认不做）。
