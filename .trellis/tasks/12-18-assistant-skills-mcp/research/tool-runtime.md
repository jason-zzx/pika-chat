# 工具运行时核查（基线 3551b92）

核查方式：读取本仓库源码、锁文件与已安装 SDK 实现。以下是静态证据，不是已完成的端到端验证。

## SDK 已提供的能力

- `package.json:34` 锁定 `ai@7.0.181`。`node_modules/ai/docs/03-ai-sdk-core/19-tool-search.mdx:76-117`：用 `tools: { searchMcpTools: toolSearch(), ...deferred }`，每个延迟工具带 `deferLoading: true`。不是某一家模型厂商独有的搜索 API，不需要向量服务。
- `ai/src/generate-text/stream-text.ts:2694-2730` 先按 `activeTools` 过滤，再绑定工具搜索，最后生成模型和执行两套工具集合。若只把搜索入口放进 activeTools，搜索不到候选。`ai/src/tool-search/prepare-tool-search.ts:35-153`：搜索入口自身不可延迟；当步新命中不能当步执行，发现状态在一次生成内累计。默认最多 5 个/次，不是整轮上限。
- 同文件 `tokenize` 先拆驼峰，再按连续 Unicode 字母和数字切分。查询词去重，每个词名称命中 +2、描述命中 +1，按总分降序，同分保持目录顺序。只搜 `github` 可能永远返回同前缀的前五项；搜 `github issue` 时仅公共前缀不能区分动作。中文整句和英文名、`issue` 与 `issues` 也不保证匹配。区分模型是否搜索、查询内容和固定查询命中率；MCP 的 P0 打乱目录顺序对照默认排序和自定义排序。
- `ai/src/index.ts:61` 只公开 `toolSearch`，默认排序未导出。`ai/src/tool-search/tool-search.ts:10-41` 的 `search` 接收查询与候选名称、描述，只返回名称数组。`prepare-tool-search.ts:41,136-147` 的 `discovered` 在生成内部维护，回调之后才去重、过滤未知名称、截断并记录命中。规划固定使用自定义回调，在返回前按本地定义预扣，返回数量与 SDK 上限一致。
- `pnpm-lock.yaml:234` 已间接锁定 `@ai-sdk/mcp@2.0.104`，根包尚未直接声明。该包 `src/tool/mcp-client.ts:330-345,1144,1248,1381-1390`：`listTools()` 分页，`callTool()` 独立调用。`src/tool/create-mcp-tools.ts:20-53` 的 `createMCPTools(definitions)` 可离线转换目录，不提供执行器；不必每条消息连接全部 MCP。`mcp-client.ts:88,1226-1269` 的工具重试默认 0，不应与 `src/lib/ai/turn-stream.ts:151-153` 的模型请求重试混用。依赖升级需复核。

## 会话与重新生成

- `@ai-sdk/mcp/src/tool/mcp-http-transport.ts:97-100,143-150` 初始化时保存传入的请求头，后续请求沿用，并在适用时携带会话 ID。修改数据库凭证不会自动修改已有传输对象。规划区分已建立会话与新建客户端，不增加凭证指纹。
- `src/lib/schemas/chat.ts:205-216` 的重生成请求包含可选 `edit`。`src/components/chat/ChatView.tsx:1312-1339` 从当前菜单读取 `searchMode`，`src/server/ai/generation-turn.ts:128-139,468` 根据 `edit` 区分操作。计划让技能选择同样来自当前菜单，但只消费一次，不从历史继承。

## Schema 传递链

`@ai-sdk/mcp/src/tool/create-mcp-tools.ts:99-101` 包装 `inputSchema` 并补缺省 `properties`。`node_modules/@ai-sdk/` 下 `openai-compatible/src/chat/openai-compatible-prepare-tools.ts:63`、`anthropic/src/anthropic-prepare-tools.ts:121`、`google/src/google-prepare-tools.ts:325` 分别传入 `parameters`、`input_schema`、`parametersJsonSchema`。这不能证明远端支持或拒绝某个关键字。记录原始定义、实际请求体和拒绝阶段，按格式验证；不把某个中转的限制泛化到所有模型。

## 现有约束与影响

| 证据 | 对规划的影响 |
| --- | --- |
| `src/server/ai/generation-turn.ts:92-145,181,795-811`、`src/server/services/generation.service.ts:309-336,448-499` | 先查收据，显式技能选择要参与请求摘要；准入事务不做网络 I/O。浏览器直连仅访客可用。 |
| `src/server/ai/memory-tools.ts:125-200`、`src/server/ai/instructions.ts:74` | 已有预算、记忆首步写权限、私有上下文和统一指令入口，不能在路由再拼提示或挤占已有功能。 |
| `src/lib/ai/turn-stream.ts:90-120`、`src/lib/ai/memory-stream.ts:25-60,72-98` | 非知识库/记忆工具目前都归为 webNames。兼容回退只移除两类私有工具；供应商可能跨步复用 toolCallId。 |
| `src/lib/ai/search/tool.ts:22,89-105`、`src/server/ai/search/tool-steps.test.ts:74-138` | 现状 5 步含最终无工具回答。最短串行路径已耗尽；规划明确仅扩展轮增至 10 步，保留末步回答。 |
| `@ai-sdk/mcp/src/tool/create-mcp-tools.ts:44`、`ai/src/ui/process-ui-message-stream.ts:649-665,741-743`、`src/server/ai/generation-stream.ts:393-415` | `createMCPTools` 生成 `dynamicTool`；SDK 客户端按 `chunk.dynamic` 构造 `dynamic-tool`，服务端则按首个名称构造 `tool-${name}`。须在 `src/lib/ai/turn-stream.ts:237-275` 的 UI 流投影阶段统一改名并去掉动态标记。 |
| `src/lib/schemas/chat.ts:252-329`、`src/server/services/message.service.ts:24-31`、`src/lib/ai/model-messages.ts:25`、`src/lib/share/content.ts:18-52` | 历史按固定 Schema 逐项解析，未识别的工具卡会丢失。扩展卡须显式加入存储格式，仍从后续模型回放和分享中排除。 |
| `src/server/crypto.ts:26-45`、`src/server/services/search-provider.service.ts:74-129`、`.trellis/spec/backend/image-generation.md:238-251` | 复用凭证加密。既有服务允许自托管内网地址，但 MCP 可读写，不能把模型生成的 URL 当目标地址或把原始响应当错误回显。 |

## 后续验证重点

用本机协议服务记录 `tools/list` / `tools/call` 次数，用模型端逐步记录请求工具名与字节数。特意覆盖“同一步先搜再猜调用”“两个服务同名”“工具已执行但连接中断”“重新生成”及“模型多次搜索导致定义累计”。不要用真实 GitHub 写操作或真实凭证做验证。
