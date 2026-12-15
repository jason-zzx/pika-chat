# P3 接入点核对

基线：`8cff94c`（P1 + P2）。以下是已有行为和从代码推得的缺口，不是 P3 实测结果。方案见[设计](../design.md)。

## 写入路径

| 位置 | 现状及对 P3 的约束 |
| --- | --- |
| `src/server/services/generation.service.ts:338–493`、`src/server/db/schema/chat.ts:83–90` | `acceptTurn` 在同一个 SQLite 事务中先查请求回执，再从所属助手读取开关。普通非生图轮次才可能有 `memorySnapshot`；`[]` 和字段缺失不是同一权限。临时对话的知识库授权是另外一条路径。 |
| `src/server/ai/generation-turn.ts:698–804,878–888,951–972` | `planChatTools` 拿到本轮用户消息和路由后的上下文。上游错误是否隐藏私有内容取决于 `hasPrivateContext()`。现有 `ttftMs` 取模型首次输出，可能是推理或工具调用，不能用它代替用户看到正文的时间。 |
| `src/server/ai/memory-tools.ts:105–210`、`src/server/ai/instructions.ts:93–122` | 先放下能容纳的记忆，再依次为历史和知识库保留 3,200 / 2,200 字符，二者的结果共用余额。写工具目前只给显式请求；注册、首步执行、后续 `activeTools`、后续指令和首次拒收工具的降级必须一致。 |
| `src/lib/schemas/search.ts:147–162`、`src/server/services/memory.service.ts:96–199` | 实际写入重读指定用户版本的 `text`，不提取 `data-quote` 或附件。`explicitMemoryAction` 返回空既可能是日常自述，也可能是翻译、拒绝、引用，不能把空直接当主动授权。`matchesUserFact` 的新增分支仅判子串，单独一个 `npm` 也能在 `pnpm` 中命中；更新已有完整词和单处替换校验。 |
| `src/server/services/memory.service.ts:59–94,164–225` | 对话、管理、撤销都调用 `writeMemory`。已有条目按版本保护，新增生成新 ID，仅靠内容唯一性和同一回答/工具调用回执不能判断另一话题是否在其间撤销。 |

**可复现的时序（代码推演，待用真实服务验证）**：话题甲接纳时列表 `[]`，暂缓工具调用；乙保存同一偏好后从侧栏删除或撤销，列表回到 `[]`。此时甲的调用没有自己的回执，没有要核对的旧条目 ID，也不再撞唯一索引。比较前后列表仍会放行。只查乙的回执也不可靠：删除乙的回答会级联删除回执，24 小时后也会清扫。对照组：乙完成删除后才接纳的丙，凭新自述应该能够保存。不能用永久保存被删文本的办法区分甲、丙。

## 来源、投影和回放

- `src/server/db/schema/memory.ts:7–38`：当前来源及撤销前来源均为 `ON DELETE SET NULL`；变更回执跟随回答，记忆跟随助手。`src/server/services/history-search.service.ts:21–52` 的 `visibleMemorySources` 只返回当前选中的具体版本。`messages/zh-CN.json:346` 已说明删除对话后记忆仍保留。R7 无需迁移来源关系。
- `src/lib/schemas/memory.ts:4–20` 的 `memoryPartTypes` 同时驱动 `src/lib/schemas/chat.ts:285`、`src/server/ai/memory-stream.ts:45,74–121`、`src/server/ai/model-messages.ts:26–28` 和 `src/server/services/compression.service.ts:42`。`src/lib/share/content.ts` 是公开输出白名单。私有工具名遗漏会影响的不只是卡片。
- `src/server/services/generation.service.ts:778–863,895–949`、`src/server/services/memory.service.ts:227–273`：终写和重启均通过 `withCommittedChanges` 补卡，当前查找和重建都写死 `tool-changeMemory`，即使已有流式卡片也会重建。`memoryActivity` 只在回执版本匹配时返回条目内容，不返回撤销前值。
- `src/components/chat/MessageItem.tsx:318–379,588–601`、`MemoryToolCall.tsx:24–54`、`ToolCallShell.tsx:47–55`：`initiallyOpen={false}` 不会禁止运行中自动展开；最后一个内容块还决定等待指示。主动操作应只在成功后进入可见块列表，不能单改一个展开参数。`src/hooks/use-memories.ts` 已有按账号和助手隔离的明细查询及变更后失效。
- 新增助手列要同步 `src/server/db/import-postgres.ts:28–59` 及 `import-postgres.test.ts` 的旧源列清单；记忆表已整表排除。最新迁移为 `0012_knowledge_search.sql`。数据库细节见[数据库规范](../../../spec/backend/database-guidelines.md)。

## 规划时基线

Node 24.21.0，pnpm 11.9.0。在现有 Vitest 配置下运行；集成测试使用内存 SQLite 和本地 HTTP 模型，不使用真实模型。第一组 6 文件 83 项通过；第二组筛选命中 17 项全部通过，另 35 项未选中。

```sh
pnpm exec vitest run src/server/services/memory.service.integration.test.ts src/server/ai/memory-stream.integration.test.ts src/server/db/memory-migration.test.ts src/components/chat/MemoryToolCall.test.tsx src/components/assistant/MemoryManager.test.tsx src/server/ai/instructions.test.ts
pnpm exec vitest run src/server/ai/generation-execution.integration.test.ts -t 'generation execution: assistant memory'
```

这些结果只证明改动前的显式写入、来源、工具传输和已有交互基线。P3 的并发反例、模型误记率、首字延迟和触屏操作仍须按[实施计划](../implement.md)单独验证。
