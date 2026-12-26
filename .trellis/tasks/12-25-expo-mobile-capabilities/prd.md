# P3 · Expo 移动端 Android 系统能力完整平替

> 所属总任务：[12-25-expo-mobile](../12-25-expo-mobile/prd.md)
> 现有能力契约基线：[.trellis/spec/guides/native-shell.md](../../spec/guides/native-shell.md)（Android 章节）
> 前置依赖：P2（[12-25-expo-mobile-core-nav-chat](../12-25-expo-mobile-core-nav-chat/prd.md)）

## Goal

完整移植现有 Capacitor Android 客户端的所有系统级原生能力，接通 P2 服务器管理（LAN 权限、切服临时对话清理）与单图预览器（保存相册、系统分享），并为 P4 原生知识库与分享页准备好鉴权打开原文和系统分享能力。

## Requirements

1. **后台生成保活与通知（沿用成熟机制，不做后台 JS 轮询）**：
   - 原样移植 `GenerationKeepAliveService.kt`（API 34+ `FOREGROUND_SERVICE_TYPE_SHORT_SERVICE`，3 分钟窗口、`onTimeout`/`onTaskRemoved` 自停、切回前台/结束/切服即停，静默低优先级渠道 `streaming`），并在 P3 正式向 `chat` 实例注入可选的 `setGenerating` 与 `setTemporaryTopic`（与 `shareLink`/`shareFile`/`saveFile`/`mcpOAuth` 一并注入）。
   - 沿用现有 `window.pikaNative.notify` + `setGenerating`（仅 `chat` 实例放行）：申请 `POST_NOTIFICATIONS`、`replies` 通知渠道、标题 UTF-16 长度校验、不泄露工具参数；**前台静默必须由 Android 原生端按 Activity 前台生命周期判断**（绝不依赖网页 `document.hasFocus()`，因为原生弹层/导航页/设置页会拿走 WebView 焦点导致误判），应用处于前台时无论停留在聊天页、导航页还是设置页一律不发系统通知，仅在后台/锁屏期间推送；点击通知携带 `serverId` + `path`，触发最高优先级直达对应话题（热启动 `onNewIntent` 同理，仅当仍连接同一服务器时跳转）。
2. **Android API 37+ LAN 局域网权限（接入 P2 服务器管理）**：
   - 移植 `isLanHost`（`.local` 及 DNS 解析私网/链路本地/IPv6 ULA，排除公网与 loopback）与 `ACCESS_LOCAL_NETWORK` 权限申请；集成进 P2 添加/编辑与自动连接服务器的健康检查流程，拒绝后展示清晰引导与跳转系统应用详情页入口。
3. **带登录附件与知识库原文下载/打开**：
   - 移植 `PikaHostPlugin.kt` 的 `HEAD` 探测逻辑（带当前 origin Profile Cookie，关闭重定向）；3xx 时取 `Location` 且**严禁转发 Cookie**（哪怕跳回同 URL）。
   - API 37+ 对最终目标做 `isLanHost` 分类：局域网目标走 `downloadLan`（`Accept-Encoding: identity`、校验 `Content-Length`、HTTP 200 才写入 `MediaStore.Downloads` 并用 `IS_PENDING` 原子发布、失败删行）；其余走 `DownloadManager` + 完成广播。
   - 同源 `/api/files/<id>` 与 `/api/assistants/<id>/knowledge/<docId>/file` 打开走单跳带 Cookie 下载到 `cacheDir/open`（启动清理）+ `FileProvider` `ACTION_VIEW`（同时暴露给 P4 原生知识库页复用）；捕获 `a[download]` 走下载路径。
4. **系统分享与生成文件保存（`shareLink` / `shareFile` / `saveFile`）**：
   - `shareLink` 校验 `originOf(url) == connected origin` 后调起系统 `ACTION_SEND text/plain`（同时暴露给 P4 我的分享页复用）。
   - `shareFile` / `saveFile` 通过 `WEB_MESSAGE_ARRAY_BUFFER` 二段协议传输：Android 10+ `saveFile` 写 `MediaStore.Images`（`Pictures/Pika Chat`）或 `MediaStore.Downloads`（`Download/Pika Chat`），MIME 由扩展名推断；Android 8–9 走 SAF `CreateDocument`；`shareFile` 写 `cacheDir/share` + `FileProvider` 分享。
   - **接通 P2 原生单图预览器的「保存相册」与「系统分享」按钮并完成验收**。
5. **MCP OAuth 外部授权（通过 P2 基础 `embed` 容器打开 `/settings/extensions` 验收）**：
   - 实现 `window.pikaNative.mcpOAuth`（`prepare` 返回 `{ kind: "android" }`、`open` 通过 `expo-web-browser` Custom Tabs 打开并监听 `io.github.jasonzzx.pikachat://mcp/oauth/return?ticket=...&requestId=...`、`cancel` 幂等清理）。
   - 新增 `src/app/+native-intent.tsx`（`redirectSystemPath`），对 `io.github.jasonzzx.pikachat://mcp/oauth/return` 返回 `null`，防止 `expo-router` 将授权返回链接当成应用内路由跳到 404 页面。
   - 严禁导出 Pika Cookie、严禁导航 WebView 至 intent URI、严禁向已切换的页面/站点投递晚返回结果。开发期包名 `io.github.jasonzzx.pikachat.dev` 也注册同一 scheme，真机测试 MCP OAuth 时设备上只保留一份应用以免回调进错应用。
6. **临时对话退出清理（`setTemporaryTopic`）**：
   - 持久化至 `SharedPreferences("pika")` `temporary_topic`；在冷启动、P2 切服、删服（清除 Profile 前）、改 URL、**原生退出登录（调用 `POST /api/auth/sign-out` 之前，对齐网页 `signOutAndReset`）**与退出时读取该 Profile Cookie 异步发送 `DELETE <origin>/api/topics/<id>`；切后台（`onStop`）不清理。

## Out of Scope

- 设置中心、助手编辑、原生记忆与知识库页面 UI（归 P4）
- 替换 `native/mobile` 与删除 Capacitor（归 P5）

## Acceptance Criteria

- [ ] 在 API 36 与 API 37 模拟器及实体机验证：LAN 权限两次拒绝 → 设置授权 → 重试 → 冷启动全流程，以及公网连接在 LAN 被拒时不受阻。
- [ ] 验证带登录附件与知识库原文下载/打开（直连带 Profile Cookie、重定向不带 Cookie、跨端口不串 Cookie、API 37 LAN `downloadLan` 字节完整且中断不留残留）。
- [ ] 验证聊天长图/HTML/ZIP 导出以及 P2 原生单图预览器的「保存相册」与「系统分享」（`saveFile` / `shareFile` / `shareLink`）。
- [ ] 验证锁屏/切后台期间 `GenerationKeepAliveService` 保活与 `notify` 完成/审批通知，以及冷/热启动点击通知直达对应话题；验证应用在前台（聊天页/导航页/设置页）收到回复完成时不发系统通知。
- [ ] 通过 P2 基础 `embed` 容器打开 `/settings/extensions` 验证 MCP OAuth（未登录外部浏览器完成授权、主动取消、切服后晚返回均安全处理）及临时对话强杀/切服自动清理。
