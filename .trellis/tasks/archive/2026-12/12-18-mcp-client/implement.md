# 远程 MCP · 独立验收

基于[扩展工具基础](../archive/2026-12/12-18-extension-tools/implement.md)。使用隔离 SQLite、本机 Streamable HTTP 服务、假凭证和脚本化模型，以服务收到的请求计数，不写真实仓库。

## 实施与检查

- [x] **P0 · A3、A4、A6、A12**：[问候开销、排序、分页、预算和三种协议](research/p0.md)。只验证 SDK 请求，不推断真实供应商接受度。
- [x] **配置 · A10、A11**：`0017` 空库迁移和旧库导入排除、成员隔离、加密、禁用头、重定向、等价 URL 与换址、凭证轮换、刷新失败保留旧目录。混合标注批量选择 3→1→0，全未标注 35→0→0；刷新不恢复旧授权。
- [x] **执行 · A4–A6、A9**：跨服务同名、建连中撤权再授权、纯重生成只读与无候选提示、编辑重发可再写。脚本化周报读模板、翻页和详情。重复 POST、重连、恢复及写后模型 400 各场景写计数仍为 1；显式并行调用互不合并。
- [x] **失败与隐私 · A6–A8、A12**：`isError` 有界反馈、隐式续传拦截、写后断流结果未知、超限保留回执。核对实际派发参数和成功结果各 2 KiB、版本切换、删除服务后查看及回放与分享隔离。权限或投影回归时按[设计](design.md)停注册。

## 本地模式浏览器实测

`LOCAL_MODE=1`、Next dev webpack。Chromium 桌面 1366×900 测试、保存、刷新，批量选择后单选保留 1 项。模拟 iPhone 14（宽 390）轻触切换助手，第二个助手 0→3→1→0，切回第一个仍为 1。登录态 API 创建 Issue，触屏删除服务，API 重生成后切回旧版并刷新，展开仍见仓库、标题和 #21，可收起。两种宽度无水平溢出。总计 `tools/list` 3 次、`tools/call` 1 次。未测实体手机。

## 复跑与交接

```sh
pnpm exec vitest run mcp-discovery mcp-execution mcp.service McpScreen ExtensionToolCall tool-budget extension-tools generation-runner import-postgres memory-migration
pnpm typecheck && pnpm lint && pnpm test && git diff --check
```

精简代码后全量回归通过（242 文件 / 2,509 例），类型、Lint、差异检查通过。真实模型主动发现、写入意图、纠错与未知结果处理、供应商兼容性及费用留给[父任务联调](../12-18-assistant-skills-mcp/implement.md)。
