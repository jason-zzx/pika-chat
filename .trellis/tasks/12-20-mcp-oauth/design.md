# 远程 MCP OAuth 技术设计

OAuth 只提供个人连接凭据，不改变工具检索、助手授权或聊天准入。复用 `connectMcp` 和 `@ai-sdk/mcp@2.0.119` 的公开 `auth()`、`OAuthClientProvider`。见[SDK 核查](research/sdk-and-admission.md)与[验收结果](implement.md#验收结果)。

## 1. 连接和注册

`McpEditor` 提供「授权并保存」。匿名测试遇 OAuth 挑战才引导切换，不创建空服务。高级项默认收起：Client ID、可选 Secret、使用 Secret 时必填的独立预期 issuer、只读回调地址。列表只显示 `configured` 和可选 `oauthStatus: connected | reauthorize`，可重新授权或删除。

`POST /api/mcp-servers/oauth/start` 接收 `{ name, url, id?, revision?, client?, returnMode?, confirmedRedirectUri? }`。编辑须带 id、revision，校验归属、地址和版本。将挑战中的 `resource_metadata` 和 scope 交给 SDK，执行资源与授权服务器（AS）发现、PKCE S256 和注册。交互授权不提供旧 Token，避免被自动续期替代。

站点回调固定为 `APP_URL` 的 origin 加 `/api/mcp-servers/oauth/callback`。注册、授权、换码使用同一地址。加密保存客户端来源和上次成功的完整 `redirect_uri`。

| 客户端选择顺序 | 行为 |
| --- | --- |
| 显式预注册 | 使用本次输入，不做 DCR。 |
| 同址已存预注册 | 复用原凭据。站点回调改变时，跳转前返回 `{ redirectUri }`；用户更新后确认，再次 start，无需重填 Secret。`confirmedRedirectUri` 只与服务端当前地址比较，不能指定跳转目标。 |
| 其余情况 | 每次交互重新 DCR，避免复用已回收的客户端或旧 AS 绑定。换码使用本次草稿，不影响旧连接续期。 |

缺注册能力时单独提示预注册；其他失败只返回本地阶段和已知标准回调错误码，沿用中英文错误目录。不展示远端异常，不根据单个 403 推断厂商准入。

## 2. 授权事务与回调

`start` 和 `finish` 使用 `requireMember`，按 `userId` 而非登录会话绑定，允许同一成员静默重新登录。既有动态路由仍用 `requireParam`。私有响应 `private, no-store`。

1. **发起**：跨 Next 路由共享单 Node 进程的 `Map`。随机一次性 `state` 索引发起人、连接草稿与版本、客户端及回调、PKCE verifier、`resource`、AS 绑定（issuer、AS、token endpoint）、是否要求 `iss` 和返回方式。10 分钟到期删除，重启失效；不建事务表或额外 Cookie。返回授权 URL，原生另得公开 `requestId`，仅供壳匹配请求。
2. **回调**：`GET /api/mcp-servers/oauth/callback` 不要求 Pika 登录，不换码、不绑定。成功或拒绝均校验 `state` 和 `iss`（有值精确匹配，声明支持则必填）。同步取走有效事务，改用随机一次性票据索引，最长 2 分钟且不超过原期限。无效、过期或重复回调不签票，不能按 state 查询票据。回传方式由 start 确定，设 `Referrer-Policy: no-referrer`，不透传授权码、会话或远端描述。
3. **完成**：各端向 `POST /api/mcp-servers/oauth/finish` 仅提交 `{ ticket }`。只有发起成员可同步消费有效票据；拒绝结果不换码。检查归属和版本，按 SDK 的 AS 绑定换码并完整发现工具。网络操作均在写事务外；`saveMcpServer` 在 SQLite `immediate` 事务内复核原 revision，一并更新凭据、目录和授权。失败不覆盖旧配置；成功后 `use-mcp.ts` 刷新本人目录和助手选择。

### 票据回传

- **Web**（省略 `returnMode`）：同页授权，303 到 `/settings/mcp#ticket=…`，避免票据随页面请求进入服务器和代理日志。`McpScreen` 等一个微任务让 Next 安装 history 包装，再用 `replaceState(null, …)` 清除 fragment 后提交一次。原生忽略 Web 票据；无登录态或切号不自动续接。
- **桌面**（`{ kind: 'desktop', port }`）：本地站点使用 `127.0.0.1:<localPort>`，远程使用所属站点。Electron 另开临时非特权回环端口，系统浏览器授权后回到 `http://127.0.0.1:<port>/mcp/oauth/return?ticket=…&requestId=…`。HTTP 收不到 fragment，不记录请求 URL。临时端口不参与第三方注册，便携版无需安装协议处理器。隐藏窗口保留监听，匹配后关闭监听并聚焦原窗口。
- **Android**（`{ kind: 'android' }`）：`RemoteBridge.kt` 打开 Custom Tabs，通过 `io.github.jasonzzx.pikachat://mcp/oauth/return` 携带相同查询参数回到 `MainActivity`（`singleTask` / `onNewIntent`）。精确匹配 scheme、host、path，不把 URI 加载到 WebView。自动返回受阻时可点「返回 Pika Chat」交回同一票据。

`window.pikaNative` 只向当前站点主框架提供可选授权能力。仅打开 HTTP(S) 授权页，按原视图、站点、profile 和 `requestId` 交付，不轮询认领或导出 Cookie。取消、切站、视图销毁、退出或超时释放资源；进程丢失需重试，旧壳提示升级。

## 3. 网络与凭据边界

- **每跳检查**：保留 SDK 的资源匹配、受保护资源元数据（PRM）同源、端点安全检查和超时。SDK 手动处理发现重定向；凭据 POST 用 `redirect: "error"`。发现不携带 Cookie、静态头或 Token。SDK 再发现允许同源上级路径，因此换码和续期前另核对授权时的完整 `resource`，不符则不发令牌请求。
- **地址策略**：纯函数仅对 MCP 同源及受信双回环免额外 DNS 检查。双回环要求 MCP 和 `validateAuthorizationServerURL` 选定的 AS 均为 SDK 回环主机，且目标精确匹配该 AS origin。普通域名解析到回环不算；非受信 IP 字面量由 SDK 在 `fetchFn` 前检查。端点限制见 [PRD](prd.md#不在首版范围)。
- **连接时校验**：其他跨源请求使用独立 `undici.Agent({ connect: { lookup } })`，不改全局 dispatcher。直接用 Undici，避免 Next 包装的 fetch 丢失 dispatcher。对每个 DNS 答案以 IP 构造 URL（IPv6 加方括号），用 `validateDownloadUrl` 过滤。按单地址或多地址约定返回合格结果，连接器不再解析；无可用地址则拒绝。
- **issuer**：只在交互启动时读取成功的 AS 发现响应副本。`authorization_response_iss_parameter_supported === true` 且 issuer 与 SDK 最终绑定精确匹配才要求回调携带 `iss`。不采信 PRM 或凭据响应，不额外发现。
- **存储**：`mcp_servers.encrypted_oauth` 与 `encrypted_headers` 互斥。用 `encryptSecret` 保存客户端、绑定信息、Token 和由 `expires_in` 计算的到期时间。凭据仅本人可用；日志、聊天、卡片、分享与导出不带凭据、票据、回调参数或远端异常原文。

## 4. 续期和工具授权

- 仅在测试已存连接、刷新目录或执行懒连接时续期。有刷新令牌时提前 30 秒，无 `expires_in` 不猜期限。按服务 ID 和原密文合并并发刷新，取消单个等待者不终止共享刷新。按原归属、密文和连接状态条件写回，冲突时读取最新记录，不复活删除或覆盖新登录。保留轮换令牌，不推进目录 revision；单纯更新目录不回写旧凭据。
- 仅握手（`server/discover` 或 `initialize`）401 且可续期时，在原超时和取消信号内最多刷新重连一次。凭据明确失效、过期无法续期、重连仍被拒或续期时 `resource` 改变，返回 422 `MCP_REAUTHORIZE`，区别于本站登录失效。网络错误、429、5xx 不清凭据。后台不注册、不弹窗；SDK 转入 `REDIRECT` 不等于撤销。
- 工具 transport 只带 Bearer，不挂 `authProvider`。`tools/call` 的 401/403 为 `failed / request`，不刷新重发。保留 `dispatch.sent`、授权复查、未确认写 `unknown` 和现有诊断。
- 同一连接、同一规范化 URL 换号仍保留各助手有效选择和 grant ID。已建立会话不切换，未建连的生成读取最新凭据。提交时移除缺失及只读降级工具，不自动启用新增、回归或已撤销项；撤权重选换 ID，删除或换址清空。

## 5. 兼容和回退

新增 `encrypted_oauth`、`oauth_status` 均可空，旧静态配置不变。旧版可能把 OAuth 连接当成匿名连接，降级前删除 OAuth 配置。原生支持需新版壳，旧服务器与新版壳的其他功能不受影响。
