# P3 技术设计：Expo 移动端 Android 系统能力完整平替

> 所属子任务：`12-25-expo-mobile-capabilities`
> 需求与验收：[prd.md](prd.md) · 总任务设计：[../12-25-expo-mobile/design.md](../12-25-expo-mobile/design.md) · 既有 Android 契约：[native-shell.md](../../spec/guides/native-shell.md)

---

## 1. 架构总览与零 Web 改动边界

P3 全部改动严格收敛在 `native/mobile-expo/`（含 `app.config.ts`、`modules/pika-webview/` 与 `src/`），不修改 `src/` Web/服务端、`native/desktop/` 或现役 `native/mobile/`：

```
native/mobile-expo/
├── app.config.ts                          # expo-build-properties: targetSdkVersion=37 (compileSdk 默认即 37)
├── modules/pika-webview/
│   ├── index.ts                           # NativeModule<PikaWebViewModuleEvents> + P3 方法/事件类型
│   └── android/
│       ├── build.gradle                   # + androidx.browser:browser:1.10.0, testImplementation junit:4.13.2
│       └── src/main/
│           ├── AndroidManifest.xml        # + ACCESS_LOCAL_NETWORK, POST_NOTIFICATIONS, FOREGROUND_SERVICE, GenerationKeepAliveService
│           ├── res/
│           │   ├── drawable/ic_notification.xml
│           │   ├── values/strings.xml     # 英文通知/打开/分享/保存文案（统一 pika_ 前缀，避免与其他库重名）
│           │   └── values-zh-rCN/strings.xml
│           └── java/io/github/jasonzzx/pikawebview/
│               ├── PikaWebViewPackage.kt  # Expo Package + ReactActivityLifecycleListener (在 RN 就绪前接管 onCreate / onNewIntent 通知)
│               ├── PikaWebViewModule.kt   # 生命周期接线 + isWebViewSupported / takePendingNotification / LAN / 临时对话 / 本地保存分享
│               ├── PikaWebView.kt         # ManagedWebPage: onPageStarted; ChatPage: serverId, 每个 origin + Activity 一个; 受鉴权文件 open 拦截, ARRAY_BUFFER 二段协议, embed download & MCP OAuth, 角色过滤
│               ├── PikaHttpFetch.kt       # 统一应用内受鉴权 HTTP 拉取（图片预览 / open / download 共用，单跳 Cookie + 3xx 去 Cookie + Accept-Encoding: identity + Content-Length 校验 + deleteRecursively 清缓存）
│               ├── PikaFileTransfer.kt    # open (ACTION_VIEW)、download (PikaHttpFetch -> MediaStore/SAF)、shareLink、saveBytes/shareBytes/saveLocalFile/share、copyImage（原 PikaPreviewImage.kt 并入后删除）
│               ├── GenerationKeepAliveService.kt  # 前台短时保活服务 (shortService)
│               ├── PikaNotifications.kt   # 渠道、一次性 POST_NOTIFICATIONS 申请、前台静默、通知发送、原生 pendingTap + onCreate-only last_launch_notif_id 去重
│               ├── PikaLanPermission.kt   # isLanHost (DNS)、API 37+ ACCESS_LOCAL_NETWORK 检查
│               ├── McpOAuthRequest.kt     # 固定 scheme 校验 (io.github.jasonzzx.pikachat) + McpOAuthRegistry
│               └── PikaTemporaryTopic.kt  # SharedPreferences("pika") temporary_topic 持久化与主线程取 Cookie + DELETE 清理
│       └── src/test/java/io/github/jasonzzx/pikawebview/
│           └── McpOAuthRequestTest.kt     # 纯 JVM JUnit 单测（从 native/mobile 移植）
└── src/
    ├── app/+native-intent.tsx             # 内联 redirectSystemPath 拦截 MCP OAuth 回调返回 null
    ├── app/index.tsx                      # isWebViewSupported 检查、先监听再拉取通知（enterWorkspace 无条件清空 pendingNotificationRef）、LAN 权限、退出登录前等待临时对话清理、传递 serverId
    ├── features/servers/ServerScreens.tsx # ServerFormScreen & ConnectingScreen 增加 lan-denied 态与系统设置入口
    ├── features/sheets/ImagePreviewOverlay.tsx  # 接通「保存」与「分享」及 4 键自适应窄屏布局
    ├── components/Icons.tsx               # 新增 DownloadIcon、ShareIcon
    ├── i18n/index.ts                      # 补齐 WebView 过旧、LAN 拒绝、图片保存/分享双语文案
    └── lib/
        ├── bridge-script.ts               # 注入 P3 能力（按角色矩阵）、a[download] 捕获、embed mcpOAuth Promise 通道
        └── cold-start.ts                  # resolveColdStartPath 增加最高优先级 notificationTarget
```

**关键设计决策**：
1. **统一应用内 HTTP 拉取替代 `DownloadManager` / `HEAD` / `downloadLan`**：全站指向 `/api/files/<id>` 的 `a[download]` 仅存在于 `/settings/files` 的 `ImagePreviewDialog`，知识库原文仅支持打开。使用应用自身的 `PikaHttpFetch`（与 `PikaPreviewImage`、`open` 共用）流式下载到缓存后在同一线程保存到 MediaStore/SAF，天然复用应用已获取的 API 37 `ACCESS_LOCAL_NETWORK` 权限，彻底省去 `HEAD`、`DownloadManager`、广播接收器与 `downloadLan` 分支。
2. **MCP OAuth 留在 Kotlin `CustomTabsIntent` + `JavaScriptReplyProxy`（仅 `embed`）**：零新增 npm 依赖，`ticket` 不经过 RN JS 桥；仅 `role="embed"` 注入并放行，依托 `EphemeralPage` 在 `onPageStarted` / `close()`（视图释放必经）/ `OnActivityEntersForeground` 必然取消授权的特性，无需额外 `isOAuthView()` 检查。
3. **WebView 特性统一前置门禁**：`isWebViewSupported()` 一次检查 `WEB_MESSAGE_LISTENER && DOCUMENT_START_SCRIPT && MULTI_PROFILE && WEB_MESSAGE_ARRAY_BUFFER`（最后一项的最低 WebView 版本要求早于 `MULTI_PROFILE`，不会额外抬高门槛），既解决旧 WebView 写 Cookie 卡死问题，也省去 `supportsArrayBuffer` 条件注入分支。
4. **不在 P3 预建 P4 未消费的 JS 导出**：`PikaFileTransfer.open` 与 `shareLink` 在 Kotlin 层供 WebView 使用；向 JS 暴露 `openAuthenticatedFile` / `shareLink` 留待 P4 原生知识库与我的分享页实现时再加。

---

## 2. WebView 角色注入矩阵与过滤规则

| `window.pikaNative` 成员 / 监听 | `role="chat"` | `role="embed"` | `role="auth"` | Kotlin 消息放行策略 |
| --- | :---: | :---: | :---: | --- |
| 基础必需方法（`serverName` / `appVersion` / `connectedSince` / `notify` / `showServerMenu` / `openServers` / `navigation`） | 注入 | 注入 | 注入 | `notify` 仅放行 `chat`，非 `chat` 静默丢弃 |
| `setGenerating`、`setTemporaryTopic` | 注入 | 省略 | 省略 | 仅放行 `chat`，非 `chat` 静默丢弃（双重保险） |
| `shareLink`、`shareFile`、`saveFile` | 注入 | 注入 | 省略 | 放行 `chat` 与 `embed`（`shareLink` 须同源校验；文件走 `TYPE_ARRAY_BUFFER` 二段协议） |
| `mcpOAuth`（`prepare`/`open`/`cancel`） | 省略 | 注入 | 省略 | 仅放行 `embed`（原帧 `JavaScriptReplyProxy`） |
| 受鉴权文件 `open` 拦截（`shouldOverrideUrlLoading`） | 启用 | 启用 | 关闭 | 放行 `chat` 与 `embed`（`/api/files/<id>` 与 `/api/assistants/<id>/knowledge/<docId>/file`） |
| `a[download]` 捕获监听（`/api/files/<id>`） | 省略 | 启用 | 省略 | 仅放行 `embed`（`/settings/files` 图片预览下载；不设 `setDownloadListener`） |
| `window.pikaNative.mobile` & 4 条件右滑放行 | 注入 | 省略 | 省略 | 仅放行 `chat` |

---

## 3. 六大系统能力详细设计

### 3.1 后台生成保活、通知、点击直达与防重放（`GenerationKeepAliveService.kt` + `PikaNotifications.kt`）

1. **Activity 前台状态与生成态（`PikaRuntimeState`，仅 UI 线程读写）**：
   - `isActivityInForeground: Boolean = true`：
     - `OnActivityEntersForeground` → `true`，停 `GenerationKeepAliveService`，触发 `McpOAuthRegistry.onCustomTabReturn()`；
     - `OnActivityEntersBackground` → `false`，调用 `ChatPage.flushCookies()`；若 `isGenerating && !activity.isChangingConfigurations && !activity.isFinishing`，调用 `GenerationKeepAliveService.start(activity)`。
     - Compose `ModalBottomSheet` / `AlertDialog` 在同一 Activity 内不会触发 `onPause`，前台判断天然准确；不依赖网页 `document.hasFocus()`（原生弹层与导航页会夺走 WebView 焦点）。
   - `isGenerating: Boolean = false`：仅 `role == "chat"` 可更新；置 `false`、`ChatPage` `onPageStarted` 与 `ChatPage.close()` 均停服并归零。
   - **Activity 重建不会触发 `OnActivityDestroys`**：改显示大小、字体或语言时，React Native 先收到新 Activity，随后忽略旧 Activity 的销毁。因此 `ChatPage.open` 只复用 `origin` 与 `activity` 都相同的页面，否则先 `close()` 旧页（停保活、清临时对话）再新建。
2. **`GenerationKeepAliveService` 与包名无关 Launch Intent**：
   - Manifest 声明 `foregroundServiceType="shortService"`，启动时传 `FOREGROUND_SERVICE_TYPE_SHORT_SERVICE`（API 34 以下由 `ServiceCompat` 去掉）；系统窗口为 3 分钟，`onTimeout` 与 `onTaskRemoved` 自停；使用 `streaming` 渠道；
   - `startForegroundService` 与 `startForeground` 之间停服会被系统判为崩溃，因此用 `isRequested`（是否仍需要）与 `isPromoted`（是否已调 `startForeground`）两个标志：未提升时 `stop()` 只清 `isRequested`，由 `onStartCommand` 提升后自停；
   - 经 `packageManager.getLaunchIntentForPackage(packageName)` 取 `component`，构造 `Intent(Intent.ACTION_MAIN).setComponent(component).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)`，兼容 `.dev` 与正式包名。
3. **`POST_NOTIFICATIONS` 与通知发送**：
   - `OnCreate` 创建 `replies`（`IMPORTANCE_DEFAULT`）与 `streaming`（`IMPORTANCE_LOW`, `setShowBadge(false)`）渠道，渠道名本地化，图标复用旧版单色矢量 `ic_notification.xml`；
   - `ChatPage` 在页面仍挂着视图的 `onPageFinished` 中，于 API 33+ 读取 `SharedPreferences("pika").getBoolean("asked_notif", false)`（布尔键，直接用 `PikaPrefs.prefs()`），未问过则置 `true` 并通过 `appContext.permissions.askForPermissions(..., Manifest.permission.POST_NOTIFICATIONS)` 发起一次申请；
   - 发送门禁：`ChatPage.handleNotify` 校验 `title.length <= 200`、`body.length <= 500`、`path` 以 `/` 开头且 `<= 2048`；`PikaNotifications.postReply` 校验 `!isActivityInForeground`（未授权时系统自行忽略，不另判断）；
   - 每次通知沿用旧实现以 `System.currentTimeMillis().toInt()` 生成整型 `id`（跨进程重启仍不重复），同时用作通知 ID、`PendingIntent` 的 requestCode 与去重 ID；`id`、`serverId`、`path` 分别写入 `EXTRA_NOTIF_ID`、`EXTRA_SERVER_ID`、`EXTRA_PATH`。
4. **冷/热通知接收、去重与拉取模型（`PikaWebViewPackage` + `PikaNotifications`）**：
   - 新增 `PikaWebViewPackage.kt`（实现 `expo.modules.core.interfaces.Package`，由 Expo autolinking 按 `*Package.kt` 自动扫描发现，无需修改 `expo-module.config.json` 或 `MainActivity.kt`），返回 `ReactActivityLifecycleListener`：
     - `onCreate(activity, _)`: 对启动 Intent 调用 `PikaNotifications.onLaunchIntent(activity)`——校验合法 `(serverId, path)`；**仅在此处把 `EXTRA_NOTIF_ID` 与 `SharedPreferences("pika")` 的整型键 `last_launch_notif_id` 比对**（直接 `getInt`/`putInt`，不走 `PikaPrefs` 的字符串读写），若相同则忽略，不同则持久化该 ID 并写入原生待处理项 `pendingTap`；
     - `onNewIntent(intent)`: 若为合法通知 Intent（MCP OAuth 回调不带通知 extras，仍由 `PikaWebViewModule.OnNewIntent` 处理），**不比对也不写 `last_launch_notif_id`**（`onNewIntent` 必为真实点击，且在进程被回收但任务仍在时先于 React Native JS 上下文触发），直接覆盖 `pendingTap`，返回 `true`。
   - `PikaWebViewModule`：
     - `OnNewIntent` 按 action 分流：`ACTION_VIEW` 交给 MCP OAuth，其余直接 `sendEvent("onNotificationTap")` 作空提醒。Expo 先执行 `ReactActivityLifecycleListener` 再派发模块 `OnNewIntent`，此时 `pendingTap` 已写入；React Native 未就绪时事件不会发出，由 JS 启动时的首次拉取兜底，因此无需注册观察者；
     - 暴露 `AsyncFunction("takePendingNotification")`：原子取出并清空 `pendingTap`，返回 `{ serverId, path } | null`。
   - `src/app/index.tsx`：
     - **先注册 `onNotificationTap` 监听，再立即拉取一次**；启动时与每次收到提醒时走同一处理：`takePendingNotification()` 返回非 `null` 后按 `phaseRef.current` 判断——`workspace` 且 `serverId` 匹配则先应答仍打开的弹层请求（`rpcResult: null` / `toolsSheetClosed`，否则网页端单飞锁会拦住之后所有弹层），再关闭所有覆盖层与 Hub 并 `navigateChat(path)`；Hub 关闭时一并收起自身弹层；`workspace` 但不匹配则丢弃；其他任何阶段（启动、连接中、连接失败、登录等）一律覆盖写入 `pendingNotificationRef`；
     - `enterWorkspace` **无论当前服务器是否匹配一律清空 `pendingNotificationRef.current`**。`resolveColdStartPath` 统一决定优先级：`serverId` 匹配的通知 > 登录回传的 `explicitPath`（非 `/`）> 30 分钟内原话题 > 上次助手 > `/`；`selectedAssistantId` 取 `assistantIdOfPath(initialPath)`。

### 3.2 WebView 能力检查与 API 37+ LAN 权限（`PikaLanPermission.kt` + 服务器管理）

1. **SDK 与 Manifest**：
   - `app.config.ts` `expo-build-properties` android 块仅新增 `targetSdkVersion: 37`（`compileSdk` 默认 37）；
   - `modules/pika-webview/android/src/main/AndroidManifest.xml` 声明 `ACCESS_LOCAL_NETWORK`、`POST_NOTIFICATIONS`、`FOREGROUND_SERVICE` 与 `GenerationKeepAliveService`。
2. **Kotlin 接口**：
   - `Function("isWebViewSupported")`（同步）：检查 `WEB_MESSAGE_LISTENER && DOCUMENT_START_SCRIPT && MULTI_PROFILE && WEB_MESSAGE_ARRAY_BUFFER`；
   - `isLanHost(host: String): Boolean`：`.local` 直接视为局域网，其余解析 DNS 后按站点本地、链路本地与 IPv6 ULA 判断（先去掉尾点，`new URL().hostname` 会保留它；大小写已由 URL 规范化，IPv6 方括号由 Android 解析时去除）；
   - `AsyncFunction("needsLanPermission") Coroutine { host: String -> ... }`（API < 37 或已授权返回 `false`，否则 `Dispatchers.IO` 调 `isLanHost`）。
3. **JS 接入与竞态防护**：
   - `src/lib/lan-permission.ts` 的 `ensureLanPermission(serverUrl)`：`needsLanPermission` 为真时调 React Native 自带的 `PermissionsAndroid.request`，返回是否可以继续；「前往系统设置」用 `Linking.openSettings()`；
   - `connectToServer` 入口最先检查 `PikaWebViewModule.isWebViewSupported()`，不支持直接置 `{ kind: "failed", server, detail: t.servers.webviewUnsupported }`；随后调 `ensureLanPermission`（`await` 后校验 `seq === connectSeqRef.current`），拒绝置 `{ kind: "lan-denied", server }`；
   - `ServerFormScreen` 在健康检查前调 `ensureLanPermission`（`submitSeqRef` 在提交、改地址与离开时递增，过期的权限与健康检查结果一律丢弃），拒绝置 `{ kind: "lan-denied" }`（显示引导 +「重试」+「前往系统设置」，**不显示「仍然保存」**）；`ConnectingScreen` 同步支持 `mode: "lan-denied"`。

### 3.3 统一应用内 HTTP 拉取、打开原文与下载保存（`PikaHttpFetch.kt` + `PikaFileTransfer.kt`）

1. **共享拉取工具 `PikaHttpFetch.kt`**（取代已删除的 `PikaPreviewImage.kt` 中的网络代码）：
   - `originOf(uri: Uri)`：小写 scheme/host、折叠默认端口（80/443）；
   - 文件名取响应头 RFC 5987 `filename*=UTF-8''...`（服务端始终发送，并经 S3 重定向带回），缺失时用 `fallbackName`；`sanitizeFileName` 替换非法/控制字符、去前导 `.`、空串回退 `"file"`，主名截到 200 字节（文件系统上限 255 字节，约 85 个汉字）；
   - `downloadToCache(context, origin, rawUrl, cacheSubDir, fallbackName, profileCookie): FetchedFile`：
     - `instanceFollowRedirects = false`，显式设置 `Accept-Encoding: identity`（确保 `Content-Length` 与落盘字节数可直接核验，不被透明解压抹去），最多跟随 5 跳 3xx；**仅 `hop == 0 && originOf(currentUrl) == origin` 时附带 `Cookie`**，重定向后绝不带 Cookie；
     - 仅接受 `HTTP_OK`（200）；
     - 流式写入 `cacheDir/<cacheSubDir>/<uuid>/<fileName>`（仅 `image/*` 用 `completeFileName` 按 `Content-Type` 补扩展名，`main.vue` 之类保持原名），核验 `contentLengthLong < 0 || copied == contentLengthLong`，任何异常立刻 `deleteRecursively()` 删除临时目录；
     - 提供 `clearCacheDir(context, cacheSubDir)` 使用 `File(context.cacheDir, cacheSubDir).deleteRecursively()`（修复原 `PikaPreviewImage.clearCache` 中 `delete()` 删不掉非空 `<uuid>/` 子目录的问题）；
     - 返回 `FetchedFile(file, mimeType)`，文件名即 `file.name`。
2. **受鉴权路径判定与触发**：
   - `isOpenableFileUrl(origin, uri)`：同源且 `pathSegments` 匹配 `["api", "files", id]` 或 `["api", "assistants", aid, "knowledge", docId, "file"]`；
   - `isDownloadableFileUrl(origin, uri)`：同源且 `pathSegments` 匹配 `["api", "files", id]`；
   - `shouldOverrideUrlLoading`（非 `auth`）：命中 `isOpenableFileUrl` 时主线程读 Profile Cookie，IO 线程调 `PikaHttpFetch.downloadToCache(..., "open", ...)`，用 `FileProvider` 构造 `ACTION_VIEW`，调 `Intent.createChooser` 打开（没有可用应用时由系统选择器提示）；
   - 仅 `role="embed"` 注入脚本捕获 `a[download]`（不再设置 `setDownloadListener`）：命中 `isDownloadableFileUrl` 时主线程读 Profile Cookie，IO 线程调 `PikaHttpFetch.downloadToCache(..., "download", ...)` 后在同一线程直接保存并清理临时下载目录（不能调用异步的 `saveLocalFile`，否则目录会先被删掉；API 37+ 局域网天然有效）。

### 3.4 系统分享、文件保存与单图预览接通（`PikaFileTransfer.kt` + `ImagePreviewOverlay.tsx`）

1. **缺失扩展名自动补全**：
   - `completeFileName(name, extension)`：仅当现有扩展名不被 `MimeTypeMap` 识别、且给定扩展名可识别时才追加，避免产生 `Cargo.toml.toml`；
   - 无扩展名图片（如 `filename="image"` + `Content-Type: image/png`）因此在缓存时就是 `image.png`，保存时进入 `Pictures/Pika Chat`，不会误存到 `Download/Pika Chat`。
2. **保存与分享管线**：
   - `shareLink(activity, title, url)`：校验 `title.length <= 500`、`url.length <= 2048`、`originOf(url) == origin`，发起 `ACTION_SEND text/plain`；
   - `saveBytes(name, mimeType, bytes)` / `saveLocalFile(file)`（文件名取缓存文件名）：
     - API 29+（Android 10+）：`saveToMediaStore` 按补全扩展名后的 MIME（仅由清理后的文件名扩展名推断）路由 `image/*` → `MediaStore.Images.Media`（`Pictures/Pika Chat`）、其余 → `MediaStore.Downloads`（`Download/Pika Chat`），`IS_PENDING = 1 → 流式写入 → 0`（失败删行），弹本地化 Toast；
     - API 26–28（Android 8–9）：写入/拷贝至 `cacheDir/share/<uuid>/<name>`，记入 `pendingSave` 并调用 `activity.startActivityForResult(ACTION_CREATE_DOCUMENT, REQ_SAVE_DOCUMENT = 47004)`，在 `OnActivityResult` 中于 IO 线程写入所选 URI 并弹 Toast；
   - `shareBytes` 写入 `cacheDir/share/<uuid>/<name>` 后调用 `share(file)`；单图预览直接 `share` 预览缓存文件，不再拷贝（`OnCreate` 清理 `cacheDir/open`、`cacheDir/share`、`cacheDir/download`）；`share` 经 `FileProvider` 调起 `ACTION_SEND` + `EXTRA_STREAM` + `FLAG_GRANT_READ_URI_PERMISSION`。
   - Web 二段 `ArrayBuffer` 协议：复用 `ManagedWebPage` 现有的 `pikaNativeHost` 监听器（JSON 头 + 紧随其后的 `ArrayBuffer`），**先检查 `message.type == WebMessageCompat.TYPE_ARRAY_BUFFER` 再读 `message.data`**，单槽 `pendingFile` 配对消费。监听器在 UI 线程按发送顺序执行，不校验头字段：两条消息由注入脚本连续发出。
3. **P2 `ImagePreviewOverlay.tsx`**：
   - 新增 `DownloadIcon` 与 `ShareIcon`；底部 `actionPill` 升级为自适应 4 键（图标 `20dp` 在上、短文案 `12sp` 在下，每键 `minWidth: 64dp`, `minHeight: 52dp`）：`复制`、`编辑此图`（仅 `canEdit`）、`保存`（`saveLocalFile`）、`分享`（`shareLocalFile`）。

### 3.5 MCP OAuth 外部授权与 `+native-intent.tsx`

1. **`McpOAuthRequest.kt` + `McpOAuthRegistry`（仅 `role="embed"`）**：
   - `CALLBACK_SCHEME = "io.github.jasonzzx.pikachat"`（固定常量，不读 `BuildConfig.APPLICATION_ID`，因为服务端回调地址不随 `.dev` 包名变化；使用 `java.net.URI` 保持纯 JVM 可测）；
   - `ManagedWebPage` 仅当 `role == "embed"` 受理 `mcpOAuthPrepare` / `mcpOAuthOpen` / `mcpOAuthCancel`；全部状态（`page`、`frame`、`request`、`call`、10 分钟超时）在单例 `McpOAuthRegistry` 中，同一时间只有一个授权：
     - `prepare(page, frame, call)`：取消先前授权，绑定页面与 `JavaScriptReplyProxy` 并启动超时，回复 `{ type: "mcpOAuthResult", call, result: { kind: "android" }, failed: false }`；
     - `open(activity, frame, json)`：要求 `frame` 相同且尚无进行中的请求，经 `McpOAuthRequest.parse(url, requestId)` 校验后拉起 `CustomTabsIntent`；
     - `receive(uri)`：`request.ticket(uri)` 匹配后通过原 `frame` 回复 `{ ticket, requestId }` 并清状态；
     - `onCustomTabReturn()`（`OnActivityEntersForeground` 触发，晚于 `OnNewIntent`）：仍有请求即为按返回键退出，回复 `null`；
     - `onPageStarted` / `close()` / `mcpOAuthCancel`（同 `frame`）：幂等取消。设置页视图释放时必经 `close()`，因此 `OnActivityDestroys` 不再单独取消。
2. **`native/mobile-expo/src/app/+native-intent.tsx`**：
   - 直接内联 `redirectSystemPath({ path })`：以 `io.github.jasonzzx.pikachat://mcp/oauth/return` 开头返回 `null`，其余原样返回 `path`。

### 3.6 临时对话退出清理（`PikaTemporaryTopic.kt`）

- `save(context, origin, topicId)`：仅 `role == "chat"` 放行，`1..64` 长度校验，以 Capacitor 兼容的 JSON 字符串 `{ origin, topicId }` 写入 `SharedPreferences("pika")` `"temporary_topic"`，`null` 时移除；
- `flush(context): Job?`（无可清理项返回 `null`）：在主线程原子读取并 `remove("temporary_topic")`，检查 `MULTI_PROFILE` 后主线程取 `cookiesFor(origin).getCookie(url)`，在 IO 线程发送 `DELETE <origin>/api/topics/<Uri.encode(topicId)>`（带 `Cookie` 与 `Origin`，禁止重定向，3 秒超时，忽略错误与 404）。
- 触发边界（清晰无误删、无漏删）：
  - `OnCreate` → 主线程 `flush(ctx)`（清上次强杀残留）；
  - `ChatPage.close()` → **无条件** `flush(ctx)`（统一覆盖切服、删活跃服、改活跃服 origin、`closeChatPage()`、`OnActivityDestroys` 与 Activity 重建时的旧页；若加条件，配置变更重建后新页面会先把键覆盖为 `null` 而漏删）；
  - `handleSignOut` → **先 `await PikaWebViewModule.flushTemporaryTopic()`（最多等 3 秒），再 `signOutServer(origin)`**（对齐网页 `signOutAndReset`）；
  - `clearProfile` **不调用** `flush`（防止删/改其他服务器误删当前临时对话）；它先查 `allProfileNames`，因为从未连接成功的服务器没有 Profile，`getProfile` 可能返回一用就抛错的对象；
  - `OnActivityEntersBackground` **不调用** `flush`（切后台保留临时对话）。

---

## 4. 风险与回退边界

- **风险点**：
  1. `targetSdkVersion` 升至 `37` 后，需用 `prebuild --clean` 与 `./gradlew assembleDebug` 验证构建及依赖合并无告警/报错；
  2. 同一测试设备上避免同时保留旧版 Capacitor（`io.github.jasonzzx.pikachat`）与开发版 Expo（`io.github.jasonzzx.pikachat.dev`），防止 MCP OAuth 回调唤起旧包。
- **回退策略**：全部改动位于 `native/mobile-expo/` 并行目录内，按提交点独立可回退，不影响线上 `native/mobile/` Capacitor 客户端与 Web/桌面端。
