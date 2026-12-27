# P4 实施计划：Expo 移动端设置中心、助手管理、原生记忆/知识库与嵌入页闭环

> 所属子任务：`12-25-expo-mobile-settings-assistants`
> 需求与验收：[prd.md](prd.md) · 技术设计：[design.md](design.md)

---

## 1. 有序实施清单（按可独立验证提交点拆分）

### 阶段 A · 禁止连接演示站与清理 P2 访客代码（提交点 1）
- [x] 更新服务端 [src/server/services/health.service.ts](../../../src/server/services/health.service.ts) 与 [health.service.test.ts](../../../src/server/services/health.service.test.ts)：`checkHealth()` 返回体增加 `demo: isDemoMode()`（保留 `mobileApi`）。
- [x] 更新 App 连接门禁拦截演示站：
  - [native/mobile-expo/src/lib/api.ts](../../../native/mobile-expo/src/lib/api.ts)：`ServerHealth` 增加 `demo?: boolean`（`checkServerHealth` 解析 `data.demo === true`）；
  - [native/mobile-expo/src/features/servers/ServerScreens.tsx](../../../native/mobile-expo/src/features/servers/ServerScreens.tsx)（添加/编辑表单）与 [native/mobile-expo/src/app/index.tsx](../../../native/mobile-expo/src/app/index.tsx)（`connectToServer`）：复用 `incompatible` 状态与界面结构拦截 `health.demo === true`，展示中英文「这是演示站，请用浏览器访问」提示（不显示「需要升级服务端」，表单不提供「仍然保存」，连接页可切换/删除服务器）。
- [x] 清理 P2 遗留访客代码（`native/mobile-expo/`）：
  - `src/lib/api.ts` & `api.test.ts`：删除 `SessionUser.isGuest`、`isAnonymous` 解析、`getDemoUsage` 及对应测试断言；
  - `src/features/hub/useHubData.ts`：删除 `isGuest` 参数与 `demoUsage` 查询；
  - `src/features/hub/WorkspaceHub.tsx`：删除访客角色标识、Demo 用量条及其样式；
  - `src/features/hub/HubSheets.tsx`：去掉 `AccountSheet` 与 `TempSettingsMenuSheet` 两处 `!user.isGuest` 条件（保留菜单内容）；
  - `src/i18n/index.ts`：删除 `roleGuest`、`demoUsageTitle`、`demoUsageLine`，补齐演示站拦截双语文案。

### 阶段 B · 声明 `expo-file-system` 与精简 Kotlin 原生能力扩展（提交点 2）
- [x] 更新 [native/mobile-expo/package.json](../../../native/mobile-expo/package.json) 显式声明 `"expo-file-system": "~58.0.18"`，并同步更新 `native/mobile-expo/pnpm-lock.yaml`。
- [x] 更新 `native/mobile-expo/modules/pika-webview/android/src/main/java/io/github/jasonzzx/pikawebview/`：
  - 新增 `PikaLocale.kt`：读取 `SharedPreferences("pika")` `"locale"` 构造 `localizedContext`，并让 `PikaNotifications`、`PikaFileTransfer`、`GenerationKeepAliveService` 的文案与通知渠道均走 `PikaLocale.localizedContext`；
  - 更新 `PikaNotifications.kt`：增加 `"notifications_enabled"` 开关（默认 `true`），`postReply` 受其控制；
  - 更新 `PikaWebView.kt`：`ChatPage` 新增 `clearCache()`，**仅执行 `webView.clearCache(true)`**（绝不触碰 `preview`/`open`/`share` 目录）；
  - 新增 `PikaZipImport.kt`：接收 JS 经 `File.pickFileAsync` 选好的 `uri`（不含文件选择器，无需接入 `OnActivityResult` / `OnActivityDestroys`），暂存单个临时 `.zip`（`finally` 删，不解包附件）→ `ZipFile` 精算 `Content-Length` → `HttpURLConnection`（`connectTimeout = 15_000`，**`readTimeout = 0`**）直接流式 multipart POST（保真 UTF-8 与 `files/...` 路径，回写 `Set-Cookie`）；
  - 更新 `PikaWebViewModule.kt`：新增同步 `Function("getLocale")`（参照 `isWebViewSupported`）；补暴露 `setLocale`（写偏好并刷新通知渠道名）、`shareLink`、`openAuthenticatedFile`、`copyTextToClipboard`、`areNotificationsEnabled`、`openNotificationSettings`（直调 `ACTION_APP_NOTIFICATION_SETTINGS`）、`clearWebCache`、`resolveContentUriMeta`（`OpenableColumns` + `openFileDescriptor(uri, "r")?.use { it.statSize }?.takeIf { it >= 0 } ?: openableSize`）、`AsyncFunction("importConversationZip") Coroutine`（参照 `fetchPreviewImage`，`Dispatchers.Main` 取 Cookie、`Dispatchers.IO` 执行复制与上传）；`OnCreate` 补清 `import` 缓存目录。
- [x] 新增纯 JVM JUnit 单测 `PikaZipImportTest.kt`（精算 `Content-Length`、中文与 `files/...` 归档路径保真、缺 `conversation.json` 拦截）。
- [x] 更新 `native/mobile-expo/modules/pika-webview/index.ts` TypeScript 接口声明。

### 阶段 C · 响应式 i18n、API/错误映射、领域库与统一覆盖层栈（提交点 3）
- [x] 升级 [native/mobile-expo/src/lib/storage.ts](../../../native/mobile-expo/src/lib/storage.ts) 与 [src/i18n/index.ts](../../../native/mobile-expo/src/i18n/index.ts)：
  - `storage.ts` 新增 `notifications_enabled` 本地偏好与 `parseCookieValue` 辅助（字号只读写 `pika_chat_size` Cookie）；
  - `i18n/index.ts` 启动时同步调用 `PikaWebViewModule.getLocale()` 初始化模块级 `currentLocale`，提供 `PikaLocaleProvider` + `useLocale()` + `useMessages()`（保证组件与非组件 `getMessages()` 一致），在 `_layout.tsx` 挂载并补齐 P4 全量双语文案。
- [x] 升级 [native/mobile-expo/src/lib/api.ts](../../../native/mobile-expo/src/lib/api.ts) 并新增 `src/lib/api-error-messages.ts`（含单测）：
  - `ApiError`（同时解析 Pika 与 Better Auth 错误体）、`ignoreUnauthorized?: boolean`（防 2FA `verify-totp` `401 INVALID_CODE` 退登）、导出 `notifyUnauthorized(origin)`；
  - 扩展 `SessionUser.twoFactorEnabled` 与完整 `AssistantDetail`，补齐 P4 全部接口函数；
  - `api-error-messages.ts` 集中映射 P4 全部服务端 `messageKey`、Better Auth `code`、HTTP `429` 及通用操作兜底文案。
- [x] 新增纯 TS 领域模块与 Vitest 单测：
  - `src/lib/models.ts` + `models.test.ts`（模型分组与 `ListSheet(kind="models")` 构包）；
  - `src/lib/memory-budget.ts` + `memory-budget.test.ts`（`<1%` 与满额阈值）；
  - `src/lib/knowledge-upload.ts` + `knowledge-upload.test.ts`（大小校验 + 拦图片/音视频、`expo-file-system` `UploadTask` 代理路与 S3 POST 直传路断言 `parameters` 在前/`file` 在后/无 Cookie、S3 或 `complete` 失败尽力 `DELETE /api/files/<id>`、代理 401 调 `notifyUnauthorized`）；
  - `src/lib/embed-invalidation.ts` + `embed-invalidation.test.ts`（`/settings/*` 路由分派与卸载 `invalidate` 域映射）；
  - `src/lib/updates.ts` + `updates.test.ts`（GitHub `releases/latest` 拉取 + `major.minor.patch` 及预发布后缀比较）。
- [x] 提前落地统一覆盖层基础设施（使阶段 D/E 每页落地即能打开实测）：
  - 扩充 [native/mobile-expo/src/components/Icons.tsx](../../../native/mobile-expo/src/components/Icons.tsx) 并新增共享 `src/components/ScreenTopBar.tsx`（`60dp` M3 顶栏，4 边安全区与 ≥ `48×48dp` 热区）；
  - 更新 [EmbedSettingsOverlay.tsx](../../../native/mobile-expo/src/features/embed/EmbedSettingsOverlay.tsx)：在卸载 `useEffect` cleanup 中按路由广播 `invalidate`（覆盖正常返回、硬件返回与点通知离开；401/退登卸载跳过）；
  - 更新 [native/mobile-expo/src/app/index.tsx](../../../native/mobile-expo/src/app/index.tsx)：落地 `overlayStack: WorkspaceOverlay[]`、`overlayBackGuardRef`、`resolveWorkspaceOverlayForHref` 路由分派（**阶段 C 尚未有原生页的 `/settings/*` 继续走嵌入页，阶段 D 每完成一页再切换对应路由**），并在 `connectToServer` 中紧邻 `ensureMobileEmbedCookie` 完成 `NEXT_LOCALE` Cookie ↔ 本地 `"locale"` 偏好同步（沿用 Cookie 时同步写入本地 `"locale"`，保障登录页与 Kotlin 一致）。

### 阶段 D · 原生设置中心与 5 个原生二级页（提交点 4）
- [x] 实现 `src/features/settings/` 全部 6 个原生页面并挂入 `overlayStack`（每完成一页即把 `resolveWorkspaceOverlayForHref` 中对应 `/settings/*` 路由切换至原生页）：
  - `SettingsRootScreen.tsx`（4 组卡片，仅 `用户` 按管理员角色过滤，展示通用/默认模型/版本摘要）；
  - `SettingsGeneralScreen.tsx`（3 段式外观 `SegmentedButton`、4×2 色卡主题网格[Android 12+ 标注系统取色]、4 档字号 `Slider`+预览[纯 Cookie]、语言单选[联动 JS/Kotlin/WebView]、通知开关、清除网页缓存[仅 `clearWebCache`]；通过 DB/Cookie + 单一 `refresh` 同步聊天页）；
  - `SettingsModelsScreen.tsx`（4 槽位 `chat`/`title`/`compression`/`translation` 复用 `ListSheet`、**加载与保存期间禁用全部选择器与重置按钮**、广播 `invalidate(["preferences"])`）；
  - `SettingsAccountScreen.tsx`（修改密码 + TOTP 2FA 开启/二维码 `<SvgXml>`/密钥复制/6 位验证[不触发退登]/展示恢复码+`revoke-other-sessions`/恢复码展示期间经 `overlayBackGuardRef` 二次确认/重生成恢复码/关闭）；
  - `SettingsSharesScreen.tsx`（列表、复制链接、调用 P3 `shareLink`、公开/仅站内切换、撤销确认并广播 `invalidate(["files"])`）；
  - `SettingsAboutScreen.tsx`（品牌头、客户端版本与进入时拉取的 `/api/health` 服务端版本、复制版本信息、手动检查 GitHub 更新、项目链接）。
- [x] 在 `WorkspaceHub.tsx` / `HubSheets.tsx` 中删除 `TempSettingsMenuSheet`，底部齿轮改开 `SettingsRootScreen`。

### 阶段 E · 共享助手操作层、助手管理、原生记忆与原生知识库（提交点 5）
- [x] 新增 `src/features/assistants/useAssistantActions.tsx`：统一持有 `AssistantActionSheet`、删除助手确认（含活跃助手回退与 `invalidate(["assistants"])`）与 ZIP 导入（`File.pickFileAsync` + `importConversationZip`，Hub 展示**非阻塞提示条**，401 调 `notifyUnauthorized`，导入成功刷新列表，**仅当仍连同一服务器且用户仍停在导航页或「全部助手」页时自动跳转新话题，否则仅提示「导入成功」**），同时供 `WorkspaceHub` 与 `AllAssistantsScreen` 复用。
- [x] 实现 `src/features/assistants/` 其余 4 个原生页面并挂入 `overlayStack`：
  - `AllAssistantsScreen.tsx`（全部助手卡片 + 复用共享操作菜单 + 新建入口）；
  - `AssistantEditorScreen.tsx`（Emoji 网格+输入、名称、提示词、默认模型复用 `ListSheet`、默认折叠高级参数、**未保存改动经 `overlayBackGuardRef` 二次确认**、广播 `invalidate(["assistants"])`）；
  - `AssistantMemoryScreen.tsx`（容量条与满额提示、带 `version` 编辑/409 留稿/带 body 删除、来源重校验直跳 `/assistant/[aid]/[tid]?m=<groupId>&v=<messageId>`）；
  - `AssistantKnowledgeScreen.tsx`（文档列表与 `coverage` 警告、`File.pickFileAsync` + `resolveContentUriMeta` + `UploadTask` 两路上传进度、`openAuthenticatedFile` 查看原文、删除确认、广播 `invalidate(["knowledge", "files"])`）。
- [x] 更新 `WorkspaceHub.tsx` 与 `HubSheets.tsx`：助手栏末尾接入 `+` 与「全部助手」；`AssistantActionSheet` 接入完整菜单（编辑/记忆/知识库/导入 ZIP/删除）。

### 阶段 F · Web 嵌入视觉消痕走查、规格同步与自动化/模拟器验收（提交点 6）
- [x] Web 端极简嵌入消痕修补（严格限定 `html[data-embed="mobile"]`）：
  - [ProviderConfigsScreen.tsx](../../../src/components/provider/ProviderConfigsScreen.tsx) 移动端内联返回按钮添加 `data-slot="provider-mobile-back"`；
  - [globals.css](../../../src/app/globals.css) `html[data-embed="mobile"]` 隐藏 `[data-slot="provider-mobile-back"]` 并为 `[data-slot="dialog-content"]` 增加 `max-height: calc(100dvh - 2rem); overflow-y: auto;`；
  - 逐页在模拟器浅/深色及 `default`（Material You）/ 预设主题下走查 5 个嵌入设置页，修补任何发现的断层（自动化层已完成；真机/模拟器视觉走查留待人工验收）。
- [x] 同步规格文档：[demo-mode.md](../../spec/backend/demo-mode.md) 与 [native-expo.md](../../spec/guides/native-expo.md)（补充 `health.demo` 与 P4 契约；演示模式不写入 README、`.env.example` 与 changelog）。
- [x] 运行 Web 全量门禁（含 `pnpm check:themes`）与 Expo 全量 `typecheck` / `test` / `prebuild` / Gradle JUnit & Debug 构建（全部通过；设备实测见第 4 节）。

---

## 2. 自动化验证命令

```bash
# Web 全量门禁
pnpm lint
pnpm typecheck
pnpm check:themes
pnpm test

# Expo TypeScript 与 Vitest 单测
pnpm --dir native/mobile-expo typecheck
pnpm --dir native/mobile-expo test

# 重新生成 Android 工程 + Kotlin JUnit 单测 + Debug APK 编译
pnpm --dir native/mobile-expo run prebuild -- --clean
cd native/mobile-expo/android && ./gradlew :pika-webview:testDebugUnitTest assembleDebug
```

---

## 3. 模拟器验收清单（一轮主流程 + 关键风险点）

1. **演示站拦截**：
   - 添加演示站以及连接已保存的演示站，均展示「请用浏览器访问」提示页（不显示「需要升级服务端」），并可正常切换或删除服务器。
2. **设置中心与 5 个原生二级页主流程**：
   - 核对管理员/普通用户菜单过滤（`用户` 仅管理员可见）；验证返回链 `服务商详情 → 服务商列表 → 设置页 → 导航页 → 聊天页 → 退出桌面`；
   - **通用**：外观/预设、字号滑块（纯 Cookie 读写，重启前后与网页一致）、切换中英文（验证首帧登录页、原生页、非组件 Toast/Kotlin「打开方式」/通知渠道名与聊天页同步更新，且本地无值时优先沿用已有 `NEXT_LOCALE` Cookie 并落盘）、通知开关、清除网页缓存（**验证清除后先前复制的图片仍可粘贴**）；
   - **默认模型**：4 槽位选择/自动/全部重置（保存期间禁用全部选择器）并广播 `preferences`；
   - **账户与 2FA**：修改密码不退登；开启 2FA（QR 码、复制密钥、**故意输错 6 位码验证不退登**、输对后展示恢复码并验证返回二次确认）、重生成恢复码、关闭 2FA；
   - **我的分享与关于**：列表/复制/P3 系统分享/公开与仅站内切换/撤销；关于页拉取服务端版本、复制版本信息、检查 GitHub 更新。
3. **助手管理、原生记忆与原生知识库主流程**：
   - 全部助手与新建/编辑助手（未保存改动按返回键弹确认）、删除确认；导入含附件 `.zip` 导出包（非阻塞提示、无超时断链、导入成功且停留在导航页/全部助手页时自动跳转新话题显示附件，切走时仅刷新并提示成功）；
   - 原生记忆：容量条与满额提示、编辑/409 冲突留稿/删除、点击来源重校验直跳 `/assistant/[aid]/[tid]?m=<groupId>&v=<messageId>`；
   - 原生知识库：`expo-file-system` 选中文文档验收代理上传与 S3 POST 直传（含失败清理单测与 401 退登）、`coverage` 警告、P3 `openAuthenticatedFile` 打开原文、删除。
4. **5 个嵌入设置页视觉走查与卸载 `invalidate`**：
   - 浅/深色 + `default`（Material You）/ 预设主题走查服务商（含详情无双返回键）、搜索、技能与 MCP、文件、用户，弹窗不因软键盘裁切；
   - 在嵌入页修改配置后通过常规返回与**点通知直接离开**两种路径返回聊天页，验证缓存均即时刷新且不破坏临时对话/生成流；聊天页点 MCP 重新授权链接由嵌入容器打开不带走聊天页。

---

## 4. 验收记录（2026-12-27，Android 16 / API 36 模拟器，Debug 包）

**已通过**

- 自动检查：Web `lint` / `typecheck` / `check:themes` / 2629 项测试，Expo 类型检查与 41 项测试，Kotlin 单测与 Debug 构建。
- 演示站：添加时与连接已保存的服务器时均被拦截，并可进入管理服务器页。
- 助手编辑：未保存改动的返回确认、参数范围校验、保存期间拦截返回。
- 账户：密码过短提示；2FA 开启、输错验证码不退登、恢复码离开确认、重新生成与关闭。
- 知识库：中文文件名代理上传、上传中离开确认与取消；ZIP 导入含附件并自动跳转，编辑助手时不跳转。
- 其他：连点主题与失败回退、语言/字号/主题重启后保留、默认模型保存期间禁用、我的分享、检查更新、关闭服务商页后聊天页刷新模型数据。
- 返回链：服务商详情 → 服务商列表 → 设置页 → 导航页 → 聊天页 → 桌面，系统返回逐级正确；详情页的顶栏返回也回到列表。
- 知识库原文可经系统「打开方式」打开，内容完整；记忆 409 冲突时弹窗与草稿保留并提示原因；清除网页缓存后，先前复制的图片仍可粘贴。
- 用户手动确认：从记忆来源跳到对应消息；搜索、技能与 MCP、文件、用户 4 个嵌入页的外观。

**未测**

- S3 POST 直传（仅单测覆盖）。
- 点通知离开嵌入页后的缓存刷新；聊天页的 MCP 重新授权链接。
- 30 秒请求超时、切换服务器后旧主题请求失败（仅核对代码）；Android 17 与实体机。
