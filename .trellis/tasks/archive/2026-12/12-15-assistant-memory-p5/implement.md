# P5 · 验证记录

- [x] 完成两模型提示词对照、查空线索离线回放及 Luna 小样本复测。[两轮结果](research/report.md)均已独立复核。
- [x] 撤回两版候选及对应测试。`src/` 与 `ce628bf` 一致；24 题检索证据及排序不变，2,340 项测试、lint 和类型检查通过。

离线复跑（不调用模型）：

```sh
pnpm exec vitest run --config .trellis/tasks/archive/2026-12/12-14-assistant-memory-p4/research/vitest.offline.mts
```
