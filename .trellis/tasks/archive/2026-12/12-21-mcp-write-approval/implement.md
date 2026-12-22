# 实施与验证

1. 接入 `LiveGeneration` 等待项、本人 GET/POST 与 MCP 生成器。用现有 harness 验证首个写调用获批前无连接、同服务先读后写及连续写共享 session、轮末才关闭；等待中撤权再授权、401 不重试、跨用户访问、多端竞争、10 分钟超时与迟到批准。
2. 接入中间态投影、重连和停止收尾。用真实 SDK 覆盖并行同名、跨步重复 ID、最终回执仅一次；核对超过 2 KiB 的参数尾部只在本人详情可见。验证等待时停止、批准后立即停止、派发后断连、旧检查点重启的提示。短间隔测试 POST / resume GET 心跳，验证注释不生成消息、断开不取消审批，不增加部署开关。
3. 接入中英文卡片、摘要与原生通知。实现和核验通知时按需读取 `.trellis/spec/guides/native-shell.md` 的 `window.pikaNative` 与 `Focus is part of the notify contract` 段。验证等待自动展开、同话题禁发、切换或刷新恢复、最后一项结束清除提醒、通知去重和跳转。确认工具耗时与 TPS 不计审批等待，消息总耗时包含等待。
4. 同步 `mcp-client.md`（逐次审批、审批详情与派发后预览边界）、`chat-generation-lifecycle.md` 和原生通知约定。运行 `pnpm lint`、`pnpm typecheck`、`pnpm test`。
