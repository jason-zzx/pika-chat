# 对话分享第二期（分发形态与可见范围）

## Goal

在第一期（`11-30-chat-share`）的导出和公开快照链接之上，让分享内容以更多形式离开实例（二维码、系统分享面板、ZIP、图片长卡片），并让分享者控制链接的可见范围。本期只产出只读内容，不在任何其他用户名下写数据。

## Scope（2026-11-30 / 12-01 确认）

- 纳入：二维码、系统分享面板、仅本实例登录用户可见、ZIP 导出、图片长卡片，以及顺带修复 Android 应用里的导出保存。
- 移到第三期 `12-01-chat-share-p3`：JSON 导出与重新导入、复刻后继续对话。
- 明确不做：浏览次数、密码访问、OG 链接预览（`/s/[id]` 保持只输出 `<title>` + noindex + no-referrer）、PDF 导出、按翻译语言分享。

## Background

- 第一期产物：`shares` / `share_file_refs`（`src/server/db/schema/share.ts`，迁移 `0005`）；`buildShareMessages` / `isShareable` / `sharesToMarkdown`（`src/lib/share/content.ts`，白名单，任何新形态必须复用）；`SharedConversation`（公开页与 HTML 导出共用）；HTML 导出（`src/components/share/export-html.ts`、`HtmlExportHost` 离屏渲染）；多选模式与 `ShareSelectionBar`、`CreateShareLinkDialog`、`SharesScreen`。契约与坑见 `.trellis/spec/backend/chat-share.md` 与 `frontend/component-guidelines.md`「Share selection mode」。父任务 `11-30-chat-share-epic` 的 Cross-Phase Decisions 沿用。
- 第一期提交只在 `feat/chat-share`，未合并到 `main`；线上不存在第一期分享数据。
- 依赖现状：`qrcode@1.5.4` 已是依赖（2FA 服务端生成 SVG，`src/server/services/two-factor.service.ts:25`）；`jszip` 已是依赖；客户端可经 `/api/files/[id]?relay=1` 同源拉文件；无截图依赖；复制图片到剪贴板已有先例（`src/components/common/ImagePreviewDialog.tsx:404`）。
- 原生壳：
  - Android 远程页拿不到 Capacitor 桥，能力都经 `window.pikaNative` 注入脚本 → `RemoteBridge.kt` 的 `{type}` 消息（`RemoteBridge.kt:67`）；新方法须在 `src/global.d.ts`、注入脚本、原生处理三处同时扩展并对老壳保持可选（`.trellis/spec/guides/native-shell.md`）。已有 `FileProvider`（`AndroidManifest.xml:34`）与 `ACTION_VIEW` 打开附件流程；androidx.webkit 1.14.0。
  - **现有缺口**：Android 壳的下载只接受同源 `/api/files/<id>`（`PikaHostPlugin.isAttachment`，`PikaHostPlugin.kt:249`），第一期 `.md` / `.html` 导出走 Blob + `<a download>`（`export-html.ts:154`），在 Android 应用里点了没有反应。
  - 桌面 Electron（45.5.0）：普通下载走默认保存流程（`native/desktop/src/main.ts:516`），Blob 下载可用；`ShareMenu` 只支持 macOS（`SharingItem { filePaths, texts, urls }`）；系统分享面板是 Chrome 浏览器层实现，Electron 不能依赖 `navigator.share`。
- 本地使用：桌面客户端在本机启动内置服务器时固定带 `LOCAL_MODE=1`（`native/desktop/src/local-server.ts:134`），服务端用 `isLocalMode()`（`src/server/env.ts:102`）判断；连接远程服务器时不带。已有隐藏模式：`SettingsNav` 的 `remoteOnly`（`src/components/layout/SettingsNav.tsx:35`），账号 / 用户页本地模式重定向。
- Demo 模式：`DEMO_MODE` / `isDemoMode()`（`src/server/env.ts:98`）；访客是其中的 anonymous 会话。
- 会话：`resolveActor(headers)` 返回 `{ userId, role, isGuest }`，封禁用户解析为未登录（`src/server/auth/actor.ts:36`）。登录页目前没有回跳参数（`src/app/(auth)/sign-in/page.tsx` 只读 `admin`），登录成功固定 `completeAuth()` → `/`。

## Requirements

### R1 二维码（D7）
- 创建链接成功后，二维码显示在链接下方；「我的分享」每行新增「二维码」操作，以对话框显示。
- 浏览器端用 `qrcode` 生成 SVG，不加服务端接口；只供扫码，不提供保存。
- 仅本实例分享同样显示；本地使用时没有链接，自然没有二维码。

### R2 系统分享面板与文件保存（D1、D2）
- 链接和文件都能分享：
  - 链接：创建链接成功后、「我的分享」每行，提供「分享」。
  - 文件：图片长卡片和 ZIP 生成后可分享（在生成完成后出现的对话框里点击，保证浏览器要求的用户手势）。
- 显示规则：浏览器按特性检测（链接看 `navigator.share`，文件看 `navigator.canShare({ files })`），不按设备类型判断；在任何原生壳内只看 `pikaNative` 是否提供对应方法。
- Android 应用：`pikaNative` 新增可选的分享链接、分享文件、保存文件。保存不弹选择器（2026-12-01 调整，原为系统「另存为」）：Android 10 及以上长图直接存入相册 `Pictures/Pika Chat/`，`.md` / `.html` / ZIP 存入 `Download/Pika Chat/`，均无需存储权限，完成后提示保存位置；Android 7–9 写公共目录需要存储权限，仍走系统「另存为」。第一期 `.md` / `.html`、本期 ZIP、长图在 Android 应用里都能真正保存。老壳没有这些方法时隐藏分享按钮，下载行为与现在相同。
- 桌面应用：macOS 通过 `ShareMenu` 实现同样的分享链接、分享文件（D2）；Windows / Linux 不提供，分享按钮隐藏。用户暂时无法测试 macOS，验收只到代码实现 + 类型检查 / 构建通过。
- 复制链接、二维码、下载在所有端保留。

### R3 PC 客户端本地使用时不支持链接分享（D3）
- `LOCAL_MODE` 开启时：不显示「创建链接」；「我的分享」设置页隐藏（`remoteOnly`）且直接访问时重定向到通用设置；服务端拒绝创建分享和修改可见范围。
- 导出（复制、`.md`、`.html`、ZIP、长图）与文件分享不受影响。PC 客户端连接远程服务器时不受影响。不做任何域名检测。

### R4 仅本实例用户可见（D4）
- 创建链接对话框新增「可见范围」：公开 / 仅本实例用户，默认公开。
- Demo 模式下不提供该选项，所有分享一律公开（服务端强制）；「我的分享」也不显示切换。
- 「本实例用户」= 任何已登录会话，不新增身份区分。若某实例先有仅本实例分享、后来才开启 `DEMO_MODE`，访客登录后也能看到——接受。
- 未登录访问仅本实例分享：页面只显示「此分享仅本实例用户可见」+ 登录按钮，不显示标题和内容；登录（含两步验证）后回到该分享。
- 分享文件路由、`GET /api/shares/[id]` 使用同一规则，未登录则拒绝且不触碰存储。
- 「我的分享」可切换公开 / 仅本实例，链接不变；列表显示当前可见范围。有效期仍不可修改。
- 第一期已创建的分享保持公开。

### R5 ZIP 导出（D6）
- 「导出」菜单新增「ZIP（Markdown + 附件）」。
- 包内 `<话题标题>.md` + `files/`；Markdown 中文件链接为相对路径 `files/<文件名>`（单独 `.md` 导出仍用绝对地址）。
- 助手生成的图片始终打包；用户附件仅在附件开关打开时打包，关闭时同 `.md` 显示「附件未分享」占位。
- 文件名用原名、去除非法字符、重名加序号（`a.png`、`a (2).png`）。
- 可下载（Android 走保存桥）及按 R2 分享文件；不含 HTML / JSON。

### R6 图片长卡片（D5）
- 「导出」菜单新增「图片」。
- 内容规则与导出、链接一致，附件开关生效；头部为话题标题、助手图标与名称，底部一行「Pika Chat」；不放二维码和链接（不隐式创建公开链接，本地使用时同样可用）。
- 固定手机阅读宽度（约 480 CSS px，2 倍像素输出），跟随当前主题；代码块与宽表格换行或缩小，不出现横向截断。
- 过长时先自动降低像素倍率；降到下限仍超出浏览器画布上限时提示「内容太长，请减少选择的消息」，不生成，不拆多张图。
- 生成后弹出预览：保存图片、复制图片（不支持写图片剪贴板的环境隐藏）、分享（按 R2）。
- 新增一个前端 DOM → 图片依赖；KaTeX / Mermaid / 代码高亮保真度在实现中先做验证关卡。

## Acceptance Criteria

- [ ] AC1（R1）创建链接成功后能看到二维码，手机扫码打开的就是该分享；「我的分享」里每个分享都能打开二维码对话框；二维码在深色主题下也能被扫出。
- [ ] AC2（R2）支持 Web Share 的浏览器（如手机 Chrome / Safari）里，创建链接后和「我的分享」里点「分享」调起系统面板；不支持的浏览器（如桌面 Firefox）不显示该按钮。新版 Android 应用里点「分享」调起系统分享面板，内容是完整链接。
- [ ] AC3（R2）新版 Android 应用里（Android 10+）：长图保存后出现在相册 `Pika Chat` 相簿，`.md`、`.html`、ZIP 保存到 `Download/Pika Chat/`，不弹选择器，提示保存位置，打开内容正确；重名时由系统自动编号；Android 7–9 走「另存为」；ZIP 与长图可以通过系统面板分享给其他应用（如发送到聊天软件）。旧版 Android 应用里不出现分享按钮，其余功能不报错。
- [ ] AC4（R4）普通实例上创建链接默认「公开」，可改为「仅本实例用户」；Demo 模式实例上看不到该选项，即使请求里传 `instance`，存下来的也是 `public`。
- [ ] AC5（R4）仅本实例分享：未登录浏览器打开 `/s/<id>` 只看到「仅本实例用户可见」和登录按钮，页面源码里没有分享标题和消息；登录（含开启两步验证的账号）后回到该分享并看到内容；未登录请求 `GET /api/shares/<id>` 与分享文件路由返回 401；已登录的同实例其他用户可以正常查看。登录页 `next` 指向非 `/s/<id>` 的地址（如 `//evil.example`、`/settings`）时被忽略，登录后回到首页。
- [ ] AC6（R4）「我的分享」里把公开分享切换为仅本实例后，未登录访问立即被拦截；再切回公开后恢复；链接不变；列表显示当前可见范围。第一期创建的分享在迁移后仍是公开、可访问。
- [ ] AC7（R3）PC 客户端本地使用时：多选栏没有「创建链接」，设置里没有「我的分享」，直接访问 `/settings/shares` 被重定向；直接调用 `POST /api/shares` 与 `PATCH /api/shares/<id>` 返回 403 `share.localMode`；复制、`.md`、`.html`、ZIP、长图导出仍可用。
- [ ] AC8（R5）对含生成图片和用户附件的选择导出 ZIP：附件开关关时，包内只有生成图片，Markdown 中用户附件位置为「附件未分享」；开时附件也在 `files/` 中；同名文件被编号区分；用 Markdown 编辑器（如 Typora / VS Code 预览）离线打开 `.md` 能显示图片。S3 直链模式下同样成功。
- [ ] AC9（R6）对含公式（行内与独立）、Mermaid 图、长代码块、宽表格、生成图片、引用卡片和引用来源的选择生成长图：浅色与深色主题下内容完整、无横向截断、公式与图表正常显示；头部为标题与助手、底部为「Pika Chat」，没有链接或二维码；预览中可保存、复制（支持时）、分享（支持时）。
- [ ] AC10（R6）选择的内容超过画布上限时，提示「内容太长，请减少选择的消息」且不生成；介于两者之间时成功生成（清晰度降低）。
- [ ] AC11 `pnpm lint`、`pnpm typecheck`、`pnpm test`、`pnpm build` 通过；迁移 `0006` 能从空库应用；中英文文案齐全；`native/desktop` 的 `typecheck` 与 `build` 通过；Android 原生代码能编译（工具链不可用时如实报告未运行）。
- [ ] AC12（epic）第一期功能不回退：复制、`.md`、`.html` 导出、公开链接、文件占住语义与第一期一致。

## Deferred

- macOS 桌面应用分享的真机验证（D2，用户暂时无法测试）。

## Out of Scope

- 第三期内容：JSON 导出与重新导入、复刻后继续对话。
- 浏览次数、密码访问、OG 链接预览、PDF 导出、按翻译语言分享。
- 修改分享的内容、标题、有效期（可见范围除外）。
- Windows / Linux 桌面应用的系统分享。
- 长图拆分多张、长图上的二维码 / 链接、二维码保存。
- ZIP 中附带 HTML / JSON。
