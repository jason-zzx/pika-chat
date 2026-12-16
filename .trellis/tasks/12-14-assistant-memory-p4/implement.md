# P4 执行计划

评估材料、复跑说明和报告保留在本任务 `research/` 下。复用现有服务和测试环境，不新增生产入口、数据库迁移、依赖或默认联网测试。预计一份题集与小型复跑脚本（合计约 200–300 行，不含虚构资料）和一份含决策的报告。主要成本是真实模型调用与逐题核对证据。

两层均已完成：[评估报告、离线复跑命令与决策](research/report.md) · [真实问答逐题记录](research/turns.md)。`hosted` 下 `gpt-6-luna`、`gpt-6.1-terra` 首轮共 48 次，Luna 另有 7 个组合各复测两次。

## 1. 固定样例并复核隔离（AC1、AC3）

- [x] 记录基线提交、Node、pnpm 和时区。按 [设计](design.md) 建立 H01–H12、K01–K12；先检查每组 10 正 2 负，原文可定位，干扰与禁用来源有不同标记。复用 [P2 材料](research/baseline.md) 时保留可重建的内容，不能只引用临时目录。
- [x] 复用 `vitest.config.mts` 的 integration 隔离设置和 `generation-harness.ts` 的数据准备方式。验证正例可由原文查询或合法续读找回；无答案题检查完整可见语料。固定题集后再运行主查询；若发现标注错误，记录修改并重跑受影响的对照。
- [x] 从仓库根执行下列命令，按账号、助手、临时对话授权、隐藏版本、删除或重加来源逐项记录测试与结果。越权时停止，保留最小复现，不在本任务改产品。

```sh
pnpm exec vitest run src/server/services/history-search.service.integration.test.ts src/server/services/knowledge.service.integration.test.ts src/lib/schemas/search.test.ts src/server/ai/memory-stream.integration.test.ts
pnpm exec vitest run src/server/ai/generation-execution.integration.test.ts -t 'generation execution: assistant memory'
```

## 2. 跑固定查询（AC1、AC4）

- [x] 本地脚本使用真实 SQLite 索引和检索服务，默认不调用模型。输出每题前五条依据、缺失项、耗时和诊断对照；核对类别半命中、近期干扰和长文档拆查三类结果。把复跑命令与输入放在一起，从空库再跑一次，比对证据和计数而非耗时。
- [x] 分来源列命中、找全、多依据子集及耗时。主查询与诊断查询分表，不把后者当首查结果。

## 3. 跑真实问答（AC2、AC4）

- [x] 单独确认可用模型与调用授权，不读取或复制开发库的私有会话。在隔离环境使用真实模型，沿用 `generation-turn.ts` 的工具链。先核对两组首题的模型输入、返回证据和计时；条件一致时计入首轮，不重复付费。无法使用真实模型时保留离线报告并明确 AC2 未完成。
- [x] 每题恢复种子数据，核对无前题答案、已保存记忆或其他来源混入。按原问句完成 24 × 2 次首轮；依 [评分规则](design.md) 标明首个失败环节，每个失败组合另测两次。48–144 次是作答数，不是供应商请求数。
- [x] 逐题比对实际收到的片段、结论和出处，核算无依据误答、额外调用、用量、首字及完成延迟。缺失或异常保留题号和原因，不拿最佳一次覆盖首轮。

## 4. 复核与建议（AC1–AC4）

- [x] 从逐题记录复算所有分母及失败复测次数。报告注明样例局限、隔离结果、可复现失败、成本与建议。若有缺口，指出最小改进方向及同题复验方法，不实施增强。
- [x] 退出隔离进程、清理临时材料，确认仓库只保留可复用的虚构材料和脱敏记录。执行 `pnpm lint`、`pnpm typecheck`、`pnpm test`、`git diff --check`，核对 `git status --short`。没有产品状态需回滚；任何真实模型请求均不得进入常规测试。交还父任务作跨期验收，不自动提交或归档。
