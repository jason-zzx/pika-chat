# 诊断字段与记录边界

## 一次故障只在拥有上下文的位置记录

- 沿用 Pino，记录操作、关联字段和可靠的本地 `errorName`。本地 `AppError` 只用 `messageKey` 标识原因（来自 `Errors` 目录的 `AppErrorMessageKey`），例如 `crypto.decryptFailed`，不取笼统的 `code`、插值 `params`、`details` 或 `message`。此规则只改日志，不改 API 响应。
- `errorCode` 仅用于来源明确的 SQLite 或 Node 系统错误码。不从远端对象取同名字符串字段，也不从 SDK 文本猜测超时或超限。
- `skill-tools.ts:36,76` 分清正文和资源读取，不记录技能内容或路径。`generation-runner.ts:709` 按已有 `entry.controller.signal.aborted` 判断跳过生成失败日志，照常完成终态保存；独立的持久化故障仍按原规则处理。

## MCP：按故障来源记录

- **服务发现**：`mcp.service.ts:52–60` 复用已保存凭证时，`headers()` 在现有 `try` 之前。解密失败在 `discover()` 记一次 `messageKey`，保留原 `AppError`；远端发现失败仍在转换为 `mcp.connection` 前记录。
- **共享连接**：`generation-turn.ts:801` 传入 `row.id`。在 `mcp-execution.ts:79` 将同步的 `mcpConnection()`（`mcp.service.ts:165–169` 查库、解密）和 `connectMcp()` 放进同一个按服务缓存的异步操作。同步抛错也成为共享 Promise 的拒绝。创建处按 `generationId`、`serverId` 记一次建连失败，不拆配置读取与网络初始化子阶段，不归因于首个工具。
- **取消**：创建处处理拒绝时，若首次调用传给 `connectMcp()` 的 `signal?.aborted` 为真，跳过故障日志。等待方不补记，保留原有失败传播及取消行为。SDK 自身超时不等于主动停止。
- **单次调用**：`execute()` 对 `await pending` 传来的拒绝不再记日志，不能用 `!dispatch.sent` 跳过全部派发前异常。`mcpGranted()` 任一次查询抛错、工具定义注册等本地异常各记 error；派发后传输或协议故障按失败请求记录。正常撤权、主动取消和业务反馈不报错。无需额外去重集合。
- **工具名**：单次调用故障的 `toolName` 只取已授权候选的 `entry.tool.name`。`mcp-client.ts:72–78` 在发现时已校验非空、长度、控制字符和重名，不重复校验。不从模型别名、参数或远端报错提取，不记服务名、工具描述或连接配置。

## MCP：同一诊断供卡片、模型和日志使用

在 `src/lib/schemas/extension-tools.ts` 的 `mcpCallCardSchema` 中与 `durationMs` 平级增加：

```ts
reason?: "connection" | "request" | "tool-error";
httpStatus?: number;
rpcCode?: number;
```

- 卡片和模型仍以 `dispatch.sent` 区分派发前 `connection` 和派发后 `request`，不暴露内部操作细节。只取远端 HTTP 4xx/5xx 和 JSON-RPC 整数错误码，不把本地 `AppError.status` 当远端状态。超时和响应过大不另设分类；保留阶段和耗时，不改变 `isRejection` 判定。
- 复用 `mcp-execution.ts:57` 的 SDK 断流特征（`-32000` 加已知 SSE 提前结束前缀），不输出合成码；远端真正返回的 `-32000` 仍保留。未确认写入保留 `unknown` 和禁止重提提示，不以 HTTP 文案替代核对提示。
- `isError` 对应 `failed / tool-error`，卡片不含业务详情；沿用原有本轮模型反馈。成功、未执行和预算状态不附加失败原因。
- 执行器在顶层提供卡片字段，在 `model` 中提供本轮反馈。实时投影、历史校验和 `ExtensionToolCall` 共用 Schema；旧卡片缺字段时保持原显示，不推断原因。只改展开内容与中英文目录，私有预览仍不进入分享、导出或模型回放。

## 模型错误：日志与用户展示分开

- 沿用 `createStreamFailureTracker` 首次描述和 `describeProviderError` 解包 `RetryError.lastError` 的路径。向现有描述入口传入可用的关联信息，文本生成带 `generationId`，保留图片和翻译入口。去掉 `generation-turn.ts:849` 的重复记录。
- `src/lib/ai/turn-stream.ts:201` 必须显式接管 `streamText.onError`。省略后 SDK 默认 `console.error(error)`（`node_modules/ai/src/generate-text/stream-text.ts:960`），会绕过 Pino。不要把可恢复的工具错误送入生成失败处理。
- 日志只取结构化字段，`omitResponseBody` 仅控制用户可见错误和历史内容。沿用现有普通对话与私有上下文的展示差异，不把错误描述对象整体交给日志。

## 兼容与回退

无需迁移或配置。旧版卡片 Schema 忽略新增字段；回退卡片展示不需要回填数据，也不应恢复完整响应体日志。
