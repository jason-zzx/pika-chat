# 方案：只暂停本次工具执行

- **等待归属**：沿用 `running`，不改数据库。待审批项挂在进程共享的 `LiveGeneration`（`generation-registry.ts`），避免 Next.js 路由各自加载模块导致查找失败。以服务端生成的 `approvalId` 为键，仅存原参数、截止时间、决定回调。用户归属取自 generation，工具和授权留在执行闭包中。10 分钟到期、决定或取消后清理条目及计时器。
- **本人接口**：参照 `generations/[id]/browser/route.ts` 核对本人及活跃任务。`GET /api/chat/generations/[id]/approvals/[approvalId]` 读取完整参数（JSON，`private, no-store`），同路径 `POST { decision: "approve" | "reject" }`，不接收参数。非本人返回 404；只在有效期内原子消费一次决定。客户端按纯文本展示，离开或结束后释放详情。
- **卡片**：MCP 执行器改用异步生成器，依次 `yield` 等待确认（含审批 ID）、批准后执行中、最终结果。SDK 自带调用关联，沿用 `memory-stream.ts` 现有跨步 ID 处理，不另建映射。`projectExtension` 仅放行前两种白名单中间状态，过滤 SDK 对最后一次 yield 产生的重复预输出。`mcpCallCardSchema` 同时接受等待确认与执行中，防止 `uiPartsFromJson` 加载检查点时静默丢弃卡片。前端等待时自动展开；重连仍识别中间态，不把 `output-available` 一律当完成。完整审批参数不进流或检查点，派发后仍只保留原有 2 KiB 私有预览。
- **连接**：首次验权 → 需审批时等待 → 批准后计时、复查授权与取消 → 取本轮按服务共享的惰性连接 → 派发前再验权。仅轮次结束时统一关闭，保持有状态 MCP 会话连续。复用连接的令牌可能在等待中过期；`tools/call` 返回 401 按明确拒绝处理，不重试，用户重发时新一轮按现有规则续期。消息总耗时含等待，TPS 仍按模型输出时长计算。
- **收尾**：拒绝、超时分别返回结构化未执行原因。SDK 中止可能丢弃缓冲中的「执行中」事件。仅本进程主动停止时，在中止前对仍显示「等待确认」且审批 ID 仍在 `live.approvals` 中的调用补发普通 `not-executed` 工具结果，先 `applyChunk` 再 `publishChunk`，保持已连接页面与落库内容一致；已进入执行中但中断（含连接阶段）保守提示核实。重启恢复不按旧检查点推断未执行。不增派发跟踪表。
- **订阅与提醒**：`generation-response.ts` 对实时 POST / resume GET 在编码后空闲约 20 秒发送 SSE 注释，断开或结束清理，不进消息。侧栏只读活跃生成摘要，审批状态变化时刷新摘要。`ChatPoolBridge` 在后台或失焦时复用 `pikaNative.notify`，按审批 ID 去重，覆盖普通发送和编辑流。
