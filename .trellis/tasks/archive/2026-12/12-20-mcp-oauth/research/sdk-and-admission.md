# SDK 与服务商准入核查

调研基线 `dev-v1.3`：清单、锁文件与安装版本均为 `@ai-sdk/mcp@2.0.119`。以下区分源码、元数据和离线探针；真实授权及平台覆盖见[验收结果](../implement.md#验收结果)。

## SDK 能力与缺口

路径相对 `node_modules/@ai-sdk/mcp/src/`。与 2.0.104 相比，`tool/oauth.ts` 和 `oauth-types.ts` 逐字节相同；2.0.114 的进度、订阅和取消改动未改变 401 分支。

- **公开接口**（`index.ts:79–123`）：`auth(provider, { serverUrl, resourceMetadataUrl, scope, fetchFn })` 配合 `OAuthClientProvider` 支持发现、PKCE S256、DCR、换码、刷新和凭据绑定，不公开单独的发现函数。Pika 在回调按 `state` 一次性取出事务，换码传 `authorizationCode` 和 `callbackIssuer`，不把同一个值当作两份 state 比较。
- **注册**（`tool/oauth.ts:1234–1246,1404–1504,1586–1615`）：`validateAuthorizationServerURL` 早于授权服务器（AS）元数据请求；发现后调用 `clientInformation()`，但不传元数据。`oauth-types.ts:71,94` 声明 CIMD 能力，SDK 不自动选择 CIMD。无客户端时尝试 DCR；有元数据但缺注册端点会报错，整份元数据缺失则可能尝试 `/register`。换码必须已有客户端。
- **issuer**（`oauth.ts:40–44,97–134,210–222,702–772,1546`）：Secret 需要独立信任的 issuer 或既存 AS 绑定，不能直接信任本次发现值。SDK 只核对传入的 `iss`，绑定不含 `authorization_response_iss_parameter_supported`。按[授权规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)，成功和拒绝回调均须精确匹配已提供的 `iss`，AS 宣称支持时还须拒绝缺失值。
- **续期**（`oauth.ts:1290–1340,1674–1747`）：`invalid_grant` 可触发失效回调；网络或服务器错误也可能转入交互，不能把 `REDIRECT` 一概当作撤销。SDK 再发现允许同源上级路径，且可能吞掉刷新异常，因此须单独保留 `resource` 变化信号。
- **握手与派发**（`tool/mcp-client.ts:761–835`、`tool/mcp-http-transport.ts:211–231,325–344`）：现代握手先尝试 `server/discover`，旧版为 `initialize`。SDK 仅在单个 transport 内合并刷新；挂 `authProvider` 后 401 可重发 POST，不受 `maxRetries` 控制。因此仅握手允许刷新重连，工具执行不挂该 Provider。

## 地址校验依据

- `oauth.ts:161–194,1044,1159,1246,1405,1449–1460`：受保护资源元数据（PRM）须同源。除 MCP 同源外，SDK 信任双回环时选定的 AS origin。主机名转小写并去尾点后，仅 `localhost`、其子域、`127.0.0.1` 和 `::1`（含方括号形式）算回环，不按 DNS 推断。注册和令牌端点的 `assertSafeOAuthEndpoint` 仅给受信回环特例，同源私网 IP 字面量、`.local`、`.internal` 仍可能在 POST 前被拒。
- `oauth.ts:473–484,1099,1203,1267` 在发现、换码、刷新和注册启用 `requireDnsValidation`。`@ai-sdk/provider-utils@5.0.96/src/fetch-with-validated-redirects.ts:25–78,165–169` 在自定义传输前校验非受信 URL，Node 默认 fetch 会被拒绝。包装 fetch 不等于在连接时校验并固定解析结果；可复用 `src/index.ts:162` 公开的 `validateDownloadUrl`。
- **离线 SDK 探针**：内存响应下，双回环不同端口和跨源示例域名进入 AS 发现的 `fetchFn`，跨源私网 IPv4 字面量未进入。公开校验器拒绝私网、CGNAT、映射及 NAT64 私网样例。这不证明公网跨源可用。
- **连接探针**（Node v24.21.0、`undici@7.30.2`）：在 `127.0.0.1` 监听。仅设 `connect.blockList` 时 HTTP 被拒，HTTPS 对回环 IP 和 localhost 各建立一次 TCP 连接。改用 `connect.lookup` 过滤 localhost 的解析结果后，HTTP 和 HTTPS 均被拒，合计 0 次连接。

## 为什么暂缓 CIMD

[MCP 2026-07-28 客户端注册](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration)优先已有身份，其次 HTTPS CIMD，再按 `registration_endpoint` 使用 DCR，否则提示提供客户端信息。CIMD 文档 URL 必须与 `client_id` 完全一致。SDK 缺少自动选择入口，且**声明 CIMD 但无 DCR 不等于强制 CIMD**：元数据不能判断预注册是否开放，也不能保证 DCR 可用。

| 调研与样本 | 声明 CIMD | 同时声明 DCR | CIMD 无 DCR（占 OAuth 样本） |
| --- | ---: | ---: | ---: |
| [LLM4Agents 2026-09-01](https://llm4agents.com/blog/cimd-agent-client-identity-audit)：官方注册表去重后 3,450 个 OAuth AS | 592（17.2%） | 524 | 68（2.0%） |
| [Open Connector 2026-12-11](https://openconnector.dev/blog/claude-marketplace-1090-remote-mcp-oauth-report)：Claude Marketplace 1,090 个远程端点中 907 个 OAuth 端点（768 + 70 + 69） | 356（39.3%） | 286 | 70（7.7%） |

两次抽样和计数单位不同，不能合并或推算增长率。没有可靠的全市场强制 CIMD 数字。以下是核查时的政策，不在代码中维护厂商名单：

- [Notion](https://mcp.notion.com/.well-known/oauth-authorization-server) 和 [Linear](https://mcp.linear.app/.well-known/oauth-authorization-server) 均声明 CIMD、DCR、S256 和响应 `iss`；声明不证明实际准入。
- [Rapid7](https://documentation.rapid7.com/command-platform/mcp-gateway/mcp-overview.htm) 明确要求 CIMD；[Shopify](https://community.shopify.dev/t/shopify-mcp-server-setup-shopify-com-mcp-how-can-another-ai-assistant-become-an-allowed-client/39954/3) 即使声明 CIMD 也未向独立第三方客户端开放。
- [Figma](https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/) 限制远程客户端目录，需申请；[Slack](https://docs.slack.dev/ai/slack-mcp-server/) 不支持 DCR，要求 Marketplace 或内部应用的固定身份。普通 OAuth App、用户同意或 Bearer Token 不能替代厂商准入。

## 原生回跳与项目约束

[RFC 8252 §8.12](https://www.rfc-editor.org/rfc/rfc8252#section-8.12) 和 [Google OAuth 政策](https://developers.google.com/identity/protocols/oauth2/policies) 禁止嵌入式授权代理。桥接与来源隔离见 `.trellis/spec/guides/native-shell.md` 的 MCP OAuth、Android shell 和 Local mode 章节；保存与授权沿用 `.trellis/spec/backend/mcp-client.md`。

- **成员绑定**：系统浏览器不共享壳登录态。桌面 `main.ts` 在 `persist:local` 自动登录，拦截登录导航，静默重登可能更换会话。故 `start` / `finish` 用 `src/server/auth/actor.ts` 的 `requireMember` 比对成员，不导出 Cookie，不凭外部回调或轮询自动绑定。Web 设置页已有成员门禁。
- **桌面两种端口**：`native/desktop/src/local-server.ts` 首选端口被占用时改变 `APP_URL`。注册、授权、换码需同一回调（`oauth.ts:829,1065,1252,1501,1586–1615`），SDK 不检查旧注册是否仍适用，服务商可能直接报错而不回调。壳临时回传端口与注册无关；`electron-builder.config.mjs` 包含 Windows 便携版与 Linux AppImage，不能假定已安装协议处理器。
- **Android**：`AndroidManifest.xml` 的 `singleTask` 配合 `MainActivity.kt` 的 `onNewIntent`。Custom Tabs 不共享 WebView profile；`RemoteBridge.kt` 要求当前主框架且来源匹配。专用 URI 不可用于任意导航，切站或进程回收后不得交付旧票据。
