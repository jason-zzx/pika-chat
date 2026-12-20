# 实施与验证

按 [PRD](./prd.md) 和 [设计](./design.md) 在一个任务内依次实施，计划复核通过后再启动。

1. [ ] 删除三条重复 INFO，四条过程日志降为 debug。审查重复请求判断、取消和重连流程不变，不为日志级别单独建测试。
2. [ ] 完成 MCP 发现、共享建连和单次调用诊断。将凭证读取纳入共享连接，创建方按首次调用的信号排除主动取消，等待方不重复记录。保留独立派发前异常日志。贯通本轮模型、私有卡片 Schema、展开内容和中英文文案。
3. [ ] 合并模型失败日志并保留 SDK 错误接管；补 Skills 两处读取和 Runner 非取消异常。复核图片、翻译入口及主动停止，不改搜索链。
4. [ ] 同步 `.trellis/spec/backend/`：在 `logging-guidelines.md` 的 `Never logged` 一节区分本地 `AppError.messageKey` 与禁记的远端错误字符串、插值参数，将 `:37` 的生成开始示例改为 debug、`:78–79` 的 `error code` 改为 HTTP 状态码；`mcp-client.md` 明确目录工具名、共享失败去重与卡片字段；`assistant-memory.md:73` 明确日志一律禁正文，私有上下文差异只适用于用户展示和历史。

## 最小回归

- [ ] 在 `mcp-execution.integration.test.ts` 的 `setup()` 后，仅将测试库该服务的 `encryptedHeaders` 换为无效密文。同轮并行调用两个工具，断言一条带 `messageKey: "crypto.decryptFailed"` 的 error、两张连接失败卡片、零 MCP 请求。复用 `:507` 授权查询抛错用例，确认独立异常未被去重吞掉。
- [ ] 代码复核：共享建连期间主动停止，创建方与等待方均不记故障；真实超时仍按故障处理。发现时解密失败在 `discover()` 记录本地键后保留原错误，不改全局错误处理。
- [ ] 扩展 `mcp-harness.ts` 同时返回 HTTP 400 / RPC -32020；核对日志用目录原名而非别名，模型和历史卡片无协议原文。复用 `mcp-execution.integration.test.ts:281,310,495` 核对 401/403、异步共享失败只记一次、业务反馈无日志和断流无合成 `rpcCode`；同时检查 warn 和 error。复核展开提示和旧卡片。
- [ ] `provider-error.test.ts:156` 不再要求日志有 `[redacted]`。`generation-execution.integration.test.ts:2049` 保留既有参数化场景，拆分日志与对话断言；选一次失败，在响应体和 `message`、`type`、`code`、`param` 中放入标记，验证带关联 ID 的日志只有一条，日志和 `console.error` 都不含标记。保留同文件 `:618` 的后台异常隔离检查。
- [ ] 复用本地回环和现有测试文件，不请求真实模型或 GitHub。定向运行 `pnpm test mcp-execution.integration generation-execution.integration provider-error ExtensionToolCall`。
- [ ] 最终执行 `pnpm typecheck && pnpm lint && pnpm test && git diff --check`。若误报取消、重复派发、出现原文或结果未知语义变化，停止交付并回到对应步骤修正；回退边界见设计。
