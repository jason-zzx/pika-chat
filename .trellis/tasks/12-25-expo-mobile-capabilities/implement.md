# P3 实施计划：Expo 移动端 Android 系统能力完整平替

> 所属子任务：`12-25-expo-mobile-capabilities`
> 需求与验收：[prd.md](prd.md) · 技术设计：[design.md](design.md)

---

## 1. 有序实施清单（按可独立验证提交点拆分）

### 阶段 A · SDK 37 目标配置、Manifest/资源与核心 Kotlin 能力模块（提交点 1）
- [x] 更新 [native/mobile-expo/app.config.ts](../../../native/mobile-expo/app.config.ts)：在 `expo-build-properties` 的 `android` 配置中新增 `targetSdkVersion: 37`（`compileSdk` 默认已为 37）。
- [x] 更新 `native/mobile-expo/modules/pika-webview/android/` 配置与资源：
  - `build.gradle`：添加 `implementation "androidx.browser:browser:1.10.0"` 与 `testImplementation "junit:junit:4.13.2"`；
  - `src/main/AndroidManifest.xml`：声明 `ACCESS_LOCAL_NETWORK`、`POST_NOTIFICATIONS`、`FOREGROUND_SERVICE` 与 `GenerationKeepAliveService`（`android:exported="false"`, `android:foregroundServiceType="shortService"`）；
  - `src/main/res/xml/pika_file_paths.xml` 保持 `camera/`、`share/`、`open/`、`preview/` 映射；
  - 复制单色矢量通知图标 `res/drawable/ic_notification.xml`，新增双语原生字符串 `res/values/strings.xml` 与 `res/values-zh-rCN/strings.xml`（通知渠道/保活文案、打开/分享/保存 Toast 文案）。
- [x] 新增/重构独立 Kotlin 能力文件与 JVM 单元测试：
  - `PikaHttpFetch.kt`（抽离公共单跳 Profile Cookie + 3xx 去 Cookie + `Accept-Encoding: identity` + `Content-Disposition`/扩展名推断 + `Content-Length` 校验 + `deleteRecursively()` 清理缓存目录），删除 `PikaPreviewImage.kt`，剪贴板复制并入 `PikaFileTransfer.copyImage`；
  - `PikaFileTransfer.kt`（`isOpenableFileUrl`、`isDownloadableFileUrl`、`open`、`download`[经 `PikaHttpFetch` 拉取后直接保存]、`shareLink`、`saveBytes`、`shareBytes`、`saveLocalFile`、`share`、`onActivityResult` SAF 处理）；
  - `GenerationKeepAliveService.kt`（`getLaunchIntentForPackage` 构造回主界面 Intent，API 34+ `FOREGROUND_SERVICE_TYPE_SHORT_SERVICE`、`onTimeout`、`onTaskRemoved`）；
  - `PikaNotifications.kt`（渠道创建、一次性 `POST_NOTIFICATIONS` 申请[读 `asked_notif` 布尔键]、`isActivityInForeground` 静默门禁、回复/审批通知发送、原生 `pendingTap` + 仅 `onCreate` 校验写入 `last_launch_notif_id`）；
  - `PikaWebViewPackage.kt`（实现 `expo.modules.core.interfaces.Package`，注册 `ReactActivityLifecycleListener` 在 RN 上下文就绪前捕获 `onCreate` 与 `onNewIntent` 通知）；
  - `PikaLanPermission.kt`（`isNeeded`）；
  - `PikaTemporaryTopic.kt`（`SharedPreferences("pika")` `temporary_topic` 读写与主线程取 Cookie + IO 线程 `DELETE` 清理，返回 `Job?`）；
  - `McpOAuthRequest.kt`（固定 scheme `"io.github.jasonzzx.pikachat"` 校验）+ `McpOAuthRegistry`；
  - 移植纯 JVM 单测 `src/test/java/io/github/jasonzzx/pikawebview/McpOAuthRequestTest.kt`。

### 阶段 B · 接入 `PikaWebView.kt`、`PikaWebViewModule.kt` 与 TS 模块声明（提交点 2）
- [x] 扩展 `PikaWebView.kt`：
  - 新增 `serverId` prop 并同步至 `ChatPage`；
  - `ManagedWebPage.Client` 补齐 `onPageStarted`（取消 OAuth、`chat` 清 `setGenerating(false)`）、`onPageFinished`（`chat` 首次申请 `POST_NOTIFICATIONS`）、`shouldOverrideUrlLoading`（规范 `originOf` 比对 + 非 `auth` 拦截 `isOpenableFileUrl` 走 `PikaFileTransfer.open` + 同源 `/s/*` 外开）；
  - `addWebMessageListener` 先判定 `message.type == WebMessageCompat.TYPE_ARRAY_BUFFER` 处理 `pendingFile` 二段协议；按角色矩阵直接消费 `notify`、`setGenerating`、`setTemporaryTopic`（仅 `chat`）、`shareLink`、`file`（`chat`/`embed`）、`download`、`mcpOAuthPrepare`、`mcpOAuthOpen`、`mcpOAuthCancel`（仅 `embed`）；
  - `ChatPage.close()` 无条件停止生成态、取消 OAuth 并执行 `PikaTemporaryTopic.flush`；`ChatPage.open` 替换属于旧 Activity 的页面；新增 `ChatPage.flushCookies()`。
- [x] 扩展 `PikaWebViewModule.kt`：
  - 生命周期完善：`OnCreate`（用 `deleteRecursively()` 清 `camera`/`preview`/`open`/`share`/`download` 缓存、建通知渠道、主线程清理遗留临时对话）、`OnActivityEntersForeground`（标记前台、停保活、触发 `McpOAuthRegistry.onCustomTabReturn()`）、`OnActivityEntersBackground`（标记后台、刷 Cookie、若生成中且非配置变更/非退出则启保活）、`OnActivityDestroys`（取消文件选择、关闭 `ChatPage`）、`OnNewIntent`（`ACTION_VIEW` 转 MCP OAuth 回调，其余发送 `onNotificationTap` 空提醒）、`OnActivityResult`（串联 `PikaFileChooser` 与 `PikaFileTransfer`）；`clearProfile` **绝不**调用 `PikaTemporaryTopic.flush`；
  - 暴露原生方法与事件：`Events("onNotificationTap")`、`isWebViewSupported()`（同步）、`takePendingNotification()`、`needsLanPermission(host)`、`flushTemporaryTopic()`、`saveLocalFile(filePath)`、`shareLocalFile(filePath)`；
  - `View(PikaWebView::class)` 新增 `Prop("serverId")`。
- [x] 更新 `native/mobile-expo/modules/pika-webview/index.ts` TypeScript 接口与事件类型声明。

### 阶段 C · JS 桥接脚本、冷启动通知优先级与 `+native-intent.tsx`（提交点 3）
- [x] 更新 [native/mobile-expo/src/lib/bridge-script.ts](../../../native/mobile-expo/src/lib/bridge-script.ts) 及 [bridge-script.test.ts](../../../native/mobile-expo/src/lib/bridge-script.test.ts)：
  - 按角色矩阵注入 `setGenerating`、`setTemporaryTopic`（`chat`）、`shareLink`、`shareFile`、`saveFile`（`chat`/`embed`）、`mcpOAuth`（仅 `embed`）；
  - 仅对 `embed` 处理 `mcpOAuthResult` 回包 Promise 映射，并注入 `a[download]` 捕获监听（匹配同源 `/api/files/<id>`）。
- [x] 新增 [native/mobile-expo/src/app/+native-intent.tsx](../../../native/mobile-expo/src/app/+native-intent.tsx)：内联 `redirectSystemPath` 拦截 `io.github.jasonzzx.pikachat://mcp/oauth/return` 返回 `null`。
- [x] 更新 [native/mobile-expo/src/lib/cold-start.ts](../../../native/mobile-expo/src/lib/cold-start.ts) 及 [cold-start.test.ts](../../../native/mobile-expo/src/lib/cold-start.test.ts)：`notificationTarget`（`serverId` 匹配）优先级最高，其次是登录回传的 `explicitPath`；新增 `assistantIdOfPath`。

### 阶段 D · 服务器管理（WebView 检查 + LAN 权限）、临时对话退出清理、通知直达与单图预览保存/分享（提交点 4）
- [x] 更新 [native/mobile-expo/src/i18n/index.ts](../../../native/mobile-expo/src/i18n/index.ts) 与 [src/components/Icons.tsx](../../../native/mobile-expo/src/components/Icons.tsx)：补齐 WebView 过旧、LAN 拒绝/打开设置、单图保存/分享双语文案及 `DownloadIcon`、`ShareIcon`。
- [x] 更新 [native/mobile-expo/src/features/servers/ServerScreens.tsx](../../../native/mobile-expo/src/features/servers/ServerScreens.tsx)：
  - `ServerFormScreen` 在健康检查前调 `ensureLanPermission`（带提交序号防过期检查），新增 `lan-denied` 态（展示引导 +「重试」+「前往系统设置」，不显示「仍然保存」）；
  - `ConnectingScreen` 新增 `mode: "lan-denied"` 及「前往系统设置」按钮。
- [x] 更新 [native/mobile-expo/src/app/index.tsx](../../../native/mobile-expo/src/app/index.tsx)：
  - `connectToServer` 最先检查 `isWebViewSupported()`（失败显示更新 WebView 提示），再调 `ensureLanPermission`，拒绝时进入 `lan-denied` 阶段；
  - `PikaWebView`（`chat`）传入 `serverId={phase.server.id}`；
  - 通知接入：先订阅 `onNotificationTap` 提醒事件，再在启动时和每次收到提醒事件时调用 `takePendingNotification()` 原子拉取（工作区同服立跳、异服丢弃，其他阶段一律暂存 `pendingNotificationRef`）；`enterWorkspace` **无论服务器是否匹配一律清空 `pendingNotificationRef`**，匹配时优先于登录回传的 `explicitPath`；
  - `handleSignOut` 在调用 `signOutServer` 前 `await PikaWebViewModule.flushTemporaryTopic()`。
- [x] 更新 [native/mobile-expo/src/features/sheets/ImagePreviewOverlay.tsx](../../../native/mobile-expo/src/features/sheets/ImagePreviewOverlay.tsx)：接通 `saveLocalFile`（保存）与 `shareLocalFile`（分享），升级底部操作条为 4 键自适应紧凑图标+文案布局（≥ `48×48dp` 热区）。

### 阶段 E · 全量自动化验证与真机/模拟器关门验收（提交点 5）
- [x] 执行全部自动化校验（TypeScript、Vitest、Prebuild、Gradle JUnit 单测与 Debug / Release 编译）。
- [x] 按下方验收矩阵在 API 36 / API 37 模拟器逐项验证并记录结果（见第 5 节）。

---

## 2. 自动化验证命令

```bash
# Expo TypeScript 与 Vitest 单测
pnpm --dir native/mobile-expo typecheck
pnpm --dir native/mobile-expo test

# 重新生成 Android 工程（应用 targetSdkVersion=37 与模块 Manifest 合并）
pnpm --dir native/mobile-expo run prebuild -- --clean

# Kotlin 模块 JUnit 单测 + Android Debug & Release 包构建（API 37 LAN 权限验收须用 Release 包）
cd native/mobile-expo/android && ./gradlew :pika-webview:testDebugUnitTest assembleDebug assembleRelease
```

> 说明：本阶段不修改 `src/` 或 `native/desktop/`，提交前用 `git status` 确认无越界改动。

---

## 3. 真机 / 模拟器关门验收矩阵（P3 必测）

1. **WebView 能力门禁与 LAN 权限（API 36 + API 37 `pika-api37qpr2` 模拟器及实体机）**：
   - 验证 `isWebViewSupported()` 异常路径展示「更新 Android System WebView」提示而不卡在连接中；
   - **API 37 须使用 `assembleRelease` 包在 `pika-api37qpr2` 上验收**（Debug 包在 JS 加载前会因 Metro 触发系统自动弹权限，且 `pika-api37` 系统服务会崩溃；Release 包使用调试密钥签名且允许 HTTP）：
     - 首次添加局域网服务器（如 `192.168.x.x` 或 `.local`）：弹出「附近的设备」权限弹窗；
     - 连续两次拒绝 → 页面停在 `lan-denied`（无「仍然保存」），点「前往系统设置」手动开启权限 → 返回点「重试」直接连通 → 强杀冷启动直接自动连接不再弹窗；
     - LAN 权限被拒状态下添加/连接公网服务器 → 无权限弹窗直接连通；
   - API 36 连接局域网服务器 → 无 LAN 权限弹窗直接连通。
2. **附件与知识库原文打开/下载**：
   - 聊天消息与 `/settings/files` 点击非图片附件打开原文（`ACTION_VIEW`）；聊天知识库引用卡片点击「打开原文」（`/api/assistants/<id>/knowledge/<docId>/file`）；
   - 在 `/settings/files` 打开图片预览点击下载（`a[download]`），确认 API 36 与 API 37（含局域网与 gzip 服务端）均经应用内拉取直接保存至 `Pictures/Pika Chat` 且字节完整；测试无扩展名图片也能自动补齐扩展名存入相册；
   - 核对网络抓包/日志：直连仅带本 origin Profile Cookie、3xx 重定向绝不带 Cookie、同主机不同端口不串 Cookie；断网/中断不留临时文件或 `IS_PENDING` 残留行。
3. **分享、保存与单图预览**：
   - 聊天分享链接（`shareLink`）、导出长图/HTML/ZIP（`saveFile`/`shareFile`）、`/settings/extensions` 导出技能 ZIP（`saveFile`）；
   - 打开聊天单图全屏预览，验证「复制」「编辑此图」「保存」「分享」4 按钮在竖屏窄屏与横屏布局正常，保存入 `Pictures/Pika Chat`（含无扩展名图片测试），分享给其他应用携带正确文件名与扩展名。
4. **后台保活、通知、点击直达与防重放/防丢失**：
   - 长回复切后台/锁屏启动静默 `streaming` 保活通知；完成后弹 `replies` 通知并停保活；MCP 待审批切后台收到通用文案审批通知且不泄露参数；
   - 冷启动与热启动点击通知直达对应话题（切服后旧通知不误跳，且 `enterWorkspace` 已清空待处理项，后续再切回旧服也不会滞后跳转）；
   - **边界场景 ①（防热切后重放旧冷启动通知）**：点击通知 A 冷启动 → 应用内热点击通知 B → 模拟系统回收后台进程后从桌面图标重开，确认不会被旧通知 A 拉回；
   - **边界场景 ②（防进程回收后丢新通知）**：进程被系统回收但任务仍在 Recents 时点击新通知 C，确认启动后准确直达 C 不丢失；
   - **边界场景 ③（防未进工作区时丢点击）**：停在连接失败页或登录页时点击当前服务器的通知，确认重试成功或登录后直达对应话题；
   - 应用在前台（聊天页/导航页/搜索页/设置页/原生弹层）收到回复完成或审批提醒时**绝不发系统通知**。
5. **MCP OAuth 与临时对话清理**：
   - 通过 P2 基础 `embed` 容器进入 `/settings/extensions` 发起 MCP OAuth（测试前先卸载设备上的旧版正式包 `io.github.jasonzzx.pikachat`；测试用授权服务须为 https 或经 `adb reverse` 的回环地址，服务端拒绝登记明文 HTTP 局域网地址）：外部浏览器未登录完成授权回落无 404；按返回键取消安全恢复；切服或关页后晚返回静默丢弃；
   - 开启临时对话发送消息：切后台保活不删；**删除另一台非当前服务器时当前临时对话不被误删**；切服、删活跃服、改活跃服 origin、原生退出登录及强杀重开均确认服务端收到 `DELETE /api/topics/<id>`。

---

## 4. 高风险文件与回退点

- **高风险文件**：
  - [native/mobile-expo/app.config.ts](../../../native/mobile-expo/app.config.ts)（`targetSdkVersion = 37`）
  - `native/mobile-expo/modules/pika-webview/android/.../PikaWebView.kt`、`PikaWebViewModule.kt`、`PikaHttpFetch.kt`、`PikaFileTransfer.kt`
  - [native/mobile-expo/src/lib/bridge-script.ts](../../../native/mobile-expo/src/lib/bridge-script.ts)
  - [native/mobile-expo/src/app/index.tsx](../../../native/mobile-expo/src/app/index.tsx)
- **回退点**：全部改动限定在 `native/mobile-expo/` 并行目录内，按提交点 A–D 均可独立回退。

---

## 5. 验收记录（2026-12-26）

对真实 Pika 服务端与真实网页执行，全部通过。API 36 用 Debug 包，API 37（`pika-api37qpr2`）用 Release 包。

| 范围 | 环境 | 说明 |
| --- | --- | --- |
| 第 1 项 WebView 检查与 LAN 权限 | API 36、API 37 | 权限在系统设置中手动授予；LAN 被拒时连公网域名不弹权限。WebView 过旧提示用临时改条件的构建验证 |
| 第 2 项 打开与下载 | API 36；API 37 仅 gzip 下载 | 下载文件 SHA-256 与原文件一致；代理日志确认只有首个请求带 Cookie；中断不留文件或媒体库条目 |
| 第 3 项 保存、分享与预览 | API 36 | Android 8–9 的系统文件选择器保存用临时改条件的构建验证 |
| 第 4 项 保活与通知 | API 36 | 含三项边界、3 分钟超时、划掉任务与锁屏 |
| 第 5 项 OAuth 与临时对话 | API 36 | OAuth 用本地模拟授权服务；临时对话在服务端数据库确认已删除 |

**未测**：10 分钟 OAuth 超时；中文系统上的文案；`.local` 与 IPv6 地址；API 37 上的通知、保活、OAuth、临时对话，以及用应用打开文件。

**移到 P5**：AC1、AC2 中真实公网服务端的连接与下载。公网上的服务端还没有 `mobileApi`，客户端会拦下，发布新版服务端后才能测；下载代码与局域网相同。

**用户手机实测通过**：打开附件，在「设置 → 文件」下载图片，预览里的复制、保存与分享，后台通知与点击跳转。

**精简后复测**（API 37，Release 包，模拟服务端）：LAN 权限的申请、拒绝与「前往系统设置」；没有可用应用时由系统选择器提示。

**验收后又改动、只过了构建和自动化检查**：`.local.` 尾点地址的权限判断、保活服务的服务类型改由 `ServiceCompat` 按系统版本处理。

**留给实体机**：厂商省电策略下的保活与通知、真实 Android 8/9 与旧版 WebView、真实 Wi-Fi 上的 `.local` 服务器、Android 17 真机的「附近的设备」权限、分享到常用应用、真实 https OAuth 授权。
