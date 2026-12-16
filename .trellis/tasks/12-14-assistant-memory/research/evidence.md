# 跨期验收前的证据索引

`038c242`、`ce628bf` 与规划时的 `be49ded` 具有同一 `src/` 树。以下是复用依据，不是本次验收结果。

| 来源 | 已验证及局限 |
| --- | --- |
| [P1 §6](../../archive/2026-12/12-14-assistant-memory-p1/implement.md) | 历史范围与版本、显式记忆、撤销、断线、分享导出、浏览器重新登录；未用两台实体设备。 |
| [P2 正式检查](../../archive/2026-12/12-14-assistant-memory-p2/implement.md) | 文件授权、提取、移除、临时查库及共享预算；未独立核对双浏览器。 |
| [P3 会话 66](../../../workspace/zzx/journal-1.md#session-66-助手级长期记忆三期日常对话中的主动记忆) | 主动写入和撤销有自动化与部分用户反馈，无全量真实模型准确率或成本对照。 |
| [P4](../../archive/2026-12/12-14-assistant-memory-p4/research/report.md) · [P5](../../archive/2026-12/12-15-assistant-memory-p5/research/report.md) | 单来源首轮 Luna 历史 5/10、知识 9/10，Terra 两项 10/10；两轮优化均未保留，不能推断混合来源表现。 |

当前测试入口：`generation-execution.integration.test.ts` 的 `assistant memory` 组覆盖换模型注入、并行预算、临时授权和服务端开关；`memory.service` 覆盖迟写与撤销，`history-search.service`、`knowledge.service`、`share.service` 覆盖范围和快照，`memory-stream` 覆盖降级。`use-assistants` 与两类工具卡测试验证本地缓存和展示，不能替代第二客户端。
