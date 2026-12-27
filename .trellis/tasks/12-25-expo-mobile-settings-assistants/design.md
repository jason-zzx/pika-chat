# P4 技术设计：Expo 移动端设置中心、助手管理、原生记忆/知识库与嵌入页闭环

> 所属子任务：`12-25-expo-mobile-settings-assistants`
> 需求与验收：[prd.md](prd.md) · 总任务设计：[../12-25-expo-mobile/design.md](../12-25-expo-mobile/design.md) · UI 规格：[../12-25-expo-mobile/research/ui-spec.md](../12-25-expo-mobile/research/ui-spec.md) · 既有 Expo 契约：[native-expo.md](../../spec/guides/native-expo.md)

---

## 1. 架构总览与精简依赖策略

P4 主体代码收敛在 `native/mobile-expo/`，服务端仅在 `GET /api/health` 增加 `demo: isDemoMode()`（拦截演示站），Web 端仅包含极小且严格限定在 `html[data-embed="mobile"]` 作用域的嵌入视觉修补（不影响普通浏览器、桌面端或旧版 Capacitor）。依赖策略严格克制：

- **文件选择与知识库上传**：直接复用随 `expo` 已安装并自动链接的 **`expo-file-system` (`~58.0.18`)**（在 `native/mobile-expo/package.json` 显式声明并同步更新 `native/mobile-expo/pnpm-lock.yaml`），统一承接知识库文档选择/上传与对话导入 `.zip` 选择；
- **2FA 二维码**：复用服务端已有 `POST /api/account/2fa/qrcode`（返回 base64 SVG `dataUrl`）与已安装的 `react-native-svg`（`<SvgXml>`）；
- **Kotlin 原生模块增量**：仅保留 `expo-file-system` 无法替代的最小能力——补暴露 P3 的 `shareLink` / `openAuthenticatedFile`、剪贴板文本、通知开关与系统通知设置、单行 `webView.clearCache(true)`、同步读/写语言偏好与 Kotlin 本地化 `Context`、SAF `content://` 真实显示名/精确大小查询（~10 行），以及接收 `uri` 的单函数流式对话 ZIP 上传（`PikaZipImport.kt`）。

```
src/（服务端与 Web 端极简改动）
├── server/services/health.service.ts              # checkHealth() 增加 demo: isDemoMode()（同步更新 health.service.test.ts）
├── components/provider/ProviderConfigsScreen.tsx  # 仅给移动端内联「返回服务商」按钮加 data-slot="provider-mobile-back"
└── app/globals.css                                # html[data-embed="mobile"] 隐藏 provider-mobile-back、为 dialog-content 补 max-height/overflow-y 防键盘裁切，及走查确认的边距微调

native/mobile-expo/
├── package.json + pnpm-lock.yaml                  # 显式声明已安装的 "expo-file-system": "~58.0.18"
├── modules/pika-webview/
│   ├── index.ts                                   # 补暴露 getLocale(同步) / setLocale / shareLink / openAuthenticatedFile / copyTextToClipboard / areNotificationsEnabled / openNotificationSettings / clearWebCache / resolveContentUriMeta / importConversationZip(origin, assistantId, uri)
│   └── android/src/
│       ├── main/java/io/github/jasonzzx/pikawebview/
│       │   ├── PikaWebViewModule.kt               # 注册上述 P4 JS 方法；OnCreate 补清 import 缓存
│       │   ├── PikaLocale.kt                      # 按 SharedPreferences("pika") "locale" 生成 localizedContext，供通知/渠道/保活/文件 Toast 与选择器使用
│       │   ├── PikaNotifications.kt               # 增加 "notifications_enabled" 开关（默认 true）；使用 PikaLocale.localizedContext 解析文案并支持切换语言后刷新渠道名
│       │   ├── PikaFileTransfer.kt / GenerationKeepAliveService.kt  # 文案改走 PikaLocale.localizedContext
│       │   ├── PikaWebView.kt                     # ChatPage.clearCache() 仅调 webView.clearCache(true)
│       │   └── PikaZipImport.kt                   # importConversationZip(origin, assistantId, uri)（Coroutine + Dispatchers.IO）：由给定 content URI 暂存单个临时 .zip（finally 删）→ ZipFile 精算 Content-Length → HttpURLConnection（readTimeout=0）流式 multipart POST（保真 files/... 路径，不解包附件到磁盘）
│       └── test/java/io/github/jasonzzx/pikawebview/
│           └── PikaZipImportTest.kt               # 纯 JVM JUnit：验证 Content-Length 精算、中文与 files/... 归档路径保真、缺 conversation.json 拦截
└── src/
    ├── app/
    │   ├── _layout.tsx                            # 挂载 PikaLocaleProvider
    │   └── index.tsx                              # 拦截演示站、connectToServer 同步语言 Cookie/偏好、统一 WorkspaceOverlay 栈与返回拦截、共享助手操作控制
    ├── i18n/index.ts                              # 启动同步调用 getLocale() 初始化模块级 currentLocale + PikaLocaleProvider / useLocale / useMessages + 清理 P2 访客文案 + 补齐演示站拦截与 P4 全量双语文案
    ├── components/
    │   ├── Icons.tsx                              # 补齐设置/助手/记忆/知识库/2FA/分享/关于矢量图标与 COMPOSE_ICONS
    │   └── ScreenTopBar.tsx                       # 统一 60dp M3 原生顶栏（4 边安全区、≥48dp 热区）
    ├── lib/
    │   ├── api.ts                                 # ServerHealth.demo、清理 isGuest/getDemoUsage、ApiError（兼容 Pika 与 Better Auth 错误体）、ignoreUnauthorized 选项、notifyUnauthorized 导出、SessionUser.twoFactorEnabled、完整 P4 客户端函数
    │   ├── api-error-messages.ts                  # 服务端 messageKey 与 Better Auth code → 双语文案集中映射 + 按操作兜底
    │   ├── storage.ts                             # 新增 notifications_enabled 本地偏好与 Cookie 读取解析辅助（字号只存 Cookie，语言经 PikaWebViewModule.getLocale/setLocale 读写）
    │   ├── models.ts                              # 厂商解析/上下文/能力判定，构建复用 P2 ListSheet(kind="models") 的分组数据
    │   ├── memory-budget.ts                       # 按 src/lib/schemas/memory.ts 的序列化长度计算占比 / 满额判定
    │   ├── knowledge-upload.ts                    # 大小校验 + 拦截图片/音视频，经 expo-file-system UploadTask 走代理上传或 S3 POST 直传（parameters 在前、file 在后、零自动 Cookie、401 走统一退登、失败尽力 DELETE）
    │   ├── embed-invalidation.ts                  # /settings/* 路由 → 原生/嵌入页分派 + 卸载嵌入页对应的 chat/native invalidate 域映射
    │   └── updates.ts                             # GitHub releases/latest 拉取 + 简洁 SemVer 比较（major/minor/patch，正式版高于同号预发布）
    └── features/
        ├── servers/
        │   └── ServerScreens.tsx                  # ServerFormScreen & ConnectingScreen 复用 incompatible 界面拦截 health.demo（展示「请用浏览器访问」）
        ├── hub/
        │   ├── useHubData.ts                      # 清理 isGuest 与 demoUsage 查询
        │   ├── WorkspaceHub.tsx                   # 清理 Demo 用量条与访客角色；助手栏末尾接入「+ 新建」与「全部助手」，底部齿轮改开原生设置中心，复用共享助手操作控制器
        │   └── HubSheets.tsx                      # 删除 TempSettingsMenuSheet；去掉 AccountSheet 的 !user.isGuest 条件；补齐 AssistantActionSheet（编辑/记忆/知识库/导入 ZIP/删除）
        ├── embed/
        │   └── EmbedSettingsOverlay.tsx           # 在卸载 cleanup 中按路由广播 invalidate（覆盖正常返回、硬件返回与点通知离开；401/退登卸载跳过）
        ├── settings/
        │   ├── SettingsRootScreen.tsx             # 原生设置主菜单（4 分组卡片，仅「用户」按管理员角色过滤）
        │   ├── SettingsGeneralScreen.tsx          # 外观 3 段式 SegmentedButton、8 色卡主题网格、4 档字号滑块+预览（纯 Cookie）、语言切换（JS+Kotlin+WebView）、通知开关、清除网页缓存
        │   ├── SettingsModelsScreen.tsx           # 4 槽位默认模型（chat/title/compression/translation）+ 保存期间禁用全部选择器 + 复用 ListSheet + 全部重置
        │   ├── SettingsAccountScreen.tsx          # 修改密码 + TOTP 2FA（密码→QR SVG/密钥复制→6位验证→展示恢复码+踢出其他会话、展示恢复码期间返回二次确认、重生成恢复码、关闭）
        │   ├── SettingsSharesScreen.tsx           # 我的分享列表、复制链接、P3 shareLink、公开/仅站内切换、撤销确认
        │   └── SettingsAboutScreen.tsx            # 品牌头、客户端版本与打开时拉取的 /api/health 服务端版本、复制版本信息、手动检查 GitHub 更新、项目链接
        └── assistants/
            ├── useAssistantActions.tsx            # 共享助手操作状态、菜单、删除确认（含活跃助手回退）与 ZIP 导入非阻塞状态/跳转，同时服务 WorkspaceHub 与 AllAssistantsScreen
            ├── AllAssistantsScreen.tsx            # 全部助手列表（复用 useAssistantActions）与新建入口
            ├── AssistantEditorScreen.tsx          # 新建/编辑助手（Emoji 网格+输入、名称、提示词、默认模型、折叠高级参数、未保存改动返回二次确认）
            ├── AssistantMemoryScreen.tsx          # 原生记忆管理（4000 字符容量条、满额提示、version 乐观并发编辑/409 留稿/带 body 删除、来源重校验直跳聊天）
            └── AssistantKnowledgeScreen.tsx       # 原生知识库管理（文档列表、coverage 警告、expo-file-system 选文件与代理/S3 直传+进度、P3 openAuthenticatedFile 查看原文、删除确认）
```

---

## 2. 关键跨层设计与已验证边界

### 2.0 禁止连接演示站与清理 P2 访客代码（第一实施阶段）
- **服务端**：`src/server/services/health.service.ts` 的 `checkHealth()` 返回 `{ ok: true, version: pkg.version, mobileApi: MOBILE_API_VERSION, demo: isDemoMode() }`（`isDemoMode` 来自 `@/server/env`），同步更新 `health.service.test.ts`。不省略 `mobileApi`，避免误导用户以为需要升级服务端；因 `mobileApi` 尚未随正式版本发布，无需兼容「有 `mobileApi` 但无 `demo`」的中间服务端。
- **App 两处拦截**：
  - `ServerHealth` 新增 `demo?: boolean`（`checkServerHealth` 读取 `data.demo === true`）；
  - `ServerFormScreen`（`ServerScreens.tsx`）与 `connectToServer`（`src/app/index.tsx`）均在 `health.ok` 之后优先检查 `health.demo === true`：复用现有 `incompatible` 状态和界面结构（加原因区分 `"demo" | "outdated"`），仅替换中英文文案（如「不支持演示站 / 这是演示站，请用浏览器访问。」），不显示「需要升级服务端」，且表单不提供「仍然保存」、连接页保留「管理服务器」以便切换或删除。
- **清理 P2 已有访客代码（`native/mobile-expo/`）**：
  - 删除 `SessionUser.isGuest`、`isAnonymous` 解析、`getDemoUsage` 及 `api.test.ts` 对应断言；
  - 删除 `useHubData.ts` 的 `isGuest` 参数与 `demoUsage` 查询；
  - 删除 `WorkspaceHub.tsx` 的访客标识、Demo 用量条及其样式；
  - 去掉 `HubSheets.tsx` 中 `AccountSheet` 的 `!user.isGuest` 条件（保留退出登录项）；
  - 删除 `src/i18n/index.ts` 的 `roleGuest`、`demoUsageTitle`、`demoUsageLine`。
- **边界**：网页端与服务端演示站逻辑原样保留，手机浏览器仍可访问；演示模式不对外公开（不写入 README、`.env.example` 与 changelog，实施时仅同步 `.trellis/spec/backend/demo-mode.md` 与 `.trellis/spec/guides/native-expo.md`）。

### 2.1 知识库上传复用 `expo-file-system`（`src/lib/knowledge-upload.ts`）
经核对 `native/mobile-expo/node_modules/expo-file-system` 源码（`FileSystemUploadTask.kt`、`FilePickerContract.kt`、`File.ts` 与 `OkHttpClientProvider.kt`）：
- `File.pickFileAsync()` + `UploadTask`（`uploadType: UploadType.MULTIPART`）原生满足全部约束：
  1. `options.parameters` 逐项先写入 `MultipartBody.Builder`，`file` 部件固定追加在最后（100% 符合 S3 预签名 POST）；
  2. Kotlin 侧通过 `SAFDocumentFile.fileName`（`DocumentFile.fromSingleUri`）读取真实 UTF-8 显示名，OkHttp 原样保留中文文件名；
  3. `asRequestBody` 通过 `openFileDescriptor("r")?.use { it.statSize }?.takeIf { it >= 0 } ?: length()` 精算 `Content-Length`；
  4. 内部 OkHttpClient 使用新建的空 `ReactCookieJarContainer()`（`cookieJar == null`），**绝不自动附带 Cookie**（S3 直传不传 `cookie` header，代理上传 `/api/files` 显式传 `headers: { cookie, origin }`）；
  5. 自带 `onProgress` 进度回调与 `signal`/`cancel()`。
- **SAF 元数据查询（`resolveContentUriMeta`）**：`expo-file-system` JS 侧 `file.name` 走 `Paths.basename(this.uri)`，对 Android `content://com.android.providers.downloads.documents/document/msf%3A...` 会返回不透明 ID 而非真实文件名，且 `file.size` 读的是 `DocumentFile.length()` 而非 `statSize`。因此在 `PikaWebViewModule.kt` 增加 ~10 行的 `resolveContentUriMeta(uriString)`，查询 `OpenableColumns.DISPLAY_NAME`、`ContentResolver.getType` 与精确大小：
  ```kotlin
  val size = runCatching {
    context.contentResolver.openFileDescriptor(uri, "r")?.use { it.statSize }
  }.getOrNull()?.takeIf { it >= 0 } ?: openableSize
  ```
  （`statSize` 未知时返回 `-1` 而非 `null`，必须加 `takeIf { it >= 0 }` 才能正确回退至 `OpenableColumns.SIZE`，避免 S3 `presign` 因非正数 `sizeBytes` 报 400。）
- **客户端预检精简化**：不复制服务端 66 个文本扩展名清单；仅拦截 `sizeBytes > limits.maxFileBytes` 以及明显的非文档类（`image/*`、`audio/*`、`video/*` 及常见图片/音视频扩展名），其余文档扩展名交由服务端权威校验（被拒时服务端不落库、不占配额）。
- **统一 401 退登**：`UploadTask` 不经过 `apiFetch`；当代理上传 `POST /api/files` 返回 `status === 401` 时，必须调用 `api.ts` 导出的 `notifyUnauthorized(origin)` 触发统一退登，而非只弹报错。

### 2.2 对话 ZIP 导入：JS 选文件 + 单函数流式上传（`PikaZipImport.kt`）
经核对 `src/server/services/conversation-import.service.ts`（第 193–265 行）与 React Native `FormData.js`（第 34–36 行）：
- RN `FormData` 会将 `"files/photo.png"` 改写成 `"files_photo.png"`，必然导致服务端 `400 import.invalidFile`；
- 服务端 `POST /api/assistants/[id]/topics/import` 强制要求 `Content-Length`，且**先提交事务创建话题，再逐个对附件跑 `extractAndCache`，全部完成后才返回 `201`**——客户端设 60 秒读取超时会导致话题已入库却报超时，用户重试就会产生重复话题；
- `jszip` 生成的导出包常带 data descriptor（`ZipInputStream` 读到的 `entry.size` 为 `-1`），必须借助 `ZipFile` 中央目录才能拿到精确的未压缩字节数。

因此拆成最简配合：
1. **JS 选文件**：通过 `expo-file-system` 的 `File.pickFileAsync({ mimeTypes: ["application/zip"] })` 选择 `.zip`，用户取消由 JS 直接返回；
2. **Kotlin 单函数上传**：`PikaWebViewModule.kt` 使用 **`AsyncFunction("importConversationZip") Coroutine { origin: String, assistantId: String, uri: String -> ... }`**（参照 `fetchPreviewImage`：`withContext(Dispatchers.Main)` 取 `cookiesFor(origin).getCookie(origin)`，`withContext(Dispatchers.IO)` 执行复制、读包与网络传输，绝不阻塞 Expo 模块共享异步队列；无需在 `OnActivityResult` 或 `OnActivityDestroys` 中接入）：
   - 将给定 `uri` 拷贝为单个临时文件 `cacheDir/import/<uuid>.zip`（**`finally` 必删，绝不把内部附件解包到磁盘**，因此既无路径穿越问题，也不设 Web 端没有的 500 条目或 200 MiB 人工上限，也不让 `conversation.json` 两次穿过 JS 桥）；
   - 用 `java.util.zip.ZipFile` 打开，确认存在 `conversation.json`（缺失或坏包返回 `null`），遍历 `conversation.json` 与全部非目录 `files/*` 条目按中央目录 `entry.size` 精算完整 multipart 字节总数；
   - 用 `HttpURLConnection`（`connectTimeout = 15_000`，**`readTimeout = 0` 不设读取超时，与 Web 一致**，`setFixedLengthStreamingMode(totalBytes)`，`instanceFollowRedirects = false`）附带本 origin Profile `Cookie` 与 `Origin`，流式直接把 `conversation.json` 字段和各 `files/*` 条目（原样 UTF-8 `filename="files/..."`）写入网络流；
   - 若响应含 `Set-Cookie` 在 `Dispatchers.Main` 回写至 `cookiesFor(origin)`，返回 `{ status, body }`；
3. **JS 状态与跳转守卫**：上传期间在 Hub 展示**非阻塞提示**（不弹阻断式模态框，避免断网无读取超时时卡死界面）；返回 `status === 401` 调 `notifyUnauthorized(origin)`，非 2xx 按 `ApiError` 映射提示，`201` 刷新助手与话题缓存、广播 `invalidate(["assistants", "topics"])`，并**仅当仍连接同一服务器（`phaseRef.current.server.id === targetServerId`）且用户仍停留在导航页（`hubOpen && overlayStack.length === 0`）或「全部助手」页（栈顶唯一页为 `assistants-all`）时**才自动跳转至新导入话题，否则仅弹 Toast 提示「导入成功」，避免打断编辑助手或正在进行的对话。

### 2.3 统一覆盖层栈、返回拦截与嵌入页卸载广播
将分散的覆盖层状态收口为单一有序数组 `overlayStack: WorkspaceOverlay[]`（在设置与助手页面之前先落地，确保各页面落地即能打开实测）：

```ts
type WorkspaceOverlay =
  | { kind: "search" }
  | { kind: "settings-root" }
  | { kind: "settings-general" }
  | { kind: "settings-models" }
  | { kind: "settings-shares" }
  | { kind: "settings-account" }
  | { kind: "settings-about" }
  | { kind: "embed"; href: string }
  | { kind: "assistants-all" }
  | { kind: "assistant-editor"; editing?: AssistantDetail }
  | { kind: "assistant-memory"; assistant: AssistantDetail }
  | { kind: "assistant-knowledge"; assistant: AssistantDetail };
```

- **路径分派（`resolveWorkspaceOverlayForHref(href)`）**：
  - `/settings` → `settings-root`；`/settings/general` → `settings-general`；`/settings/models` → `settings-models`；`/settings/shares` → `settings-shares`；`/settings/account` → `settings-account`；`/settings/about` → `settings-about`；
  - `/settings/providers*`、`/settings/search`、`/settings/extensions*`、`/settings/files`、`/settings/users` → `{ kind: "embed", href }`。
  - 从聊天页点击 `/settings/*`（含 `ExtensionToolCall.tsx:89`）或 `ToolsSheet`「管理/设置」拉起时直接压栈，不插入 `settings-root`，返回即回聊天页。
- **嵌入页卸载时广播 `invalidate`（覆盖正常返回、硬件返回与点通知离开）**：
  - 在 `EmbedSettingsOverlay` 的 `useEffect` 卸载回调中，按打开时的 `href` 广播 `invalidate`（嵌入页不会离开所属的 `/settings/<section>`）；退登/切服后 `phaseRef.current.kind !== "workspace"`，自动跳过：
    - `/settings/providers*` → chat `["models"]` + native `availableModels`, `modelPreferences`
    - `/settings/extensions*` → chat `["mcp", "skills"]`
    - `/settings/search` → chat `["search"]`
    - `/settings/files` → chat `["files"]`
- **未保存内容 / 恢复码展示时的返回拦截**：
  - `AppShell` 维护 `overlayBackGuardRef: MutableRefObject<(() => boolean) | null>`（返回 `true` 表示由当前页拦截并弹确认框，不直接出栈）：
    - `AssistantEditorScreen` 表单有未保存改动（`isDirty`）时，点击左上角取消或系统返回键均弹出 M3 `AlertDialog` 确认「放弃未保存的更改？」；
    - `SettingsAccountScreen` 正展示新生成的 2FA 恢复码且用户尚未点「我已保存」关闭时，点击左上角返回或系统返回键弹出 M3 `AlertDialog` 确认「离开后将无法再次查看恢复码，确定离开？」。
- **硬件返回优先级（`BackHandler` 单一入口）**：
  1. 系统 IME 软键盘（系统优先）；
  2. Compose `ModalBottomSheet` / `AlertDialog`；
  3. `ImagePreviewOverlay`；
  4. `ServerOverlay`（`form -> list -> close`）；
  5. `overlayStack` 栈顶：若为 `embed` 先调 `embedBackRef`（服务商详情先退回列表）；若有 `overlayBackGuardRef` 且返回 `true` 则拦截；否则弹出栈顶；
  6. `hubOpen` → 收起导航页回聊天；
  7. `authCanGoBack` / `chatCanGoBack` → 向 WebView 派发 `{ type: "back" }`；
  8. 交回系统退出到桌面。

### 2.4 语言、字号与外观双端一致规则（兼容覆盖安装老用户）
1. **聊天字号（`pika_chat_size`，1–4 档，默认 2）**：
   - **仅存储在当前服务器 Profile Cookie 中，不新增本地 SharedPreferences 键**；
   - 打开「通用」页时通过 `PikaWebViewModule.getCookie(origin)` 解析 `pika_chat_size`（缺失回退 `2`）；滑块松手（`onValueChangeFinished`）写入 `pika_chat_size=${step}; Path=/; Max-Age=31536000; SameSite=Lax` 并向聊天 WebView 发单一 `{ type: "refresh" }`；老用户覆盖安装直接沿用原有 Cookie，绝不与网页不一致。
2. **界面语言（`zh-CN` / `en`）**：
   - **启动同步初始化**：`PikaWebViewModule` 新增同步 **`Function("getLocale") { PikaPrefs.get(context, "locale") }`**（写法参照 `isWebViewSupported`）；`src/i18n/index.ts` 模块加载时同步读取 `getLocale()` 初始化模块级 `currentLocale: AppLocale | null`（未设回退系统语言），`PikaLocaleProvider` / `useMessages()` 触发组件重渲染，`getMessages()` / `getLocaleKind()` 同步读取同一模块级 `currentLocale`，保证首帧与组件外回调（如 `connectToServer`、`handleSignOut`、`resolveEmbedTitle`）零滞后；
   - **连接前完成 Cookie ↔ 本地偏好同步（覆盖登录页与覆盖安装）**：在 `connectToServer` 中紧邻 `ensureMobileEmbedCookie(origin)`、且在挂载任何 WebView（含 `role="auth"` 登录页）之前执行同步：
     - 若本地 `"locale"` 未设且当前服务器 Profile Cookie 已含 `NEXT_LOCALE=zh-CN|en`，**先调用 `setLocale(cookieLocale)` 同时存入本地 `"locale"` 偏好**（保证 Kotlin `PikaLocale` 立即可读）、更新模块级语言/Provider 与通知渠道名；
     - 若本地 `"locale"` 已有值，则写入 `NEXT_LOCALE=${locale}; Path=/; Max-Age=31536000; SameSite=Lax` 至该 Profile，确保登录页与聊天页一致；
   - **Kotlin 侧同步**：新增 `PikaLocale.localizedContext(context)` 读取 `SharedPreferences("pika")` `"locale"` 并构造 `createConfigurationContext`，统一用于 `PikaFileTransfer`（打开方式/分享/保存 Toast）、`PikaNotifications`（渠道名与描述）及 `GenerationKeepAliveService`（前台保活文案）；用户在「通用」页切换语言时调 `PikaWebViewModule.setLocale(nextLocale)`（持久化并立刻调用 `PikaNotifications.createChannels(...)` 刷新通知渠道名）、写 `NEXT_LOCALE` Cookie 并向聊天 WebView 发单一 `{ type: "refresh" }`。
3. **外观模式与配色主题**：
   - 切换模式或预设时仅更新 `theme.setPreference`（持久化 `SharedPreferences("pika")`）+ `PATCH /api/account/preferences`（全量 `{ themeMode, themePreset }`）+ 发单一 `{ type: "refresh" }`；**不手动写 `pika_theme` Cookie**（`layout.tsx` 读 DB、`use-theme-sync.ts` 刷新时自行同步 DOM 与 `pika_theme` Cookie）。
4. **清除网页缓存**：
   - `clearWebCache()` **仅执行 `ChatPage.clearCache()`（`webView.clearCache(true)`）**，严禁删除 `preview`/`open`/`share`/`download` 目录（遵守 `native-expo.md` 规定：`preview` 仅在 `OnCreate` 清理，确保已复制图片跨应用可粘贴）。

---

## 3. 各功能模块详细设计

### 3.1 API 客户端与错误文案集中映射（`src/lib/api.ts` + `src/lib/api-error-messages.ts`）
- `ApiError` 携带 `{ status, code, messageKey, params, rawMessage }`，统一解析 Pika `{ error: { code, messageKey, params } }` 与 Better Auth `{ code, message }`；
- `apiFetch` 新增 `ignoreUnauthorized?: boolean`（专供 `POST /api/auth/two-factor/verify-totp`，防止输错 6 位验证码返回 HTTP `401 INVALID_CODE` 触发退登），并在返回前完成 `Set-Cookie` 持久化（保障 `verify-totp` 后紧接 `revoke-other-sessions` 使用新会话）；
- 导出 `notifyUnauthorized(origin)` 供 `UploadTask` 与 `importConversationZip` 在收到 HTTP `401` 时走同一退登流；
- `src/lib/api-error-messages.ts` 提供 `resolveApiErrorMessage(err, fallback)`，覆盖 P4 全部服务端 `messageKey` 与 Better Auth `code`：
  - 通用与模型：`validation.failed`、`model.notAvailable`
  - 助手与导入：`assistant.nameTaken`、`assistant.notFound`、`assistant.lastOne`、`import.invalidFile`、`import.fileUnsupported`（带 `filename`）、`import.fileTooLarge`（带 `filename`/`limit`）
  - 文件与知识库：`file.tooLarge`（带 `limit`）、`file.unsupportedType`、`file.quotaExceeded`、`file.uploadFailed`、`knowledge.notFound`、`knowledge.unsupported`、`knowledge.failed`、`knowledge.tooLong`、`knowledge.empty`
  - 记忆与分享：`memory.notFound`、`memory.conflict`、`memory.duplicate`、`memory.full`、`share.notFound`
  - Better Auth 与限流：`INVALID_PASSWORD`、`PASSWORD_TOO_SHORT`、`PASSWORD_TOO_LONG`、`INVALID_CODE`、`TOTP_ALREADY_ENABLED`、HTTP `429`
  - 未命中的其他 `messageKey` 或网络异常一律回退调用方传入的中文/英文操作兜底文案（如「保存失败，请重试」）。

### 3.2 原生设置中心与 5 个原生二级页（`src/features/settings/`）
1. **设置主菜单（`SettingsRootScreen`）**：4 组 `20dp` 分组卡片，仅 `用户` 按 `admin | super_admin` 角色动态过滤；展示通用、默认模型与客户端版本摘要。
2. **通用（`SettingsGeneralScreen`）**：
   - 外观 3 段式 `@expo/ui` `SingleChoiceSegmentedButtonRow` + 4×2 色卡主题网格（`default` 在 Android 12+ 标注「系统取色」）；
   - 聊天字号 4 档 `@expo/ui` `Slider`（`min={1} max={4} steps={2}`）+ 实时预览卡片（纯 Cookie 同步）；
   - 界面语言单选（`简体中文` / `English`，联动 JS/Kotlin/WebView）；
   - 通知开关：有效态 `prefEnabled && systemEnabled`；关写 `notifications_enabled = "false"`，开时未授权先 API 33+ 申请 `POST_NOTIFICATIONS`，仍被拒或系统总开关关闭则引导调 `openNotificationSettings()`（直调 API 26+ 必有的 `Settings.ACTION_APP_NOTIFICATION_SETTINGS`）；`AppState` 回前台自动刷新；
   - 清除网页缓存：仅调 `clearWebCache()`（`webView.clearCache(true)`）+ Toast。
3. **默认模型（`SettingsModelsScreen`）**：
   - 4 槽位：`chat`、`title`、`compression`、`translation`，对接 `GET`/`PATCH /api/account/model-preferences` 与 `GET /api/models`；
   - 复用 P2 `ListSheet(kind="models", allowClear=true)`；
   - **序列化保存约束（对齐 `model-preferences.md`）**：查询加载中或任意保存请求进行中（`preferencesQuery.isPending || saveMutation.isPending`）时**禁用全部 4 个选择器与「全部重置」按钮**，防止并发覆盖与错误回滚竞态；成功后广播 `invalidate(["preferences"])`。
4. **账户与 TOTP 2FA（`SettingsAccountScreen`）**：
   - 修改密码：`POST /api/auth/change-password`（`revokeOtherSessions: true`，带显隐切换与 8–128 位行内校验）；
   - 2FA 开启：输入当前密码 → `POST /api/auth/two-factor/enable`（先暂存 `backupCodes` 不展示）→ `POST /api/account/2fa/qrcode` 渲染 `<SvgXml>` 二维码 + 复制手动密钥 → 输入 6 位码调 `verify-totp`（`ignoreUnauthorized: true`）→ 成功后展示 10 组恢复码（带一键复制与**返回确认守卫**）并立即用轮换后的新会话调 `POST /api/auth/revoke-other-sessions`（失败保留已开启与恢复码并展示警告横幅）；
   - 2FA 已开启：支持密码确认「重新生成恢复码」（`generate-backup-codes`，同样启用恢复码返回守卫）与「关闭两步验证」（`disable`）。
5. **我的分享（`SettingsSharesScreen`）**：
   - `GET /api/shares`、`PATCH /api/shares/[id]`（`visibility: "public" | "instance"`）、`DELETE /api/shares/[id]`（二次确认，成功后失效 `shares` 并广播 `invalidate(["files"])`）；复制链接与调用 P3 `PikaWebViewModule.shareLink`。
6. **关于（`SettingsAboutScreen` + `src/lib/updates.ts`）**：
   - 打开页面时经 `useQuery` 请求 `GET /api/health` 获取服务端版本，连同客户端版本与「复制版本信息」（`Pika Chat (server vX, client vY)`）一起展示；
   - 手动检查更新拉取 `https://api.github.com/repos/jason-zzx/pika-chat/releases/latest`（`releases/latest` 仅返回正式版），比较 `major.minor.patch`（当前版本含 `-...` 预发布后缀且版本号相同时视为可升级）；展示检查中 / 已最新 / 发现新版本+下载 / 失败+打开发布页，附项目链接与 MIT 版权。

### 3.3 助手管理共享操作层、原生记忆与原生知识库（`src/features/assistants/`）
- **共享助手操作控制器（`useAssistantActions.tsx`）**：
  - 由 `AppShell` 统一持有 `AssistantActionSheet`、删除确认 `AlertDialog`（含删除当前活跃助手时的回退导航与 `invalidate(["assistants"])`）及 ZIP 导入状态（在 Hub 展示**非阻塞提示条**，导入成功刷新列表；仅当仍连同一服务器且用户仍停在导航页或「全部助手」页时自动跳转新话题，否则仅提示「导入成功」），将 `openAssistantActions(assistant)` 回调与 `importing` 状态同时传给 `WorkspaceHub` 与 `AllAssistantsScreen`，消除两处菜单与删除逻辑重复。
- **全部助手（`AllAssistantsScreen`）与新建/编辑助手（`AssistantEditorScreen`）**：
  - Hub 助手栏末尾加 `+` 与「全部助手」图标；编辑页支持 Emoji 分类网格+输入、名称、提示词、默认模型（复用 `ListSheet`，新建态预填默认聊天模型）、折叠高级参数（`temperature`/`topP`/`contextMessageLimit`）与未保存离开确认。
- **原生记忆（`AssistantMemoryScreen` + `src/lib/memory-budget.ts`）**：
  - `staleTime: 0, gcTime: 0`；按序列化后的长度计算占比进度条（`@expo/ui` `LinearProgressIndicator`）与满额提示；带 `version` 编辑（`409` 留稿报错、重拉失败不卸载弹窗）与带 JSON body `{ version }` 删除确认；点击来源消息先 `refetch()` 重校验 `(id, source.messageId)` 仍有效，有效则清空 `overlayStack`、收起 Hub 并 `navigateChat("/assistant/[aid]/[tid]?m=<groupId>&v=<messageId>")`。
- **原生知识库（`AssistantKnowledgeScreen` + `src/lib/knowledge-upload.ts`）**：
  - `staleTime: 0, gcTime: 0`；展示文件名、大小、时间、`coverage` 警告（`blankPages` / `missingSections`）；上传走 `File.pickFileAsync()` → `resolveContentUriMeta` → 大小与图片/音视频预检 → `UploadTask`（代理 `POST /api/files` 或 S3 `presign → POST(parameters 在前, file 在后, 无 Cookie) → complete`，失败尽力 `DELETE /api/files/<id>`，401 走 `notifyUnauthorized`）→ `POST /api/assistants/[id]/knowledge`；查看原文调 P3 `PikaWebViewModule.openAuthenticatedFile`；删除二次确认并广播 `invalidate(["knowledge", "files"])`。

### 3.4 嵌入 WebView 设置页视觉收口
- Web 端仅在 `html[data-embed="mobile"]` 下做最小修补：
  1. [ProviderConfigsScreen.tsx](../../../src/components/provider/ProviderConfigsScreen.tsx) 移动端内联返回按钮添加 `data-slot="provider-mobile-back"`，`globals.css` 在嵌入态隐藏它（消除与原生 `TopAppBar` 的双返回键）；
  2. `globals.css` 嵌入态为 `[data-slot="dialog-content"]` 增加 `max-height: calc(100dvh - 2rem); overflow-y: auto;`，防软键盘裁切弹窗；
  3. 逐页走查服务商（含详情）、搜索、技能与 MCP、文件、用户，就地微调任何发现的边距或卡片断层。

---

## 4. 风险与回退边界

- **主要风险**：
  1. `expo-file-system` 的 `UploadTask` 内部写死了 60 秒读取超时，而服务端 `POST /api/files` 在提取完文本后才返回响应，超大文档可能误报超时失败。接受该风险、不自研上传器；由此产生的未引用残留文件由服务端 24 小时清理任务自动回收；
  2. `expo-file-system` 与 `PikaZipImport` 不经 `apiFetch`，必须在 `401` 时显式接入 `notifyUnauthorized(origin)`；
  3. 2FA `verify-totp` 输错码返回 `401 INVALID_CODE`，必须走 `ignoreUnauthorized: true`；
  4. ZIP 导入不设 `readTimeout`，全程采用非阻塞提示条（不弹阻断弹窗），且成功回落前核对仍连接同一服务器。
- **回退策略**：原生代码收敛于并行 `native/mobile-expo/`，按实施阶段分步提交均可独立回退；服务端仅追加 `health.demo` 字段，Web 改动严格限定在 `html[data-embed="mobile"]`，零影响现有桌面/Web/Capacitor。
