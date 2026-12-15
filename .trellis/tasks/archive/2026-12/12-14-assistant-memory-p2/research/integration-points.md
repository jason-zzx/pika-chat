# P2 接入点与资料覆盖核对

基线 `e03ffb2`。以下是现有行为与规划约束，不代表知识库已实现。路径相对仓库根目录。

## 附件能读到多少

- `src/lib/files/media-types.ts`、`src/server/files/extract/{index,office}.ts`：当前可提取纯文本类文件（含 Markdown、代码、CSV 等）、带文字层的 PDF、DOCX、XLSX、PPTX 和 EPUB。图片、音视频没有提取文本；原生模型能看某个附件，不代表本地能检索它。DOCX 生成 Markdown，XLSX 生成按工作表分组的 CSV。
- `src/lib/files/constants.ts:42`、`src/server/files/extract/truncate.ts:6-14`：`MAX_EXTRACTED_CHARS = 100_000` 是聊天附件的文本上限，按 JS 字符串长度截取，与上传字节限制和每次返回给模型的片段大小是三个不同概念。`src/server/files/file.service.ts:229-272,347,504` 在普通上传和直传完成时缓存正文、状态和截断标记，原文件独立保存。
- `src/server/files/extract/pdf.ts:39-85` 跳过无文本页，超过上限会提前停止，非空页拼接后没有保留页码映射。仅对缓存分段无法找回尾页或可靠推算 PDF 页码。若要扩大覆盖，只在入库时从原件补提取，不放宽普通聊天上限或现有 PDF / ZIP 解压保护。P2 已选择提供可靠的文档位置，不能用缓存的段落序号冒充原版页码。
- `src/server/files/extract/{epub,pptx}.ts`、`result.ts:19-31`：有些章节或幻灯片解析失败，只要有其他正文就可能仍为 `ok`；`truncated: false` 仅说明未因长度被截断，不能证明原文件每一部分都已读到。

**实测**：`pnpm exec vitest run src/server/files/extract/{pdf,text,office,pptx,epub}.test.ts`，5 个文件、37 例通过。另用 `node_modules/.bin/tsx --conditions=react-server` 在内存调用 `extractDocument`，未写入文件存储或数据库：

| 输入 | 实际结果 | 对 P2 的影响 |
| --- | --- | --- |
| `"条款-001".padEnd(100000, "甲") + "条款-999"`，UTF-8 TXT | `ok`，`truncated: true`，100,000 字符，含首条、不含末条 | 把同一份材料分别直接上传、从旧附件加入，验证第 100,001 位之后的独有条款，不能用短文件代替。 |
| `test/fixtures/epub.ts` 的 `buildEpub`，首章正常、第二章 `omitFile: true` | `ok`，`truncated: false`，只返回首章 | 产品说明应区分「已提取文字可查」和「整本书完整无缺」。 |

**区分两种超限**：`src/server/files/extract/{pdf,zip}.ts` 对 PDF 解码、Office 和 EPUB 解压分别设有 100 MiB 保护，触发后是解析失败，不提供部分结果。`pnpm exec vitest run src/server/files/extract/{pdf-bomb,zip}.test.ts` 两个文件共 9 例通过。知识库正文超长同样整份拒绝，但提示为「文件过长，请拆分」，不混同解析失败。`pdf.ts:31-41` 的队列保护进程共享的解码预算，另开提取入口不能绕开队列。`extract/index.ts` 的控制字符清理和 Office / EPUB 解压预检也必须覆盖入库。

## 来源定位的精度

- `src/components/chat/MessageItem.tsx:205-228`、`src/app/api/_lib/file-response.ts:36-85`：现有文档卡片打开原件，PDF 允许浏览器内联显示，Office 等按下载处理；没有统一的原版文档阅读器。展示命中段落不必依赖设备是否能预览原件。
- `src/server/files/extract/pdf.ts:45-62`：入库时可保留提取阶段的 PDF 文件页序号，不能按非空页序号计数。旧附件的文本缓存即使未截断，也没有可靠页码；若要求页码，入库时需重新从原件提取。验收可用第 2 页无文字、第 3 页有独有条款的 PDF，来源应显示第 3 页而不是第 2 页。文件页序号不等于页面印刷页码。
- `src/server/files/extract/pptx.ts:19-44,98-132` 用 `slideN.xml` 的编号排序和生成标题。这是文件内部编号，移动幻灯片后不一定等于演示顺序。`test/fixtures/pptx.ts:57-79` 的简易样本按顺序生成文件，不能验证重排。要用 `ppt/presentation.xml` 的 `sldIdLst` 与关系文件指向不同编号的幻灯片，备注同样按关系匹配。不能直接把缓存里的 `## Slide N` 当作可靠位置。`src/server/files/extract/office.ts:114-129` 已按工作表名组织 XLSX 内容。
- `src/server/ai/attachments.ts:125-135,193-194`：普通聊天可以按模型能力直接发送原始 PDF，不代表扫描页有可供知识库复用的文字。`src/server/files/extract/pdf.ts:50-58` 只读取文字层；混合 PDF 的无文字页不能因其余页面解析成功而被标为已检索。

## 文件与对话的边界

| 现有接入点 | 对 P2 的约束 |
| --- | --- |
| `src/lib/api/files.ts`、`src/server/files/quota.ts:27-47`、`src/server/files/file.service.ts:539-570` | 复用已有上传、所有者与完成态检查。用已有附件时引用同一文件，不复制对象或重复计费。文件只属于账号，不能仅按文件所有者判定某助手有权检索。 |
| `src/server/files/file.service.ts:195-222,658-666,760-893`、`src/server/services/assistant.service.ts:299-325` | 现有消息与分享共同决定「使用中」、手动删除、孤儿清扫及级联回收。知识库需参与同一判断；删助手还要覆盖从未发到对话的资料。最后一处引用移除后沿用既有回收与直传保留期，不承诺空间立即释放。 |
| `src/server/services/generation.service.ts:435-486`、`src/server/ai/memory-tools.ts:56-145` | 一期用 `memorySnapshot` 是否存在决定是否提供私有工具，临时对话和生图不取记忆。知识库必须独立授权，不能为查资料顺带打开历史或写记忆。与其他工具共用轮次和上下文预算。 |
| `src/lib/schemas/search.ts:69-108`、`src/server/db/migrations/0009_message_search_fts.sql`、`src/server/services/history-search.service.ts:89-151` | 历史索引只收录消息正文。可参考本地 SQLite FTS5、中文分词及候选复核，不能把附件正文写入历史索引。先按用户和助手限域再取结果；展开与定位时重新确认资料仍在库中。 |
| `src/server/ai/{instructions,memory-stream,model-messages}.ts`、`src/server/services/compression.service.ts`、`src/lib/share/content.ts` | 模型当轮看到的原文与用户可持久化的来源标识分离。查资料不是发送附件；不能借此创建可分享文件引用。检查只开知识库、拒绝工具、重连、后续回放与导出。 |
| `src/components/assistant/AssistantTree.tsx:647`、`src/components/chat/{SearchModePicker,ChatView,MessageItem}.tsx` | 现有「记忆」管理、工具菜单和消息附件卡片可分别承接管理、开关和显式加入。临时对话强制关闭记忆，P2 另给当前临时话题一次可撤回的知识库授权。 |

## 方案 B 的实际接线约束

- `src/components/chat/ChatView.tsx:419-420,1288-1323,1864-1901`：`sendingTemporary` 仅首发成立，`isTemporary` 覆盖整个临时会话；编辑/再生成另走 `regenerateTopicMessage`，不经过首发的 `body`。保留授权跨过 `data-topic`，但切换助手、退出草稿和同路由新建都要清除（`:280-287,649-673,1997-2003`）。不能存入按浏览器保存的搜索偏好。
- `src/lib/schemas/chat.ts:151-185`、`src/server/ai/generation-turn.ts:127-161`：两种请求各有 schema、接纳前摘要与准备路径。`src/server/services/generation.service.ts:399-486` 先认回执，再建话题、按所有者查询不可变的 `topics.temporary`，可在这里决定当轮授权，不能根据客户端传来的建话题标记决定。旧请求未传授权时保持原哈希形状。
- `src/server/services/memory.service.ts:247-268` 的 `memoryActivity` 排除临时话题。知识库需从被选中回答的实时或落库引用独立解析，不能放宽该条件。`src/server/ai/memory-tools.ts:10-45,76-142` 当前由历史检索独占余额；新增工具若各自复制初始余额，混合轮会透支。`memory-stream.ts` 的首步兼容和流投影都只识别 P1 工具。`model-messages.ts` 与 `compression.service.ts` 也只跳过 P1 私有 part。
- `src/server/db/schema/file.ts` 的 `files` 行不记录助手或临时属性。`message_file_refs` 关联具体消息，需连到 `chat_messages → topics → assistants` 才能判断能否从该条消息加入；没有 `messageId` 不能成为绕过路径。`src/server/files/file.service.ts:275-370,449-535` 的中转和直传完成都已做一次普通缓存，复用上传后再入库需计入二次解析成本。
- `src/app/api/_lib/file-response.ts:45-96` 的原文件响应默认私有缓存 1 小时，直连签名的跳转也有缓存。仅持久化普通 `/api/files/...` 链接既无法判断是否移出知识库，也无法区分移出后重新加入的同一文件。来源必须绑定本次入库身份，展开和打开原件时重新核对。
- `src/server/db/import-postgres.ts:28-56` 枚举 Drizzle 表，P2 专有表和助手新列需排除。`src/server/services/user-delete.service.ts:16-37` 在删除用户前先删除文件；文件外键不能阻断该路径。旧版应用的孤儿清扫不认识知识库引用，已有入库数据时不能仅回退二进制、保留新表就算安全。

## SQLite 索引与正文上限实测

本机 Node 24.21.0、better-sqlite3 13.2.0、SQLite 3.54.1、Ryzen AI 9 H 365。用 `node_modules/.bin/tsx --conditions=react-server` 调用项目 `openSqlite`、`splitCjk`、`ftsPhrase`，未改应用、开发库或对象存储。以下是**原型成本**，不含文档解析、存储读取、网络、模型调用或并发，不是上线时延保证。

- 每组预热后取 5 个独立库的中位数。单事务写正文段，段长 1,600、步长 1,480；用 `INTEGER PRIMARY KEY` 对应独立的 `fts5(body, content='', contentless_delete=1, tokenize='unicode61 remove_diacritics 0')`。插入触发器以 `splitCjk` 分词，删除触发器按行号删除。尾部放唯一中文数字标记；每次核对末段命中，删除文档后核对段和 FTS 均已级联清除。
- 内存样本：重复的中英混合条款，以及 3,000 个汉字中用固定种子 17 取样的高离散文本。临时磁盘 WAL 样本：递增条款编号、合同编号、`API_UPLOAD_LIMIT` 与中文条文混排；放入另一账号和同账号其他助手各 100 个含同一标记的干扰段，按用户和助手过滤、`ORDER BY rank, 段号 LIMIT 5`，每次只返回目标尾段。`EXPLAIN QUERY PLAN` 显示 FTS 虚表 MATCH、段主键和文档索引查找，排序使用临时 B 树。临时库已清理。

| 正文长度 | 内存混合 / 高离散汉字写入 ms | WAL 连续文本段数 / 写入 ms | WAL 每 100 字分开存段数 / 写入 ms |
| --- | ---: | ---: | ---: |
| 250,000 | 30.44 / 95.16 | 169 / 32.49 | 2,500 / 67.66 |
| 500,000 | 52.48 / 201.53 | 338 / 46.51 | 5,000 / 89.04 |
| 1,000,000 | 91.62 / 271.03 | 676 / 63.07 | 10,000 / 186.83 |

50 万字符 WAL 连续样本的库页约 1.86 MiB，尾标记 / 常见词查询中位数 0.49 / 0.82 ms，删除 2.04 ms。高离散汉字内存库约 3.73 MiB；100 万字符该组最慢一次同步写入 337.94 ms。**建议先以 50 万为单文档上限**，是普通缓存的 5 倍；避免每个小段落独占一行。实际提取峰值、其他聊天被同步写入阻塞的时长及多文档常用词查询仍须在实施时验证。

**检索反例**：同一内存 FTS 库中放 10 条 `C` 和一条「青柠项目合同第八条：退款期限是 13 个工作日。开发示例使用 C++，API_UPLOAD_LIMIT 为 24。」。整句「青柠项目退款期限是多少」为 0，短词「退款期限」命中；`C++` 的 11 个候选中仅第 11 个是真命中；`API-UPLOAD-LIMIT` 有候选但原文只有下划线。工具应使用短关键词、先复核原文再限量，不能把 FTS 前五个候选直接当作前五处依据。

## 真机反馈：空格多词查询（查询原型，未改产品）

用户反馈弱模型对松岚站、雾桥、青柠从答对 2/3 变成 0/3，卡片为「可查文字中未找到匹配」。私有工具记录不保存查询词，不能倒推模型实际输入。以下是独立复现，不是该模型的调用轨迹。

- 在 `openSqlite(":memory:")` 应用现有迁移，插入「雾桥项目的复验码是 WQ-8561」「复验码见雾桥项目记录」「雾桥项目复验码：WQ-8561」及仅含单词的对照消息。`searchForActor` 和 `searchHistory` 查 `雾桥项目 复验码` 均为空；再加入原样带空格的消息，两者仍只返回这一条。`search.service.ts`、`history-search.service.ts` 和 `knowledge-search.service.ts` 既整串构造 FTS 短语又整串复核；标题用整串 `instr`，`SearchDialog.tsx` 也只标整串。
- 对每个空白分隔的词独立调用 `ftsPhrase`，以 `AND` 组合，再逐词核对原文，前后三条、四条均命中，反序及全角空格也可查。`雾桥项目 C++` 的候选含只有 `C` 的消息，复核后正确排除。`plan b` 会新匹配 `plan-b`，须明确与旧连续短语规则的取舍。此处只验证匹配，不是性能或权限验收。
- 用手测包原件、实际 `extractKnowledge` 和 `knowledge_search` 验证。按词取交集并在可用时限定同一位置，`松岚站 夜间取件码` 在第 3 页，`青柠项目 退款核验码` 在退款规则，`雾桥项目 复验码` 和 `雾桥项目 终验码` 各命中一段。只按索引块求交集会误收分处第 1、3 页的 `日间服务 夜间取件码`。雾桥两条款相隔近 40 万字符，合搜三个词无共同片段，应该分开查。

## 多关键词实施复测（AC12、AC13）

- 原手测包：用实际 `extractKnowledge`、迁移后的隔离 SQLite、`searchKnowledge` 和 `readKnowledge` 核对原文、偏移和位置。`松岚站 夜间取件码` 正序和全角空格逆序都只命中第 3 页 `SL-4836`；`日间服务 夜间取件码` 虽在同一索引块但跨页，零命中。雾桥 500,000 字符、338 块，`雾桥项目 复验码` 与 `终验码 雾桥项目` 分别在偏移 100000 和 499983 找到 `WQ-8561`、`WQ-5N83`；三词合搜不拼接远处条款。青柠返回「退款规则」的 13 个工作日、`QN-7K42`，助手 B 的同名文件为 `QN-9M63`。
- 独立符号回归：逐词无差别构造 MATCH 会把 `申请 -> 完成` 中的 `->` 变成零词条的短语，导致整个交集为空。改为只对有词条的部分求交、原文核对所有词；命中带箭头的原文，不命中「申请完成」。同样复测了 `%`、`😀`、`≤` 与普通词并用，单搜符号不回退到扫描消息表。
- 10 万条合成消息、1,000 个话题、一个助手，用户正文 300 字符，助手正文 3,000 字符另带推理和工具结果。Node 24.21.0、SQLite 3.54.1、临时 WAL 库 455.9 MiB，实调 `searchForActor` 和 `searchHistory`，各预热一次后取 5 次中位数（毫秒，不含 HTTP、渲染、模型）。查询计划确认消息及知识库均走 FTS5 MATCH。非符号样本在独立符号修复前测量，非符号的 MATCH 表达式未变。

| 查询 | FTS 候选 | 站内 | 历史 |
| --- | ---: | ---: | ---: |
| 雾桥项目 不存在 | 0 | 0.88 | 5.51 |
| 雾桥项目 复验码 | 100 | 2.37 | 51.61 |
| 索引 database | 6,000 | 11.65 | 57.32 |
| database | 95,000 | 105.92 | 126.01 |
| planners database | 95,000 | 101.41 | 126.09 |

- 符号修复后：针对性 8 个文件 119 例、全量 229 个文件 2,206 例、`pnpm lint`、`pnpm typecheck`、`git diff --check` 通过。站内高亮与导航为 DOM 测试；本地脚本化模型请求验证仅查空时返回调整建议，不代表真实弱模型会采纳提示或答对。真实模型和真机操作仍需另测。

## 规范与验证入口

- `.trellis/spec/backend/chat-attachments.md` 超过单文件上下文注入限制，实施和检查均按需读第 149–435 行（上传、提取、引用）、553–674 行（PDF 共享解码预算）、711–845 行（直传和回收）。界面同时读 `.trellis/spec/frontend/chat-attachments.md` 和 `frontend/component-guidelines.md` 中的弹窗、可触控操作规范。
- 关联 `.trellis/spec/backend/{assistant-memory,chat-share,temporary-chat,search,database-guidelines,chat-generation-lifecycle,chat-history-compression,chat-search-tools}.md`。一期的真实模型反馈见[归档验收记录](../../archive/2026-12/12-14-assistant-memory-p1/implement.md)：需分开记录模型是否发起检索、检索返回了什么，以及回答是否正确使用依据。
