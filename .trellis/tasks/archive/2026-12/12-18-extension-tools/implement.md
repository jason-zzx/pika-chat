# 扩展工具基础 · 实施与验证

本任务获批后仅使用真实 AI SDK、回环模型端和本地测试工具集，不引入 MCP 客户端或协议服务。基础验收通过即可启动 Skills 和 MCP，两个功能任务互不等待。

## 1. 分类、步数与共享预算

- [ ] 调整 `turn-stream.ts`、`search/tool.ts`、`memory-tools.ts` 与 `memory-stream.ts`。对照无工具、仅 Web/记忆、仅扩展和混合工具：原有请求不变，记忆关闭时扩展可用，只有 Web 计引用，记忆写入仍限首步。
- [ ] 测试工具连续调用走满 5/10 步，检查末步移除定义并回答；普通问候不强制调用。模拟新增定义预扣、并行超长结果和余额不足，检查扣账不超支、提前回答和截断状态。
- [ ] 首次开流前明确拒绝工具时，只移除依赖工具的定义和指引，保留静态偏好及指定的纯文本资料块。其余错误不重开生成。

## 2. 私有卡片与回放

- [ ] 将 `tool-loadSkill`、`tool-readSkillResource`、`tool-searchMcpTools`、`tool-mcpCall` 接入消息 Schema、流投影、历史展示和回放过滤。测试集用三个固定名工具加至少一个真实 SDK `dynamicTool()`，不依赖 MCP 服务。
- [ ] 让动态工具走 `toUIMessageStream` → 私有投影 → `applyChunk` → `persistableParts` → `uiPartsFromJson`。覆盖成功、失败、中断和无输入开始事件。核对模型调用配对仍用原别名；本人流、恢复前缀、检查点与刷新后的卡片均为 `tool-mcpCall`，无动态标记或别名，状态与预览一致。
- [ ] 用测试工具提供限长预览，分别覆盖 2 KiB 边界、中英文长值、长正文后跟短字段、无结果、跨步同 ID 和未执行。核对本人流、恢复前缀、检查点、持久化和刷新后的对应版本，触屏可展开、关闭。记忆、知识库与技能正文不随预览机制暴露。
- [ ] 对预览、截断部分、认证头和原始异常放不同标记，检查日志、历史搜索、后续模型请求、压缩、标题、复制、分享及导入导出均无私有卡片数据。未通过时先停扩展注册，保留历史读取。
- [ ] `pnpm exec vitest run src/server/ai/generation-stream.test.ts src/server/ai/search/tool-steps.test.ts src/server/ai/memory-stream.integration.test.ts src/server/ai/browser-turn.integration.test.ts src/server/ai/model-messages.test.ts src/server/services/share.service.integration.test.ts`，补跑新增用例、`pnpm typecheck`、`pnpm lint`、`pnpm test`。向两个功能任务交付预算与卡片契约。
