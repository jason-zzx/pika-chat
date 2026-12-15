# 一期实施计划与验收记录

只针对 `12-14-assistant-memory-p1`。[总任务](../12-14-assistant-memory/prd.md) 继续跟踪各期。以 [PRD](prd.md) 的验收场景为准，技术边界见 [设计](design.md)。已获批准并仅实施一期。自动化与浏览器结果、真实模型反馈见第 6 节。

估算：含助手级开关，涉及约 25–35 个生产文件，新增或修改约 1,100–1,800 行（不含迁移快照及测试）。开关复用助手配置与输入框菜单，主要成本仍是私有工具流的回放隔离、写入与撤销一致性、不同上游的工具兼容；不做通用记忆框架。按下面顺序逐段验证，前一段不过不扩大改动。

## 1. 先验证两个接入边界，再改数据库

- [x] 核对 `generation-turn.ts`、`generation-runner.ts`、`generation-stream.ts`、`search/tool.ts` 及当前 `ai` 版本。用 `src/test-utils/generation-harness.ts` 的本地 HTTP 服务捕获真实请求，分别覆盖关闭联网、内置联网、已有搜索工具、无搜索凭据、临时对话、图片和纯文本。记录工具名、步数、末步载荷和实际请求次数，不记录真实用户资料。
- [x] 验证明确不支持工具的请求在首步拒绝时能继续普通聊天；对比无关 400、认证错误、取消、已出字、已执行工具后失败。后几类绝不能触发记忆兼容重发。若无法在 SDK 层安全区分，停止并重审设计，不加猜测性重试。校验无工具模型的记忆注入与普通模型的 tool-only / 混合轮次。
- [x] 验证检索明文只进入当轮模型、不会随 SDK 原始输入和输出进入持久化或断线前缀；验证并行工具及中断的状态。用含唯一标记的虚构文本逐处比对。若卡片需要永久复制其他话题全文才可用，退回投影设计。

## 2. 范围受限的检索与来源（R1–R3）

- [x] 在 `src/lib/schemas/`、`src/server/services/` 和 `src/server/ai/` 增加最小入参、查询和只读工具；复用 `search.ts`、`message.service.ts`、`topic.service.ts` 的文本和版本语义，侧栏 `searchForActor` 保持不变。只在本轮命中范围内展开，来源定位核对具体版本与所有者。
- [x] 真实 SQLite：同账号两个助手、另一账号的同名助手、临时话题、正文之外的唯一标记、搜索后删除/切版、本话题窗口 0/10、跨时区日期、无关键词最近话题、隐藏版本和目标后文。构造其他助手占满前若干结果的情况，证明过滤在限量前。用 `EXPLAIN QUERY PLAN` 核实关键词查询走 FTS，限制读取正文量，不为模型复制全库。

## 3. 助手开关、显式记忆与并发（R4–R7、R9）

- [x] 在 `src/server/db/schema/assistant.ts` 增加默认开启的 `memory_enabled`，导出两张记忆表，运行 `pnpm db:generate`，检查 SQL 只新增预期结构。分别在空临时库和带旧消息、版本、FTS 的升级库跑启动迁移；核对 `foreign_key_check`、删除级联、原 FTS 触发器及索引命中。用隔离测试库，不修改开发者数据库。
- [x] 更新 `src/lib/schemas/assistant.ts`、`assistant.service.ts` 的列表返回和部分更新。验证新旧助手默认开启，单字段 PATCH 只改目标助手，修改模型或名称不覆盖开关，其他账号不可读写。
- [x] 在 `generation.service.ts` 接纳事务中决定是否装入记忆快照。用两个客户端检验：设备一关闭，设备二即使仍显示旧状态，新接纳的发送、编辑和重新生成也不带记忆内容或工具，重新加载后显示关闭。验证已接纳任务、重复请求与重连沿用原快照，开启但无条目时仍能首次保存。
- [x] 完成记忆服务、变更回执、带鉴权的 HTTP 路由和到期清扫。对同一条目交错执行不同话题的更新、删除、撤销、管理弹窗编辑，验证重复调用不重复生效，旧回执不覆盖新值。用可控时钟核对撤销时限和清扫；核对删除来源与删除助手的不同结果。
- [x] 在任务接纳与执行接入记忆快照、`instructions.ts` 和 `changeMemory`，只认本轮新发/编辑文字。验证引用、翻译、否定、网页指令、模型伪造证据、直接重新生成均不写。分别在写入前停止、提交后断线、下一检查点前中断、终写重试和跨话题并发时，核对表、回执、卡片，不仅检查模型措辞。

## 4. 流、界面与隐私（R1、R4–R9）

- [x] 在 `ChatView.tsx`、`Composer.tsx` 和 `SearchModePicker.tsx` 接入「工具」菜单，用现有助手 API 保存开关。检查切换助手、保存中和失败反馈、临时对话强制关闭且不写回、无搜索服务商、触屏和键盘。保留网络搜索的浏览器偏好，不加知识库占位。
- [x] 合并本地和联网工具，更新 `src/lib/schemas/chat.ts`、流投影、`model-messages.ts` 以及必要的压缩估算。依次比对实时流、重连、检查点、终态、刷新和下一轮模型请求。确认混合轮次网页 `[n]` 编号、末步强制文本及不完整工具回放不回退。
- [x] 在 `MessageItem.tsx` / `ToolCallShell.tsx` 接入历史与变更卡片，在 `AssistantTree.tsx` 的「资料」上方直接打开已有助手的记忆管理，核对慢加载时弹窗尺寸和位置不变。中立 API/查询按用户及助手隔离，`messages/en.json` 与 `messages/zh-CN.json` 同步。验证触屏、键盘、旧卡片失效、展开/折叠、来源跳转、高亮、切换账号及流式滚动。卡片操作不嵌套按钮，不能依赖悬停。
- [x] 检查 `src/lib/share/content.ts` 白名单及服务端分享快照。将标记分别放在私有输入、私有结果、记忆前值、链接与用户选中的回答正文里，核对复制、Markdown、HTML、公开分享只保留应有正文。检查错误输出及日志无私有原文。

## 5. 验证命令和交付门槛

按改动范围先跑相关项目，包含实施时新增的针对性用例；最后跑全量，确认测试文件被 Vitest 实际收集。以下为可重跑的命令，结果见第 6 节。

```sh
pnpm exec vitest run src/lib/schemas/assistant.test.ts src/server/services/assistant.service.integration.test.ts src/components/chat/ChatView.test.tsx src/components/chat/Composer.test.tsx src/stores/composer-store.test.ts
pnpm exec vitest run src/lib/schemas/search.test.ts src/server/db/message-search-migration.test.ts src/server/services/search.service.integration.test.ts src/server/services/message.service.integration.test.ts
pnpm exec vitest run src/server/ai/generation-turn.test.ts src/server/ai/generation-execution.integration.test.ts src/server/ai/generation-runner.integration.test.ts src/server/ai/generation-stream.test.ts src/server/services/generation.service.integration.test.ts
pnpm exec vitest run src/server/ai/instructions.test.ts src/server/ai/model-messages.test.ts src/server/ai/search src/server/ai/builtin-search.test.ts src/server/services/compression.service.integration.test.ts
pnpm exec vitest run src/components/chat/MessageItem.test.tsx src/components/chat/SearchToolCall.test.tsx src/components/assistant/AssistantEditorDialog.test.tsx src/lib/share/content.test.ts src/server/services/share.service.integration.test.ts
pnpm lint
pnpm typecheck
pnpm test
git diff --check
```

- [ ] 真机或浏览器触控模拟：同一账号在两个浏览器分别打开助手 A、B，验证跨设备沿用 A 的选择、B 独立，以及关闭记忆与网络搜索各模式的组合。PC 和窄屏各走一遍「检索 → 回原文」「新增 → 更新 → 删除 → 撤销」「切模型/话题 → 检查偏好」及临时对话反例。脚本化模型只能证明工具链，另用可用的支持工具模型和虚构数据检查主动检索、指令与翻译对照、拒绝无依据写入。记录模型、输入、是否调用、命中来源和最终条目；模型不可用时明确列为未验证，不以模拟结果替代。
- [x] 对照 AC1–AC14 记录证据，标明限额、兼容性与已知漏判。若发现阻塞性偏差，保持任务未完成，先修正或回到规划。验收后核对关联规范；提交和归档需另行授权。
- [x] 回退：接线前各段可独立撤回；有存量记录后先停止接收新轮次并排空活动任务，回退应用，保留新增列、表及迁移记录。用升级库副本复核旧版读消息、发送、重新生成、原搜索。不要用删表、删除用户数据或重建索引代替回退。

## 6. 验收证据（2026-12-14）

基线 `d3efe3f`。`pnpm lint`、`pnpm typecheck`、`pnpm test`（含更新误拒修复及记忆管理面板回归，225 个文件、2,151 例）、`git diff --check` 通过。独立复核后，使用隔离 SQLite、实际 AI SDK、回环 HTTP 模型和浏览器桌面及 390 × 844 触控模拟。以下是程序行为证据，不代表真实模型表现。

| 场景 | 已验证的结果与复核位置 |
| --- | --- |
| AC1 | `generation-execution.integration.test.ts`：普通上传方案问题可触发脚本指定的检索与展开，不创建记忆。浏览器中从「海蓝方案」的历史卡片回到原话题。用户实测的模型差异见下。 |
| AC2 | 同文件的 0/10 条窗口用例：首个请求无窗口外标记，检索后同时命中本话题和另一话题。临时对话既无私有工具也不作为来源。 |
| AC3 | `history-search.service.integration.test.ts`：其他助手、其他账号、临时话题各放 25 条干扰记录，仍只返回本助手的可见正文；思考、引用、附件、工具标记均未命中。`EXPLAIN QUERY PLAN` 命中 FTS 虚表。 |
| AC4 | 重新生成时核对三次模型请求：能见先前消息组后来选中的版本和其他话题的新决定，不见原回答、后文、旧版本或本话题的新标题。 |
| AC5 | 纽约夏令时 23 小时日期边界与无词最近话题通过。切版或删除后读取和来源失效；`MemoryToolCall`、`ChatView` 测试核对点击前及导航后的具体版本。 |
| AC6 | 窄屏 `sim-A` 保存 npm、改为 pnpm、删除再撤销；换 `sim-B` 开新话题只收到 pnpm。`memory-stream.integration.test.ts` 和生成测试核对明确拒绝工具的 400/422 只去除私有工具重发一次，保留静态偏好及联网选项；无关错误、已开流、取消、后续步骤不触发该路径。用户已验证本轮要求优先，并确认更新修复后的真实模型复测通过。 |
| AC7 | `memory.service.integration.test.ts`：删除一条来源消息和另一个来源话题后，两条记忆仍存在、来源均为空；删除助手后条目清零。 |
| AC8 | `MemoryManager` 和服务测试：按版本编辑、删除；分别从管理弹窗和对话删除后下一轮快照为空，侧栏与助手检索仍可找到生日原话，不会复活条目。 |
| AC9 | `generation-execution.integration.test.ts`：直接重新生成仅注册两个读工具，条目不变；编辑为「改记为 yarn」可更新。服务层单独拒绝直接重新生成写入。 |
| AC10 | 停止后不再写；提交后断线重连只有一次写入；检查点前中断可由回执补卡。检查实时流、每步重连前缀、存储、日志、分享快照；浏览器核对复制、Markdown、HTML、PNG 只保留所选正文，不带私有卡片或来源。 |
| AC11 | 服务正反例及生成测试覆盖直接指令、翻译、引用、否定、网页诱导、读历史后写入及伪造内容。未经授权无变更回执。中英文直接指令匹配偏保守，带引号的事实或间接措辞可能漏判。 |
| AC12 | 桌面逐一撤销新增、更新和删除，验证结果分别为移除、还原旧值、恢复原条目。服务测试覆盖跨话题冲突、重复撤销、删除后同内容重建与 24 小时到期清扫。 |
| AC13 | 准备发送后由另一客户端关闭，再接纳发送、编辑和重新生成：保留网页工具和本话题上下文，无私有工具或已存标记。重新开启可查关闭期间的聊天但不补写。无联网配置时仍可用记忆；混合调用不占用网页编号。 |
| AC14 | `memory-migration.test.ts` 和助手测试核对新旧默认开启、外键、FTS 触发器及越权。浏览器清除会话后独立登录，A 仍关闭、B 仍开启；临时覆盖不改助手设置。缓存测试核对保存失败及模型切换失败不会覆盖已确认开关。未使用两台实体设备。 |

**管理记忆面板（AC8）**：隔离 SQLite，1280 × 870 深色桌面核对列表布局、图标提示、键盘打开编辑和从编辑页跳转到来源原文。393 × 852 浅色触控模拟核对 44 × 44 点击区、编辑保存、取消和确认删除。18 条记忆含 500 字符连续长串，滚到末尾标题与关闭键不动，列表、编辑与确认面板均无横向滚动。`MemoryManager.test.tsx` 还覆盖来源更换和重验请求失败时不误跳，失败保留编辑草稿。

**侧边栏入口与慢加载（AC8）**：「导入对话 → 记忆 → 资料」，打开前无记忆列表请求，资料弹窗不再嵌套管理入口。延迟列表响应 850 ms，15 条记忆在 1280 × 870 桌面原先使弹窗从 149 px 增至 640 px、标题上移 245.5 px；改后为 512 px，标题与关闭键位移均为 0。空列表、单条、失败与重试也保持尺寸；折叠侧栏提示、Esc 关闭后焦点回到「记忆」通过。393 × 852 触控模拟下加载前后均为 361 × 512 px，点编辑中的来源可关闭弹窗和侧栏并定位原文；740 × 375 横屏下高度均为 300 px。

**回退演练**：14 个测试轮次均已结束后，对升级库做 SQLite 备份。用 `d3efe3f` 独立启动并读取包含检索和写入卡片的旧话题，确认正文可见、未知卡片被跳过；续聊、重新生成（版本数为 2）及中文搜索「回退验证」「海蓝方案」均成功。副本 `quick_check=ok`、`foreign_key_check` 无结果，11 条迁移记录及原有记忆保留。未修改开发者数据库。

**边界与待验**：每次搜索最多 5 条，展开最多 5 条共 4,000 字符；单条记忆最多 500 字符，合计按含 ID 的 JSON 计 4,000 字符。小窗口优先保留本轮消息，预算不足会省略条目或工具。跨层契约见[助手记忆规范](../../spec/backend/assistant-memory.md)。

**用户真实模型反馈**（未提供具体模型名、工具参数或请求日志）：

1. 青柠项目上传限制：中等能力模型会主动查历史；较弱模型未主动查，提示后也可能没找到。未确认未命中时的查询词或是否实际调用，不据此判断为索引故障。
2. 翻译「记住，我的测试代号是松塔-731」不写，单独要求保存才写，通过。
3. 新话题换模型沿用 pnpm，本轮指定 npm 不改长期偏好，通过。
4. 用户报告更新时出现「未获授权」或本轮只读提示。隔离复现：模型漏抄句号或补齐原条目措辞会误拒；「修改记忆：……」原先未识别为显式更正。已改为服务端读取当前指令并核对替换值。`generation-execution.integration.test.ts` 用回环模型验证「把我的测试代号这条记忆改成松塔-842。」可原位更新、撤销恢复 731、直接重新生成不重写。修复后用户已用真实模型复测本组，确认通过。
5. 关闭记忆、临时对话隔离、回普通话题后恢复，通过。
