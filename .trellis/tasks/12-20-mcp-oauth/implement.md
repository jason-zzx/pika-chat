# 远程 MCP OAuth 实施与验收记录

[PRD](prd.md) A1–A8 通过。真实服务商：Context7（公网跨源）、Notion（同源）。**未测 Windows、macOS 和 Android 实体设备**；Android lint 有两项基线错误，见下方回归记录。

## 实施顺序

1. [x] **接口与存储**：更新 `src/lib/schemas/mcp.ts`、`src/server/db/schema/mcp.ts`，审查迁移 `0018` 和旧 PostgreSQL 导入排除项。根项目直接依赖 `undici` 和与 SDK 对齐的 `@ai-sdk/provider-utils@5.0.96`，核对 `native/` 独立工作区。
2. [x] **授权**：`src/server/services/mcp-oauth*.ts` 和 `src/app/api/mcp-servers/oauth/` 接入 SDK、连接时 DNS 校验、共享事务及三端统一的 start → callback → finish。
3. [x] **建连与续期**：`src/server/services/mcp.service.ts`、`src/server/ai/mcp-client.ts` 和 `mcp-execution.ts` 共用凭据解析，保留聊天准入、工具检索和授权复查。
4. [x] **Web**：`McpEditor`、`McpScreen`、`src/lib/api/mcp.ts`、`src/hooks/use-mcp.ts` 接入授权、回跳、目录与助手选择刷新及中英文提示。
5. [x] **原生**：按[设计 §2](design.md#2-授权事务与回调)更新 `src/global.d.ts`、桌面 `main.ts` / `preload-remote.ts`、Android Manifest、`RemoteBridge.kt` / `MainActivity.kt` 及 Custom Tabs 依赖。
6. [x] **整体验收**：核对下表、真实联调、日志与回放，更新 MCP 和原生规范。回退见[设计 §5](design.md#5-兼容和回退)；提交、归档另需授权。

## 验收结果

本地用 `src/test-utils/mcp-harness.ts` 和 OAuth 测试服务驱动真实 SDK，分别计数握手、注册、换码、续期和工具派发。主要用例：`mcp-oauth.integration.test.ts`、`mcp-execution.integration.test.ts`、`McpScreen.test.tsx`。

| PRD | 场景与结果 |
| --- | --- |
| A1 注册 | 首次、同址重登和授权服务器（AS）迁移均每次 DCR 一次；预注册（有无 Secret）和后台刷新零注册。验证 PKCE、`resource` 和回调地址；缺预期 issuer 不发 Secret。首次须手动选工具。 |
| A1、A6 地址变化 | 站点域名或桌面本地端口变化后，DCR 注册、授权和换码使用同一新地址；预注册先提示再确认，无需重填 Secret。壳临时回传端口不影响注册。取消保留旧配置。 |
| A2 错误 | 缺注册端点提示预注册；注册 403、拒绝、取消、换码或工具发现失败按阶段提示，不回显远端异常。无 `WWW-Authenticate` 的 401 仍走 well-known 发现，503 不发起 OAuth 请求。 |
| A3 回调 | 成功和拒绝均拒绝错误 `iss` 或声明支持却缺 `iss` 的回调；未声明可省略。只采信选定 AS，不读 PRM 同名字段，不额外发现。回调和拒绝均零换码。 |
| A3 绑定 | 错成员不消费票据，同成员新登录可用；过期、伪造、重放、并发 finish 不会重复换码。standalone 重启后旧 state 和票据均返回 400，零换码，可重新发起。AS 换端点、`resource` 改变、并发删改或目录第二页失败不覆盖旧配置。 |
| A4 续期 | 两话题临期共享一次刷新，取消单个等待者不影响其他人。保留轮换或未重发的刷新令牌，不猜到期时间，不改 revision，迟到结果不覆盖新登录或恢复已删除连接。失效或 `resource` 改变返回 422；网络错误、429、5xx 不清凭据。无后台注册或弹窗。 |
| A5 派发 | 现代和旧版握手连续 401 最多刷新重连一次。`tools/call` 遇 401/403 为 `failed / request`，断流或 `input_required` 也不重发；未确认的写保留 `unknown`，其他服务可用。 |
| A6 授权 | 两助手同址重登或换号保留有效选择和 ID；旧会话不切换，新连接用最新凭据。移除缺失或只读降级工具，不启用新增、回归或已撤销项；撤权重选换 ID，删除或换址清空。 |
| A7 隔离 | 见下方安全专项。双回环、同源内网和公网跨源分别验证，不能互相替代。 |
| A8 Web | Chromium 桌面及模拟触屏通过。页面请求不带票据，提交前清掉 fragment，刷新、前进后退和重复挂载不重提。 |
| A8 原生 | Linux Electron 本地、远程及 AppImage，Android 17 API 37.2 模拟器 Chrome Custom Tabs 均在外部无 Pika 会话时完成回跳。覆盖取消重试、切站、切号、请求不匹配、旧壳提示与 Android 进程回收。Electron 45.8.2 隐藏到托盘后可唤回原窗口、交付原页面并释放端口。 |

### A7 安全与兼容性验收

- **同源内网**：隔离网络命名空间内用临时 hosts 将 `mcp.example.test` 指向 `127.0.0.2`，通过 HTTP 调用本地服务，不命中 SDK 回环特例。资源与 AS 发现各 3 次，DCR、换码、续期各 1 次，刷新令牌轮换，续期前后各列工具 1 次。非实体局域网实测。
- **跨源拒绝**：AS 仅改端口、换域名但同私网 IP、仅注册端点跨源、仅令牌端点跨源，分别在发现、发现、注册、换码阶段命中 `publicLookup` 各一次，陷阱监听器共收到 0 次 TCP 连接。`mcp-oauth-fetch.test.ts` 直接测地址分类、双回环不同端口和多地址 DNS（IPv6、映射地址、NAT64）。发现、重定向、注册、换码及续期阶段的 HTTP/HTTPS 禁止目标均零连接，凭据 POST 不跟随跳转。
- **SDK 限制**：同源注册或令牌端点使用 `127.0.0.2` 字面量、`mcp.local` 或 `mcp.internal` 时，DCR 和预注册换码均在 POST 前失败。非受信私网 IP 在目标 `fetchFn` 前被拒；另直接验证 `validateDownloadUrl` 拒绝 `192.168.1.10`，未向该地址发请求。
- **应用日志**：隔离生产实例收到两次带虚构授权码或拒绝描述及无效 state 的回调，均返回 400、`private, no-store`、`no-referrer`，无跳转。响应头、正文、stdout/stderr 无哨兵，日志新增 0 字节。代理访问日志、浏览器历史和框架 trace 不在范围内，可能保留查询参数。开发请求日志排除回调，不代表 `.next/dev/trace` 已脱敏；未重测开发 trace。
- **凭据与成员隔离**：`start` 不泄露预注册 Secret 或实际 PKCE verifier；`finish`、服务和助手授权列表、数据库行及告警和错误日志无明文敏感值。验证密文存储、跨成员列表为空、编辑发起 404、错成员不能兑换。Web 仅交付 fragment 票据；桌面和 Android 仅交付 ticket、requestId，桌面响应不回显票据，Android 只收匹配请求的固定 URI。
- **旧库**：联调 SQLite 为新库，未用旧库实连。`memory-migration.test.ts` 验证 `0018` 仅新增两个可空列，旧密文、授权 ID 保留且新增列为空。`mcp.service.integration.test.ts` 和执行测试覆盖静态凭据复用、匿名访问及真实本地请求中的 Bearer 和自定义头。

### 真实服务商联调

隔离生产构建、独立 SQLite、HTTP 回环回调。用户在浏览器登录并同意授权。两家均实测 MCP 挑战 401、资源与 AS 发现 200、DCR 201、PKCE S256、换码 200。凭据加密保存，首次启用工具均为 0。仅通过 `createMcpTurn` 做只读调用，未接聊天模型，未记录授权 URL 或凭据。

**[Context7](https://mcp.context7.com/mcp/oauth) · 公网跨源**

- MCP 挑战和资源发现同源，AS 发现、注册、换码及续期跨源。默认 DNS 返回 `198.18.0.0/15`，按预期被拒。仅在测试进程的挂载命名空间提供经校验的公网解析结果，确认公网地址和有效 TLS。未改系统 DNS 或放宽校验，不代表默认 Fake-IP 环境可用。
- 2 个只读工具，仅勾选 `query-docs`，刷新设置后选择一致，查询 Next.js 路由文档成功。令牌有效期约 14 天，仅模拟临期时钟；两个并发建连共享一次真实刷新（200），两种令牌轮换，revision 不变，均建连成功。再次授权重新 DCR（201）、换码（200），保持 `connected`，选择及授权 ID 不变。

**[Notion](https://mcp.notion.com/mcp) · 同源**

- 首次入口超时，重新发起成功。访问令牌有效期 8 小时，含刷新令牌；64 个工具，29 个标记只读。服务列表和运行日志无凭据，日志无回调参数。
- `notion-get-self` 显示工作区不符，`notion-get-teams` 按名称查询无匹配。仅启用 `notion-fetch` 直读指定页面，返回页面不存在或无权限（`failed / tool-error`），无预览，仍为 `connected`。同一授权读取用户指定的本工作区测试页成功（858 ms），ID、标题、1 项已勾选、4 项未勾选及 7 处正文特征匹配，未截断且有预览。未搜索其他页面或写入；每次恢复空选择。
- **Remove 后凭据仍可用**：刷新目录 200，访问令牌尚余约 457 分钟。模拟临期后真实发现、续期和握手均 200，密文更新、revision 不变；再次测试仍有 64 个工具。`notion-get-tool-access` 查询 `fetch` 权限为 `available`，不能据此认定已撤销。
- **Disconnect 后确认失效**：握手 401，资源和 AS 发现各 200，唯一续期 POST 400。刷新和再次测试返回 422 `MCP_REAUTHORIZE`，保留 64 个工具和原 revision。设置页提示过期、显示重新授权、隐藏刷新，不自动跳转。聊天再次查权限时本地返回 `failed / reauthorize`，提示重新授权且不要重试，无参数或结果预览、零 Notion 请求。
- 两次操作后均恢复 Notion 空选择，未再读写页面。Context7 授权 ID 不变，真实只读查询均成功，Disconnect 同轮耗时 2222 ms。

### 删除验证与最终回归

- **删除与清理**：已登录成员依次 `DELETE /api/mcp-servers/[id]` 删除 Notion（`reauthorize`）、Context7（`connected`），均返回 204，随后刷新各自目录均为 404。删除前者不影响后者摘要、2 个工具及唯一选择。全部删除后服务与助手授权列表为空，SQLite 连接、凭据、目录和授权计数均为 0，两次外键检查通过。本站删除未触发上游撤销。已停隔离服务和浏览器、释放端口，移除数据库、密钥、日志、构建副本及浏览器配置。
- **回归**：审查后专项 67 项、A7 专项 9 文件 / 107 项通过。最终根项目 typecheck、lint、244 文件 / 2555 项测试、standalone 构建（含三个 OAuth 路由和设置页）、`git diff --check` 通过。精简 `state` 自比较、握手探测、凭据复用和原生返回分支后重跑根项目检查及 401/503 探针通过，未重复真人授权或原生实机联调。
- **原生**：桌面 typecheck、14 项测试、构建及 Electron 45.8.2 SQLite ABI 实际加载通过；移动端 typecheck、sync、Android `McpOAuthRequestTest` 2 项及 Debug APK 构建通过（JDK 21）。Android lint 与基线均报 `app_name`、`title_activity_main` 两项 `MissingTranslation`，最终回归未重跑 lint。

## 验证命令与实机检查

```sh
pnpm db:generate  # 仅修改 schema 后执行并审查差异
pnpm test mcp McpScreen memory-migration import-postgres ExtensionToolCall
pnpm typecheck && pnpm lint && pnpm test
DOCKER_BUILD=1 DATABASE_PATH=:memory: pnpm build  # 构建用临时密钥见 .github/workflows/ci.yml
node native/desktop/scripts/build-server.mjs
pnpm -C native/desktop typecheck && pnpm -C native/desktop test && pnpm -C native/desktop build
pnpm -C native/mobile typecheck && pnpm -C native/mobile sync
(cd native/mobile/android && ./gradlew testDebugUnitTest assembleDebug)
```

本地协议测试无需真人账号。回跳须用实际壳和外部浏览器验证，特别是桌面换端口、远程及便携版，Android `singleTask`、取消和多 profile 隔离，以及转发链接、错设备或错站点不能错绑。真实联调按阶段记录实际地址策略，不用元数据或构建成功替代实测；不申请白名单或执行真实写操作。
