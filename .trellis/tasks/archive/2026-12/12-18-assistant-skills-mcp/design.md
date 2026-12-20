# Skills 与 MCP · 组合设计

[产品范围](prd.md) · [SDK 核查](research/tool-runtime.md) · [联调样例](implement.md#skills-联调样例)

复用 `admitTurn → generation-turn → planChatTools → streamText → 消息投影`，不新建工具引擎、队列或审批流程。技能提供方法，不授予 MCP 操作或记忆写入权限。

## 周报示例

自动加载 `loadSkill` → `readSkillResource` 读模板 → `searchMcpTools` 搜 `github issue` → 列表两页 → 并行读详情 → 按模板起草，不发送。显式选择首步已有正文和资料路径，跳过 `loadSkill`。这是可行路径，不固定调用顺序。扩展轮最多 10 步，普通工具轮 5 步，均预留末步回答；记忆仅首步可写。

## 联调边界

真实联调走现有聊天链路，模型自行选工具，不预排调用。复用 `src/test-utils/mcp-harness.ts` 和隔离 SQLite；只有模型请求离开本机，使用合成数据与本地测试凭证，不连接真实仓库或邮箱。区分服务收到的调用、实际写入和模型可见的确认：服务写入后断流，测试端知道已写入，模型不能据此宣称成功。

- **准入**：[请求收据](../../../../spec/backend/chat-generation-lifecycle.md)先于可变检查。本轮菜单选择参与请求摘要，不继承历史。冻结绑定或授权范围，不存凭证，不在事务内联网。旧任务缺字段、访客、临时、图片和后台任务不注册扩展。
- **发现**：[Skills 与共享预算](../../../../spec/backend/chat-search-tools.md)负责短目录、按需读资料和步数。`buildChatInstructions` 统一组装指令。可选 MCP 目录放不下时优先保留显式技能；无扩展不追加指令。
- **执行**：读资料复核绑定；[MCP](../../../../spec/backend/mcp-client.md)复核原授权，只为实际调用的服务建连。重生成只保留明确只读项，不能因此禁用其他工具。工具描述、技能和结果不得绕过[记忆授权](../../../../spec/backend/assistant-memory.md)。
- **展示**：按回复版本保留本人卡片；[分享与导出](../../../../spec/backend/chat-share.md)排除私有卡片，不改普通回答正文。

## 失败与回退

仅首次开流前明确拒绝工具可降级，保留指定技能正文，不能声称已读资料。后续拒绝不重跑；写入未知先核对。回退先停注册、入口与新写入，保留配置和历史卡片，不删表、不回填旧消息。
