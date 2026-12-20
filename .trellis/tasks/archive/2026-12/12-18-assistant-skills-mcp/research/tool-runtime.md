# SDK 升级复核点

静态核查基线：`3551b92`，`ai@7.0.181`、`@ai-sdk/mcp@2.0.104`。以下是选择现有工具循环的依据，不代表真实模型验收。路径相对各包的 `src/`。

| 源码 | 容易误判的行为 |
| --- | --- |
| `ai/generate-text/stream-text.ts`、`ai/tool-search/prepare-tool-search.ts` | 先筛 `activeTools` 再绑定 `toolSearch`。只注册搜索入口会丢掉候选；命中在下一步可用，跨步累计。默认同分按目录顺序，SDK 在回调返回后才截断，故排序、限额和预扣须在回调内完成。 |
| `@ai-sdk/mcp/tool/create-mcp-tools.ts` | 可离线建工具，但不带执行器，且改写根 `additionalProperties`。对照原始 Schema 检查三种格式的第二次模型请求。 |
| `@ai-sdk/mcp/tool/mcp-client.ts`、`mcp-http-transport.ts` | 已建连接沿用初始化请求头。`maxRetries: 0` 不阻止 `input_required` 续传，写入次数要在服务端计数。 |
| `ai/ui/process-ui-message-stream.ts` 与项目 `generation-stream.ts` | 客户端按 `dynamic`、服务端按首个工具名建卡。只在 UI 流固定卡名并去掉动态标记，不能改模型侧调用配对。 |

现行契约：[工具循环](../../../../../spec/backend/chat-search-tools.md#shared-tool-loop) · [MCP](../../../../../spec/backend/mcp-client.md)。
