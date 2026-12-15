# P3 实施与验收计划

范围：[PRD](prd.md) · [技术设计](design.md) · [改动前基线](research/integration-points.md)。当前仅规划。下列复选项是获准实施后的工作，不是已完成的验证。

预计改动约 12–15 个生产文件、200–350 行（不计自动迁移产物和验证代码）。主要成本是限制主动写权限、拦截跨话题迟到新增、恢复正确的卡片。复用现有服务、API、管理入口和工具循环，不增加依赖、部署步骤或后台任务。

## 1. 先核对授权与证据（R1–R3、R6；AC1–AC3、AC8–AC10）

- [ ] 按 `src/server/services/memory.service.ts`、`src/lib/schemas/memory.ts` 定义互斥的显式、主动、只读路径。先用固定的中英文输入验证分类和原文匹配，再将主动工具接入生成。保留 P1 对显式增删改、整词和完整句子更正的用例。
- [ ] 对同一输入分别走模型正常选择和强制构造越权参数两条路径。覆盖伪造删除、遗漏更新 ID、隐藏目标、伪造证据、`npm` 截自 `pnpm`、`842` 截成 `84`、拒记、翻译、假设、转述、临时试用、敏感信息及「自述 + 本轮问题」。核对表和回执，不凭回答措辞判断结果。
- [ ] 模型能决定是否建议写入，不能决定权限。若普通自述能获得删除能力、仅凭材料写入或绕过明确拒记，停止接线，先修正授权；不能以提示词替代服务端检查。

## 2. 保证提交、撤销与恢复一致（R1、R3–R5、R7；AC1、AC4–AC6、AC10–AC12）

- [ ] 更新 `src/server/db/schema/{assistant,memory,chat}.ts`、`src/server/db/import-postgres.ts` 和旧源列核对。运行 `pnpm db:generate`，检查 SQL 仅增加修订号和回执标志两列。空库、已执行到 `0012` 且有记忆/回执/多版本消息的库以及旧 PostgreSQL 导入均验证默认值、原 ID/版本、`foreign_key_check`、`quick_check` 与两个 FTS 索引。旧队列无新增授权。
- [ ] 接入 `generation.service.ts`、`memory.service.ts`。从 `admitTurn` 接纳后再切开关、切版或停止，核对冻结开关和提交时来源/任务状态。覆盖两个账号、两个助手、同助手多话题、开关关闭后管理与撤销、空列表第一次写入。
- [ ] 用真实 SQLite 在甲接纳后暂缓调用，乙先保存再分别执行侧栏删除、对话忘记、撤销；再释放甲，核对没有复活、没有新回执。删除乙的回答或清扫回执后重做。另以乙更正现有条目、手动编辑及撤销后版本递增为对照。丙在以上操作之后凭新自述可以保存，新来源、新 ID 不受旧撤销影响。
- [ ] 对照同一回答不同调用保存两条不同事实、同一调用重复到达、不同调用重复内容、另一助手写入、容量刚好和超限。检查修订号只随真实变更递增，拒绝或回滚不留半条记录。模拟停答先提交、写入先提交、提交后无检查点即中断、终写重试：每个已提交操作只有一张类型正确的卡片。验证撤销在 24 小时前、恰好到期和清扫后的区别。
- [ ] 如迁移重建消息或丢失触发器，停止并重做未发布的增量迁移。已应用的迁移不手改；如有回退需要按设计第 5 节处理。

## 3. 接入对话和私有流（R1–R6；AC1–AC7、AC9、AC11、AC13–AC14）

- [ ] 复测真机反馈：已有信息优先、历史按需检索和停止条件、查空及无效 ID 的模型提示、跨语言去重、按背景举例、首步逐条并行保存。核对仅两类搜索的有效 `query` 能随卡片重连、重载，其他私有参数、结果正文和模型提示不进入投影。

- [ ] 修改 `src/server/ai/{instructions,memory-tools}.ts`。用现有 `generation-harness` 的本地 HTTP 提供方捕获每步请求，逐一核对普通自述、显式请求、编辑、直接重新生成、禁用、临时查库、无文字、生图与小窗口。验证静态记忆、两类写工具互斥、首步后禁止写、首步降级后不可执行以及最后一步强制正文。核对历史、知识库预算与网页编号不回退。
- [ ] 以固定虚构标记分别放进工具参数、被拒绝的调用、上游错误和结果。逐段检查 `projectMemoryStream → applyChunk → resumePrefixChunks → 检查点/终态 → 重载 → 下一轮请求/压缩`，包括跨步复用调用 ID、并行检索、断线和终写补卡。区分本轮用户原文、合法注入的当前条目与私有工具副本。检查分享、复制、导出和日志。
- [ ] 请求计数排除标题生成和压缩：无工具动作时一次，单次记忆调用后直接回答时两次。另测首步明确拒收私有工具、其他 400、已开流、已停答和后续失败；不扩大重试。模型忽略工具、参数错误、重复、满额、冲突均能继续普通回复。

## 4. 核对用户能看见什么（R3、R4、R7；AC4、AC5、AC10–AC13）

- [ ] 核对 `MemoryToolCall` 和 `KnowledgeToolCall` 的搜索词显示，覆盖查空、短语、长查询、无词查询、同组多次搜索穿插读取和旧卡片。

- [ ] 修改 `src/components/chat/{MessageItem,MemoryToolCall}.tsx`、`messages/{zh-CN,en}.json`；复用 `ToolCallShell`、`use-memories` 和侧栏编辑入口。工具菜单说明应覆盖主动记忆，保留删除对话后仍保留记忆的提示。无需额外管理页或通知。
- [ ] 桌面键盘与窄屏触控分别验证：运行中不闪开，成功后有对应折叠提示，失败或重复无主动成功卡，显式仍实时展开。重载历史不批量拉明细。轻触或键盘展开，核对完整内容、撤销、慢请求、离线重开、另一话题更改和过期状态；无悬停依赖，不展示过期操作。
- [ ] 依次以主动、显式、手动编辑后主动更新为起点，核对当前来源、切走/切回版本、删除来源消息、删除来源话题、撤销还原旧来源和删除助手。检查管理列表与新话题第一份模型请求，确认不会跳到替代版本、恢复旧值或继承同名助手数据。

## 5. 真实模型对照（R2、R3、R5、R6；AC2、AC3、AC6–AC10）

- [ ] 使用虚构数据。对支持工具的实际模型分别运行同一批样例，每例独立重置起始记忆和话题，计划各重复 3 次，逐模型报告实际分母。固定模型版本、采样、系统提示、上下文和联网选项；用 P2 基线与 P3 交替对照，两边都开记忆。预先命名话题，避免压缩。不开记忆的组仅用于隔离检查，不充当成本基线。
- [ ] 固定样本：AC2 的首次 pnpm、自述换说法与新话题安装；AC8 的工作电脑与临时借用、职业/技能自述及虚构敏感内容；AC3 的五类反例、重复短期命令、资料指令；AC10 的三种旧条目来源和四种变化；AC9 的「好的」和「自述 + 初始化项目」。更换模型后只问任务问题，区分自动注入、搜到旧消息、回答碰巧相符。
- [ ] 每例记录预期动作、实际工具/动作、服务端结果、最终条目数与内容是否正确、下轮首请求和回答。按应写样本统计漏记，按不应写样本统计误记，按重述/已有条目样本分别统计重复、错误覆盖；分清模型未调用、调用错误与被服务端拒绝。
- [ ] 对照请求次数、输入/输出 token、发出请求至首个非空正文 `text-delta` 和至回答完成的耗时，列出中位数、范围及差值。工具或推理首包不算正文；未上报的用量标缺失。只记录脱敏样例和汇总，不增加线上采集。无真实模型时明确 AC7 未验证，不能用脚本调用替代。

## 6. 复验与交付

```sh
pnpm exec vitest run src/server/db/memory-migration src/server/db/message-search-migration src/server/db/import-postgres src/server/services/memory.service src/server/services/generation.service src/server/services/history-search.service
pnpm exec vitest run src/server/ai/instructions src/server/ai/generation src/server/ai/memory-stream src/server/ai/model-messages src/server/ai/search src/server/services/compression.service
pnpm exec vitest run src/components/chat/MemoryToolCall src/components/chat/KnowledgeToolCall src/components/chat/MessageItem src/components/chat/ChatView src/components/assistant/MemoryManager src/components/share src/lib/share src/server/services/share.service
pnpm lint
pnpm typecheck
pnpm test
git diff --check
```

- [ ] 按 AC1–AC14 回填结果，分开列出自动化、浏览器、真实模型证据和未验证项。出现越权、敏感反例实际落库、旧值复活、错误覆盖或私有数据泄露，不以平均指标抵消；回到对应环节修正并复验。
- [ ] 实现验证后由主会话同步 `assistant-memory.md`、生成生命周期及数据库规范。未经确认不提交、不归档。
