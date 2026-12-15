# P2 实施计划与验收门槛

仅限 [P2 需求](prd.md)，按[技术设计](design.md)执行。[调研](research/integration-points.md)的基线和 SQLite 实测不替代功能验收。

预计改动约 35–45 个生产文件、1,500–2,400 行，不含测试及生成的迁移快照。主要成本是复用解析器同时保留位置、文件引用生命周期、临时授权和私有结果隔离。按下列顺序推进，先验证风险再接界面；不改 P3/P4，不引入向量服务，也不搭建通用工具框架。

## 1. 原件提取和位置（R1、R3、R4；AC5、AC7–AC9）

- [ ] 先读调研末尾列出的附件规范章节。在 `src/server/files/extract/` 的截断前接入有位置的正文，保留普通缓存行为、PDF 串行预算、ZIP 预检及控制字符清理。验证相同原件在普通上传和知识库中的输出差别。
- [ ] 用 100,006、500,000、500,001 字符的 UTF-8 原文核对首尾唯一标记和超限结果。检查恰好跨窗口的条款、重叠区重复命中及代理对。长度按实际正文计算，不把窗口重叠重复计入。超限或解压保护触发后整份不可用。
- [ ] PDF 样本含空白第 2 页和带标记第 3 页；另测纯扫描、损坏、解码超限。PPTX 的放映次序与内部编号不同，备注也打乱；XLSX 多表同列；DOCX、EPUB、Markdown 有无标题各核对原文，缺失 EPUB 章节必须标明部分覆盖。文本、代码、配置和 CSV 用不同标记；图片、音视频不得因模型可读而入库。

## 2. 表、索引、入库与回收（R1、R3–R5；AC2–AC5、AC7–AC10）

- [ ] 在 `src/server/db/schema/` 增加助手开关、入库记录、正文段及索引，更新 `client.ts` 和 `import-postgres.ts`。使用 `DATABASE_PATH=:memory: pnpm db:generate` 及 `DATABASE_PATH=:memory: pnpm exec drizzle-kit generate --custom --name=knowledge_search`，后者加入 FTS 和触发器，各语句用 `--> statement-breakpoint` 分隔。审查 SQL 不改既有消息表和 FTS。空库、P1 升级副本及旧 PostgreSQL 导入路径分别核对默认值、原索引、`quick_check` 与 `foreign_key_check`。
- [ ] 增加知识库服务、传输 schema、管理和原件 API。分别通过中转、预签名完成、普通消息入库；带和省略 `messageId` 验证临时、隐藏版本、其他助手、其他账号、未完成及取消文件不能越权。验证重复请求、同名异文件和解析期间删除来源；同文件不重复建档计费。失败和中断后查文档表、分段表、MATCH 与用量，不仅看接口状态。
- [ ] 更新 `file.service.ts` 共用引用条件及 `assistant.service.ts` 删除前收集。按「先删话题」「先移出库」「只剩分享」「只剩知识库」「最后一处移除」「删除助手或账号」各走一遍，验证文件页使用中、手动删除冲突、清扫、直传保留期及最终对象回收。使用项目隔离存储，禁止访问真实桶。
- [ ] 用真实 SQLite 复测[原型样本](research/integration-points.md)：同一机器每组至少 5 次，分别记录原件读取、解析、同步事务、检索、删除耗时及峰值内存。比较连续、短页与高离散文本，在另一话题流式作答时加入 50 万字符文档，观测最大流间隔和停答响应。若出现内存耗尽、请求超时或明显阻塞，先回到上限与分段设计，不静默截断或自行引入后台服务。

## 3. 检索、开关和生成接纳（R2–R4；AC1–AC3、AC5、AC7、AC9–AC11）

- [ ] `src/server/services/` 实现限域搜索及本轮命中展开。用 `EXPLAIN QUERY PLAN` 核对走 MATCH；构造其他助手占满前列、前十条只有 `C` 第十一条才有 `C++`、`API_UPLOAD_LIMIT` 对比连字符、单字中文、全文无命中。确认先限域、复核和去重后取五，移出后即使原附件还在也不能展开，重新加入同一文件不复活旧锚点。
- [ ] 在 `src/lib/schemas/assistant.ts`、`assistant.service.ts` 接入单字段保存，在 `src/lib/schemas/chat.ts`、`generation-turn.ts`、`generation.service.ts` 和 `ChatGenerationInput` 接入临时授权、两种请求哈希及本轮判定。逐项核对下表各场景中模型实际收到的工具和指引，发送、编辑、再生成均覆盖。重复请求同参数找原回执，不同授权冲突；缺省授权与旧摘要兼容。接纳后切开关、断线重连、恢复旧任务均不得扩大权限。

| 条件（普通文本模型、预算足够） | 新接纳轮次的期望 |
| --- | --- |
| 普通开启、有资料；记忆关、联网关 | 只有知识库工具，无记忆快照或网页工具 |
| 普通关闭，请求伪造临时授权 | 不查库，其他已选能力不变 |
| 空库或只有拒绝加入的资料 | 无知识库工具、指引、文件名或额外预算占用 |
| 临时默认关闭，助手设置分别为开和关 | 不查库，无历史和个人记忆能力 |
| 临时显式开启，首发及后续开启轮次 | 可以查库，仍无历史和个人记忆能力，不改助手设置 |
| 临时关回、另开临时话题 | 不能查库，原普通设置不变 |
| 生图、标题、翻译、摘要 | 不接入知识库 |

## 4. 工具链、来源和隐私（R2、R3、R6；AC1–AC3、AC6、AC7、AC11）

- [ ] 在 `memory-tools.ts` 的 `planChatTools` 中合并两项只读工具、共享额度，在 `instructions.ts` 统一组装指引。用 `src/test-utils/generation-harness.ts` 捕获本地 HTTP 请求，覆盖仅知识库、记忆与资料同时开启、并行调用、网页工具和内置联网、窗口不足、上下文条数 0、末步强制文本及停止。确认前一轮取到的命中标识不能在下一轮直接读取，文档要求「记住我用 npm」不能改变条目。
- [ ] 验证首步明确不支持工具的 400/422 只去掉私有工具及指引重发一次；无关错误、取消、已建流及后续步骤不触发该路径。复核 P1 保存、撤销、历史检索、纯文本和网页引用编号。
- [ ] 扩展 `memory-stream.ts` 和 `chatStoredPartSchema` 的安全投影及来源 API。用不同唯一标记标识查询、未被回答引用的原文、错误、可分享正文。比对实时流、每次重连前缀、检查点、终态、重载、`model-messages.ts` 回放、压缩估算、日志和分享快照。覆盖工具调用 ID 跨步复用、临时回答、回答切版、删除和资料移除。复制、Markdown、HTML、归档及公开分享均不能多出私有原文、定位入口或 `share_file_refs`；选中正文及直接附件保持原行为。

## 5. 用户操作与交付复核（R1–R6；AC1–AC11）

- [ ] `AssistantTree` 的管理弹窗、`MessageItem` 的文档操作和 `ToolCallShell` 来源卡片通过 `src/lib/api`、`src/hooks` 中立层读写。只在展开时加载原文；在另一端移除后重新展开、点击旧入口都不能打开旧资料。核对慢加载、空态、失败提示、混合 PDF 警示、移除后空间提示、同名文件以及双语文案。文件页「使用中」覆盖三类引用。
- [ ] `ChatView`、`Composer`、`SearchModePicker` 实现独立开关。用同一账号两个独立浏览器会话验证助手 A 和 B，覆盖保存失败、同助手切换模型、网络搜索无配置、首条消息前后开关、`data-topic` 前离开、同路由新建、切助手及刷新。核对客户端发送体和服务端模型请求，不只看菜单。
- [ ] 桌面键盘与窄屏触控各完成「上传/从附件加入 → 换话题、模型 → 核对原文、打开文件 → 删原话题 → 移出 → 旧来源失效」。检查操作不依赖悬停，弹窗尺寸稳定，卡片展开不干扰滚动。临时对话重复查阅、退出及附件不能入库的反例。
- [ ] 用支持工具的真实模型和虚构资料，分开记录用户问题、是否主动调用、关键词、前五条命中与位置、最终答案和无依据时的表述。包括「青柠项目退款期限是多少」、未写明的条款、同义转述、扫描页和文内指令。模型不可用如实标成未验证；不把脚本化调用当成真实模型效果。保留可供 P4 复用的非私有样例。

### 真机反馈后的查阅体验优化（R3、R4；AC2、AC3、AC5、AC8、AC9）

- [ ] 同一回答中连续的知识库搜索和阅读合成一张卡。按实际资料和命中位置去重计数，不按调用次数计数。青柠的三次搜索只显示一张；雾桥的两次命中加两次空结果保留两处命中，不另报空。全部查空才显示未匹配；真正的失败、预算不足和中断不能被掩盖。保留正文、推理及其他工具的原有顺序。
- [ ] 展开后，同一入库文档的相同原文范围只展示一次，保留各处高亮与可靠位置。松岚站样本的四处命中应合并为一段，列出第 1、3 页，不标第 2 页；单搜「夜间取件码」只标第 3 页。核对重复读、同名异文档、展开时新增命中、重开与来源移除。沿用按需重验，不改原始工具记录、检索接口或分享边界。

### 多关键词与查空引导（R3、R4、R7；AC12、AC13）

本轮约 7 个生产文件、150–250 行，复杂度在紧凑命中和摘要。只改查询端、站内高亮和模型指引，不重建索引或调整工具记录。

- [x] `src/lib/schemas/search.ts` 统一解析空白与整串双引号，`search.service.ts`、`history-search.service.ts` 分别核对标题和正文，`SearchDialog.tsx` 按词高亮。验证原样与非连续命中并存、倒序、全角空格、长摘要、`C++`、`申请 -> 完成`、`plan b` 和 `"plan b"`、空引号、日期检索及可见性。保留精确短语跨批过滤 20 条的回归。
- [x] `knowledge-search.service.ts` 验证邻近词的范围与位置，覆盖同页多次出现、跨页反例、无标题正文、重叠窗口和末尾。见[原手测包与 10 万条消息复测](research/integration-points.md#多关键词实施复测ac12ac13)。
- [x] `instructions.ts` 和 `memory-tools.ts` 去掉不鼓励搜名称、要求并行和提前停止的约束。仅查空时引导简化或拆开搜索；用本地请求核对工具结果、私有投影与共享预算。
- [x] 用户复测青柠、雾桥、松岚站三道原题，反馈均能正确找到答案（3/3）。这是最终答题结果；实际查询词、调用次数及是否采纳查空提示未观测，不从答对倒推调用过程。检索结果和位置另见上述原件复测。

### 可重跑的验证命令

以下是现有回归入口，实施时纳入对应新增用例。按 `vitest.config.mts` 确认 node、DOM 和 integration 实际收集；最后跑全量。

```sh
pnpm exec vitest run src/server/files src/server/db src/server/services/assistant.service src/server/services/topic.service src/server/services/search.service src/server/services/history-search.service
pnpm exec vitest run src/server/ai/generation src/server/ai/memory-stream src/server/ai/search src/server/ai/model-messages src/server/ai/instructions src/server/services/generation.service src/server/services/memory.service src/server/services/compression.service
pnpm exec vitest run src/components/assistant src/components/chat src/components/settings/files src/components/share src/lib/share src/server/services/share.service src/app/api/files src/app/api/shares
pnpm lint
pnpm typecheck
pnpm test
git diff --check
```

- [ ] 按 AC1–AC13 记录证据、环境和仍未验证的行为。检查迁移后启动、原聊天和 P1 回归；在副本演练保留知识库引用的回退，确保仅存于知识库的文件经历清扫仍在。按实际交付同步规范；未经用户授权不提交、不归档。

### 2026-12-15 正式检查（2.2）

基线 `e03ffb2`，含未跟踪文件。最终 `pnpm lint`、`pnpm typecheck`、`pnpm test`（229 文件、2,211 例）、`git diff --check` 和新增文件空白检查通过。修复后针对性回归 8 文件、71 例。以下为证据范围，不代表全部真机验收已完成。

- **AC1、AC6、AC10、AC11**：`generation-execution`、`memory-stream`、`share.service` 集成测试核对本地模型请求、私有结果隔离、共享预算及临时授权；`ChatView`、`Composer`、`use-assistants` 核对开关、切助手及首发离开。未独立核对双设备浏览器、真实模型调用轨迹或无依据时的回答。
- **AC2–AC5、AC7–AC9**：`knowledge.service`、`extract/knowledge`、`KnowledgeManager`、`MessageItem`、`KnowledgeToolCall` 覆盖两种入库方式、50 万字符边界、文件引用、隔离、提取位置、卡片合并和旧来源失效。DOM 结果不替代真机触控全流程。
- **AC12、AC13**：原题结果见上。修正英文词首误判（含索引块从单词中间开始）、摘要截断代理对、无标题 EPUB 章节／无法可靠编号的幻灯片／过长的 Markdown 标题跨位置拼接。已入库且缺少这些边界的开发样本不会自动重建。站内与历史正文、标题子串规则和高亮分别验证。
- **迁移与清扫**：`memory-migration.test.ts` 核对旧库升级、消息索引和默认值。另用临时磁盘库关闭查阅后重开并清扫，过期无引用对照被删除，仅有知识库引用的原件仍可读，`quick_check=ok`、外键检查无错误。未回退运行旧版应用。

**并发实测**：Node 24.21.0，隔离 SQLite WAL 和临时本地文件；原件已上传。独立线程的本地 HTTP 模型每 20 ms 发送一段，实际运行 `admitTurn`、生成执行器和订阅流。第 4 段后开始 `addKnowledge`，分别观测继续输出、独立线程在入库开始约 10 ms 后发停答信号两种情况。各组预热一次后测 5 次，含预热共 48 轮均落库为 `stopped`。单位 ms，中位数 / 最大值；停答从信号发出计至终态保存，不含浏览器和外网。同步入库期间有短暂停顿，非生产时延保证。

| 50 万字符样本 | 入库 | 每轮最长输出间隔 | 停答至保存 |
| --- | ---: | ---: | ---: |
| 不入库对照 | — | 21.1 / 21.9 | 4.0 / 4.7 |
| 连续中英文 | 32.3 / 46.7 | 33.7 / 47.5 | 23.1 / 33.0 |
| 短章节 Markdown | 76.9 / 90.2 | 77.8 / 91.4 | 60.9 / 81.5 |
| 高离散汉字 | 93.1 / 96.3 | 94.1 / 97.4 | 84.8 / 87.8 |

### 提交前复验

资料列表压缩为两行，部分覆盖时保留原因。精简 PPTX 回退、共享高亮、工具状态、开关、文件回收、空查询和来源错误处理后，定向 21 个文件、343 例通过。另核对 792 种 PPTX 路径、8 种文件引用组合和 789 种高亮渲染情况。

复核发现：存储删除失败时，超过直传保留期的 64 B 文件仍在存储中，却从列表消失、用量归零且无法重试。`knowledge.service.integration.test.ts` 先复现，再验证 `removeFileOrHold` 在删除期间阻止入库，失败后恢复原上传状态，文件仍可见并计入 64 B，重试成功后原件消失、用量归零。定向 6 个文件、82 例通过。

最终 `pnpm test --maxWorkers=6` 全量 229 个文件、2,212 例通过，`pnpm lint`、`pnpm typecheck`、`git diff --check` 和任务上下文校验通过。未将自动化验证计作真机或跨设备验收。
