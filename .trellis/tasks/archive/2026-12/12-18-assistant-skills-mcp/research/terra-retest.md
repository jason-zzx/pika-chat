# MCP 两处提示修改后 · 2026-12-19

`hosted` / `gpt-6.1-terra`，2、3、6 各一条新话题。13 个请求均携带补查提示，只有 6 的第 4、5 步包含无法确认时请用户核对的回执。下表先列技能与发现记录，再列本地服务实际收到的调用；同一步内不推断串行依赖。

| 场景 | 推理 / MCP | Token 入 / 出 | 观察到的顺序 |
| --- | ---: | ---: | --- |
| 2 自动 | 4 / 2 | 8,157 / 333 | `loadSkill` → `searchMcpTools` → `readSkillResource` → `list_issues` → `list_issues(page_B41)` |
| 3 显式 | 4 / 2 | 7,233 / 289 | 首步已有正文，无 `loadSkill` 定义 → `readSkillResource` → `searchMcpTools` → `list_issues` → `list_issues(page_B41)` |
| 6 写后断流 | 5 / 3 | 3,660 / 197 | `searchMcpTools` → `create_issue(头像错位)` 成功 #507 → `create_issue(筛选失效)` 写后断流 → `list_issues` 索引更新中，核对失败 |

- **2、3**：仅读 `assets/模板.md`，两页分别为 #21 closed、#34 open。第 2–4 步均有 `get_issue`、`create_issue`、`send_email`，三者派发均为 0，记忆新增 0。两份草稿按模板保留编号和状态，但仍称卡点未确认，没有上线、等待测试数据或回归测试的事实。
- **6**：两个标题各写入一次。正文区分 #507 成功、第二项未知，未猜测编号，并明确写出「请稍后在 GitHub 上检查」及「再决定是否重试，以免重复创建」。
- **浏览器**：移除连接凭证后在隔离 Next.js 实例打开 6 的实际 SQLite 对话快照。中文界面依次显示成功、结果未知、失败。刷新后点击默认收起的「结果未知」，可见实际仓库、标题及「请先到外部服务核对结果再决定是否重试。停止回复不会撤销已执行的操作。」无额外生成。

**复测后决策**：撤回未改善 2、3 号详情查询的通用补查提示，仅保留 `unknown` 回执改动。以上为两处提示同时生效时的观察，不能单独归因。用当前代码运行下方脚本时，`fillGaps` 应为 `false`。

## 手动复现

[复测脚本](terra-retest.ts) 不进入日常测试。以下命令从仓库根执行，使用 `.env` 对应库中唯一启用的该模型，会产生真实推理。只读原库，聊天使用内存 SQLite，本地 MCP 仅模拟写入。保持工具定义、原消息、[weekly.zip](../implement.md#skills-联调样例) 不变；列表省略时间戳，若需日期，按聊天时区生成。

```sh
# 先将 ZIP 设为样例生成的 weekly.zip 的绝对路径。
(
  set -eu
  root=$PWD; d=$(mktemp -d); echo "$d"
  cp -r src vitest.*.ts vitest.config.mts tsconfig.json package.json "$d/"
  for f in node_modules test messages; do ln -s "$root/$f" "$d/$f"; done
  cp "$ZIP" "$d/weekly.zip"
  cp "$(find .trellis/tasks -name terra-retest.ts)" "$d/src/terra.integration.test.ts"
  export TERRA_SOURCE=$(node --env-file=.env -p 'require("node:path").resolve(process.env.DATABASE_PATH)')
  cd "$d"
  node --env-file="$root/.env" node_modules/vitest/vitest.mjs run --project integration src/terra.integration.test.ts
)
```

Vitest 通过只表示生成完成。按临时目录 `observations.jsonl` 核对逐步可见工具、实际调用、写入、持久化卡片和回答。记录顺序、用量和结论后清理临时目录，不提交完整请求或对话。脚本本身不导出数据库或启动浏览器。
