# Skills · 分两段验收

- [ ] 前置：核对[基础任务](../12-18-extension-tools/implement.md)的 10 步、预算和私有卡片已通过；无需部署 MCP。确认该子任务已获实施授权。

## 2A · 在线创建到聊天使用

- [ ] 接入用户资源、助手关联、账号隔离的管理接口和设置页。检查同名、跨用户访问、两个助手共用、解绑与删除，确认改正文后下次读取生效。
- [ ] 接入 `SearchModePicker`、新发/编辑重发/纯重生成的请求摘要、准入和 `loadSkill`。对照空目录与 50 个短技能，记录自动问候首步增量，确认不读正文、不多发请求。删除或解绑后不可读取，访客、临时对话不接入。
- [ ] 指定 X 发送后直接重生成，断言请求未携带 X、恢复自动；指定 Y 再重生成或编辑重发，断言顶层传 Y，受理后清空。测取消、未受理保留、切换助手/账号、重连不读新选择、同请求 ID 不同技能发生冲突。模型明确拒绝工具时检查显式正文仍在，资料工具和调用指引已移除。
- [ ] 用无 MCP 的助手完成周报，核对首步正文、工具卡和后续回放。桌面键盘、触屏和中英文各走一次。若菜单或显式选择出错，停用技能入口与注册，不改通用发送流程。2A 单独评审后进入 2B。

### 2A 验收记录

- **A3 · Skills 部分已测**：`src/server/ai/skill-tools.integration.test.ts` 的“你好”对照场景，关闭记忆、无 MCP，使用本地模拟的 OpenAI 兼容接口（模型标识 `gpt-4o`）。空配置首步请求体 343 字节；启用 50 个简短技能后 4,344 字节，增加 **4,001 字节**（UTF-8 JSON）。两组各 1 次模型请求，正文读取均为 0 次；仅新增目录和 `loadSkill` 定义。含 130 个 MCP 工具及离线服务的组合由父任务另测。
- **A4 · 2A 无 MCP 周报通过**：用本地 `hosted` 的 `gpt-6.1-terra`（OpenAI 兼容）和隔离的内存 SQLite 走实际生成流程。相同合成素材各测 1 轮：自动模式首步无正文，调用 `loadSkill` 1 次，共 2 次模型请求；显式指定首步含正文，未提供 `loadSkill` 或 `learnMemory`，仅 1 次模型请求。两轮均显示「团队周报」成功卡片，按正文独有的「青帆简报 / 落地 / 卡点 / 下一桨」格式保留 #21、#34 状态，未声称已发信，未写入夹带的长期偏好。此前 Chromium（模拟模型）已验卡片展开与刷新，集成测试已验回放。本轮无邮件工具；读模板、GitHub Issue 翻页及详情、有发信工具时不越权调用留待 2B 和 MCP 联调。

## 2B · 导入和参考资料

- [ ] 接入 ZIP 预览、确认、资料存储和 `readSkillResource`。覆盖根目录、单层外包、`references/`、`assets/`、`examples/` 和根目录模板、`.env`、`.git/`、无效元数据、多入口、同名、越界、重复路径、链接、超限解压及含脚本包。核对拒绝时无残留，正常导入可编辑，无文件落地或脚本执行。
- [ ] 核对预览与实际导入清单一致，隐藏项、`scripts/` 和二进制不进入资料。自动与显式两条路径均只读所需模板，正文和模板夹带的发信要求均不视为授权；直接猜路径、跨技能、取消绑定后读取均失败。确认资料和原包不进分享、导出、后续模型请求。失败可单独撤回 2B。

## 每段检查

- [ ] 表结构变动后 `pnpm db:generate`，检查空库、已存在助手与旧库导入排除。运行 `pnpm exec vitest run src/server/db/import-postgres.test.ts src/server/services/generation.service.integration.test.ts src/server/ai/instructions.test.ts src/components/chat/Composer.test.tsx src/components/chat/ChatView.test.tsx src/components/assistant/use-assistants.test.tsx`，补跑本段新增用例及 `pnpm typecheck`、`pnpm lint`、`pnpm test`。向父任务交付 A1、A2 和组合验证所需样例。
