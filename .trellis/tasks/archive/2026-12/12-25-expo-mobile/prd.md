# 移动端迁移到 Expo 与原生界面重构（总任务）

将 Android 移动端从现有 Capacitor 壳（`native/mobile`）迁移到 Expo（SDK 58 基线，P1 开工前核对 SDK 59 是否已入 `latest` + `@expo/ui` Jetpack Compose + 自研 Kotlin WebView 原生模块），保留聊天页主体为常驻 WebView，以全新设计的现代 Material 3 原生界面承载外围页面、助手记忆/知识库与全量聊天工具栏弹层，并通过轻量 Web 嵌入兼容层统一内嵌设置页视觉，最终完成 Capacitor 全能力平替与发布切换。

> 规格权威说明：全部视觉、交互与状态细节以 **[ui-spec.md](research/ui-spec.md)** 与本文档为准；[ui-prototype.html](research/ui-prototype.html) 为前期确认视觉气质与主布局的静态交互参考原型，不再随细部契约变更重复维护。

## 阶段与子任务映射

子任务严格按 **P1 → P2 → P3 → P4 → P5** 顺次交付与验收（无循环依赖）；本总任务持有整体需求、UI 规格、[跨阶段技术设计](design.md) 以及最终跨子任务集成验收。

| 阶段 | 子任务 | 核心成果 | 前置依赖 |
| --- | --- | --- | --- |
| P1 | [12-25-expo-mobile-foundation](../archive/2026-12/12-25-expo-mobile-foundation/prd.md) | Expo CNG 并行工程骨架（开发包名 `io.github.jasonzzx.pikachat.dev`，`pnpm-workspace.yaml` 配 `nodeLinker: hoisted`）、自研 Kotlin WebView 模块（Profile 隔离/全角色安全注入与角色过滤/Cookie 读写落盘/`SharedPreferences("pika")` 兼容读写/崩溃与外链处理/附件 `onShowFileChooser`/网页确认式侧滑）、`GET /api/health` 增加 `mobileApi: 1`、`GET /api/account/preferences`、Web 嵌入模式与 `data-embed="mobile"` 兼容层、网页侧 `/settings/*` 拦截、`NavigationProvider` 按 `data-embed` 分层收口、`prebuild` 脚本将 `theme-tokens.css` `oklch` 转为十六进制生成预设色板 | 无（规划审批通过即启动） |
| P2 | [12-25-expo-mobile-core-nav-chat](../archive/2026-12/12-25-expo-mobile-core-nav-chat/prd.md) | 原生服务器管理与 `mobileApi` 能力门禁、WebView 登录与会话失效同步、全屏原生导航页（含「等待确认 / 生成中 / 草稿 / 相对时间」态与聊天→原生同步刷新）及双向跟手侧滑、全局搜索（含同话题命中切换）、冷启动恢复、分层返回栈、基础临时 `embed` 设置容器（`60dp` 顶栏+返回+承载 `/settings/*`）、11 个厂商矢量图标、方案 C 聊天工具栏全量原生弹层（实时事件流含 `onClose` + `AnimatedVisibility` / `animateContentSize` 下钻动画）与原生单图全屏预览器（缩放/复制/编辑此图） | P1 |
| P3 | [12-25-expo-mobile-capabilities](../archive/2026-12/12-25-expo-mobile-capabilities/prd.md) | Capacitor Android 系统能力完整平替：后台保活前台服务（`GenerationKeepAliveService`）、`notify` + `setGenerating` 通知与审批提醒（应用在前台时不发系统通知，冷/热点击防丢失与防重放）、WebView 能力检查与 LAN 权限接入服务器管理、切服/删服/退登临时对话清理、统一应用内带登录附件与知识库原文打开/下载保存（API 37+ LAN 天然可用）、`shareLink`/`shareFile`/`saveFile`（接通 P2 图片预览的保存相册与系统分享）、MCP OAuth（依托 P2 基础 `embed` 容器验收） | P2 |
| P4 | [12-25-expo-mobile-settings-assistants](../archive/2026-12/12-25-expo-mobile-settings-assistants/prd.md) | 原生设置中心与 5 个原生二级页（通用/默认模型/账户 2FA/我的分享/关于）、助手编辑与全部助手、**原生助手记忆与知识库管理**（来源直跳聊天、普通与 S3 POST 直传上传、复用 P3 打开原文）、5 个嵌入设置页视觉消痕走查与关闭后的跨实例 `invalidate` 缓存同步 | P3 |
| P5 | [12-25-expo-mobile-cutover](../12-25-expo-mobile-cutover/prd.md) | 用 Expo 工程替换 `native/mobile` 并删除 Capacitor（`native/mobile` 移出 `native/pnpm-workspace.yaml` 保持独立，包名切回 `io.github.jasonzzx.pikachat`）、同包名签名覆盖安装验收（直接沿用 `SharedPreferences("pika")`）、R8 + 资源压缩 + `useLegacyPackaging` + **`arm64-v8a` 与 `armeabi-v7a` 双架构分包发布**、更新 CI/Release 工作流与 `native-shell.md`/双语 README | P4 |

## 技术基线与已有证据

- **前置验证**（[12-22-native-tauri-expo-spike](../archive/2026-12/12-22-native-tauri-expo-spike/research/phase2-expo.md)）：已在 Android 16 模拟器与实体机（vivo V2419A）验证 Expo SDK 58 + `@expo/ui` + 自研 Kotlin WebView 模块，以及 `fetch` + `credentials: "omit"` 透传 Profile Cookie（AC8）。标准 `react-native-webview` 缺少 `WebViewCompat.setProfile` 与 `addDocumentStartJavaScript`，不采用。
- **工程管理方式**：采用 Expo CNG（`expo prebuild` 生成 `android/`，不提交 git）；因 React Native 需要 `nodeLinker: hoisted`，P5 切替后将 `native/mobile` 移出 `native/pnpm-workspace.yaml` 保持独立工作区与锁文件。
- **双向版本兼容**：
  - **旧客户端连新服务端**：`window.pikaNative.mobile`、`pika_embed=mobile`、`GET /api/account/preferences` 与 `health.mobileApi` 严格向后兼容，普通浏览器、Tauri 桌面端和旧 Capacitor 客户端零破坏。
  - **新客户端连旧服务端**：`GET /api/health` 新增整数能力号 `mobileApi: 1`（不依赖发版时才改动的 `package.json` 版本号，确保开发期 `1.3.0` 本地服可直接连接）。添加服务器与每次重连检测到缺失 `mobileApi` 或 `< 1` 时，**直接拦截连接并提示升级服务端**（允许返回管理/切换其他服务器）。

## 核心产品与 UX 需求

- **R1 · 平台与认证模型**：仅覆盖 Android（包名 `io.github.jasonzzx.pikachat`）。登录、注册、初始 Setup 与 2FA 沿用 WebView 加载现有认证页，以 per-origin WebView `Profile` 的 Cookie 作为唯一会话真源；原生端用 `fetch`（`credentials: "omit"`）带 Profile Cookie 与 `Origin` 请求 `/api/**`。**App 不支持连接演示站（`DEMO_MODE`），连接时按 `health.demo` 拦截并提示使用浏览器访问。切换服务器保留各服务器 Profile 登录态，仅在删除服务器或变更其规范化 origin 时清理 Profile。**
- **R2 · 主屏、冷启动优先级与全屏原生导航页**：
  - 主屏为常驻 WebView 聊天页。冷启动打开目标严格按优先级：**点击通知携带的 `(serverId, path)` > 30 分钟内退到后台的最后活跃非临时话题 > 当前助手新对话草稿（`/assistant/<assistantId>`）**（已删话题由服务端页面自动重定向至新对话草稿，壳端无需重复写回退逻辑）。
  - 导航形态为**全屏原生导航页**（无底部 Tab）：顶栏（`60dp`）左侧服务器切换胶囊、右侧搜索图标与返回聊天按钮；其下横向助手胶囊条；主体为当前助手收藏与分页话题分层卡片（状态优先级：**等待确认 > 生成中 > 草稿 > 相对时间**）+ 右下角「新对话」FAB；底栏左侧账号菜单、右侧快捷深浅切换与设置入口。
  - **双向跟手侧滑**：视差 `-20% → 0%`。聊天正文非左边缘（`> 32dp`）右滑采用**网页确认式放行**（默认不拦截，网页 `touchstart` 确认同时满足非可左滚祖先、非 `touch-action: none/pan-x` 画布如 Mermaid、无浮层、无激活文本选区后发信号允许原生接管，根除竞态误触）；导航页主体左滑跟手回聊天（避开顶部助手横滑栏）。
  - **Android 系统返回顺序**：尊重系统 IME 优先级，按 **`软键盘（系统优先收起）→ 弹层内下钻返回（`@expo/ui` Compose `BackHandler`）/ 关闭弹层 / 关闭图片预览 → 细分设置（含设置/认证页内的子路由如服务商详情、注册/2FA）→ 设置页（或搜索/服务器管理）→ 导航页 → 聊天页（复用 `navigation` + `overlay-dismiss.ts` 先关页内浮层）→ 退出回到桌面`**。
- **R3 · 聊天页顶栏、链接拦截与全量原生弹层（方案 C）**：
  - 保留 WebView 绘制聊天 `InsetHeader`，嵌入态对齐 **`60dp`**，副标题展示当前模型与服务商；输入框不显示 `AssistantPicker`，模型按钮保持仅图标（`iconOnly`）。聊天页内 `/settings/*` 链接（含 `ExtensionToolCall.tsx:89`）拦截转交原生打开，不带走常驻聊天 WebView。
  - 聊天工具栏全部弹窗与图片查看 100% 原生实现：
    1. **列表/分组单选 Sheet**：模型选择（紧凑单行：左厂商矢量图标 [对齐 `marks.tsx` 11 个品牌] + 模型名，右上下文 + 视觉 `Eye`/灯泡 `Lightbulb` 推理/生图 `Image` 图标，无打勾仅 `primaryContainer` 高亮，带搜索）、推理强度、翻译语言、左右气泡对话目录；
    2. **复合工具与参数面板 Sheet**：工具总面板采用**事件驱动实时会话**（含 `onAction` 与 `onClose` 清理回调，下钻使用 `@expo/ui` `AnimatedVisibility` + `animateContentSize` 做横向滑动与高度平滑过渡）、生图参数面板；附件选择由 Kotlin `onShowFileChooser` 直接弹原生 M3 Action Sheet（零 Web 改动）；
    3. **原生单图全屏预览器**：双指/双击缩放、下滑关闭、复制图片（`FileProvider` URI）、编辑此图（`canEdit` 回传聊天输入框），以及（P3 接入）保存相册与系统分享；图片单跳带 Cookie 下载、3xx 重定向去 Cookie 落盘缓存后渲染。
- **R4 · 原生设置中心、助手记忆/知识库与嵌入页承载**：
  - 原生实现：设置主菜单、5 个原生二级页（通用、默认模型、账户与 2FA、我的分享、关于与手动检查更新）、助手编辑与全部助手、**原生助手记忆**（`GET /api/assistants/[id]/memories`、`PATCH`/`DELETE /api/assistants/[id]/memories/[memoryId]`，含容量条与来源直跳常驻聊天页）及**原生助手知识库**（支持代理上传与 S3 预签名 POST 表单直传 [`file` 字段置末] 及失败取消预留、复用 P3 打开原文）。
  - 保留 WebView 嵌入承载（原生 `60dp` `TopAppBar` + 临时 `role="embed"` WebView，用完销毁）：服务商、搜索、技能与 MCP、文件、管理员用户。
  - **三端双向同步与角色隔离**：三种 WebView 角色均注入基础 `PikaNative` 避免空调用崩溃，由原生端按角色丢弃非 `chat` 实例的 `notify`/`setGenerating`/`setTemporaryTopic`（`mobile` 仅注入 `chat`）；双向同步涵盖「聊天 → 原生」（导航页每次显示及 `reportChatState` 变更时刷新）、「原生 → 聊天」与「嵌入设置关闭 → 聊天/原生」（经 `invalidate(domains)` 广播，原生删当前话题时令聊天页切新对话）。
- **R5 · 现代 Material 3 视觉、7+1 主题与嵌入视觉兼容层**：
  - 现代 Material 3 柔和分层，矢量图标（Emoji 仅用于助手头像），热区 ≥ 48×48dp，支持 `zh-CN` / `en`。
  - `default` 主题在 Android 12+ 启用系统 Material You 动态取色并同步成对色彩到全部内嵌 WebView；7 套预设在**构建期从 `src/app/theme-tokens.css` 生成且不提交 git**（未知预设回退 `default`）；后端补 `GET /api/account/preferences`。
  - Web 端基于 `pika_embed=mobile`（`data-embed="mobile"`）落公共视觉兼容层（详见 [ui-spec.md §6](research/ui-spec.md#6-嵌入-webview-视觉兼容层data-embedmobile)）。
- **R6 · Android 系统能力平替**：沿用 `notify` + `setGenerating` + `GenerationKeepAliveService` 后台保活与通知（**应用处于前台时无论停留在聊天页、导航页还是设置页均不发系统通知**，仅在后台/锁屏时推送），完整平替附件与知识库原文打开/下载保存（应用内带 Cookie 直下并支持 API 37+ LAN）、MediaStore 保存与系统分享、MCP OAuth、WebView 检查与 LAN 权限、临时对话清理与手动检查更新。
- **R7 · 零迁移平滑切替与双架构分包发布**：直接读写原 `SharedPreferences("pika")` 键名实现覆盖安装无损兼容；正式发布启用 R8 + 资源压缩 + `useLegacyPackaging`，**同时产出 `arm64-v8a` 与 `armeabi-v7a` 两个签名分架构 APK**（不发通用大包）。

## 范围之外（Out of Scope）

- 聊天页主体（消息渲染、Markdown/代码/公式/工具卡片、输入框核心编辑与 `/` 斜杠补全）重写为原生；
- 登录/注册/初始 Setup/2FA 重写为原生；
- 在 Expo App 中连接演示站（`DEMO_MODE` 仅支持浏览器访问）；
- 服务商配置、搜索服务商、技能与 MCP 编辑、文件管理、管理员用户管理、公开分享页与长图/HTML/ZIP 导出管线重写为原生；
- 图片预览多图切换（聊天页当前仅单图预览，多图仅用于留存 WebView 的文件管理页）；
- 兼容缺少 `mobileApi` 的旧服务端；
- iOS 原生 WebView 模块、SwiftUI 分支与 iOS 构建发布。

## 跨子任务集成验收标准

全部子任务完成不自动等同总任务验收通过，须在真机与模拟器上逐项核验：

- [x] **AC1 · 能力门禁、启动优先级与手势**：缺失 `mobileApi` 的旧服务端被明确拦截；冷启动严格遵循 `通知直达 > 30 分钟内原话题 > 新对话`；聊天 ↔ 导航页双向跟手侧滑不与代码块/表格及助手横滑栏冲突；切话题复用常驻 WebView 不闪旧页、后台继续流式；系统返回严格满足 `软键盘 → 弹层下钻/关闭/图片预览 → 细分设置（含设置/登录子页）→ 设置页 → 导航页 → 聊天页（先关浮层）→ 退出桌面`。
- [x] **AC2 · 全量弹层、原生记忆/知识库与视觉统一**：输入框工具栏全部走原生 M3 Sheet（下钻带动画、工具开关实时生效且关闭正确清理、模型单行紧凑+11 厂商图标+灯泡推理图标）；单图预览支持缩放/复制/编辑此图/保存/分享且重定向不泄露 Cookie；原生记忆来源直跳聊天、知识库普通与 S3 POST 直传上传及原文打开正常；在 `default`（多套壁纸）及预设主题浅深色下，原生页、聊天页与嵌入设置页无双顶栏与色差断层。
- [x] **AC3 · 三端状态双向同步与隔离**：聊天页新建话题/生成标题后导航页及时刷新；嵌入设置页改服务商/MCP/搜索后聊天页刷新且绝不覆盖聊天临时对话/生成态或抛出空方法错误；服务商详情与注册/2FA 页内返回正常；导航页删当前话题聊天页切新对话；聊天页点 `/settings/*` 链接由原生打开；同主机不同端口登录隔离、切换服务器不退出登录、仅删服或改 origin 时清 Profile。
- [x] **AC4 · 系统能力平替**：`notify` + `setGenerating` + 前台保活通知、API 36/37 LAN 权限与下载、附件与知识库原文打开/保存/分享、MCP OAuth（含取消与晚返回）、临时对话清理、手动检查更新全部实测通过。
- [x] **AC5 · 兼容、覆盖安装与双架构发布**：Web（含 `health.mobileApi` 与 `GET /api/account/preferences`）与桌面端全量回归通过；旧 Capacitor 签名 APK 覆盖安装新版 Expo APK 无损保留服务器列表与外观；CI 与 Release 工作流绿灯，`arm64-v8a` 与 `armeabi-v7a` 双架构签名 APK 体积达标；`native-shell.md` 与双语 README 已同步更新。
- [x] **AC6 · 公网验收**（由 P3、P5 移入）：用运行包含 `mobileApi` 版本的公网服务端完成连接、登录与附件下载；Android 17 上未授予局域网权限时也不受影响。已发布的服务端（v1.3.0 及更早）没有 `mobileApi`，可以用当前分支自行构建镜像部署，不必等发版；本项完成后再归档总任务。
