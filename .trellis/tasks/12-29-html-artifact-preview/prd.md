# HTML/SVG 代码块预览（轻量 Artifacts）

## Goal

助手写出网页、小工具、图表或 SVG 时，用户现在只能复制代码到别处打开。让用户在聊天里点一下就能运行它，看到效果后继续用对话修改，满意了再下载。

核心原则：**预览是消息的一种展示方式，不是新的数据实体**。不改数据库、不改服务端生成流程、不要求模型支持工具调用，历史消息同样可用。

## Background

- 消息正文由 Streamdown 渲染，自带按语言替换代码块的接口（`PluginConfig.renderers`）；插件集中在 `src/components/chat/markdown-plugins.ts`。
- `Markdown` 组件同时用于聊天页、公开分享页（`src/components/share/SharedConversation.tsx`）、HTML 导出和长图（`HtmlExportHost.tsx`、`ImageCardHost.tsx`）。
- 主站 CSP 目前只有 `frame-ancestors`、`base-uri`、`object-src`（`next.config.ts`），项目里没有任何 iframe。
- 隔离验证见 [research/iframe-isolation.md](research/iframe-isolation.md)。结论：现状下桌面端预览页会不经点击打开系统浏览器；主站加 `frame-src 'none'` 即可拦住，**不需要改原生代码**。

## Requirements

- **R1 入口**：语言为 `html`、`svg`，或 `xml` 且内容是 SVG（允许前面有 XML 声明、注释、DOCTYPE）的代码块，语言名大写同样识别，写完后在右上角操作区出现「预览」按钮；生成中或被截断的代码块没有按钮。原有的下载、复制按钮和高亮不变。
- **R2 点击才运行**：打开话题、生成结束、刷新应用都不会自动运行代码。
- **R3 布局**：视口宽度 ≥ 1280px 时，聊天区右侧分栏，各占一半；更窄时预览盖住整个聊天区（手机上即全屏）。两种形态是同一个组件，改变窗口宽度时不重新运行。不做拖拽调宽。
- **R4 操作**：预览栏提供刷新（重新运行）、复制代码、下载原始代码（`preview.html` / `preview.svg`）、关闭。Android 返回键、桌面端后退和 Escape 可以关闭。
- **R5 替换与关闭**：点另一个代码块的「预览」在同一栏里替换；再点同一个代码块会重新运行；切换话题、从搜索结果跳到某条消息时自动关闭。模型给出新版本时不自动切换。
- **R6 滚动位置**：打开分栏后，被点击的代码块仍在视野内；列表原本贴底跟随时继续贴底。
- **R7 隔离**：预览内容读不到登录状态、聊天数据和主站页面，调用不了桌面端与 Android 的原生接口，不能弹窗、下载或跳转到外部网址。
- **R8 联网**：只能从固定名单加载脚本、样式和字体：`cdn.jsdelivr.net`、`cdnjs.cloudflare.com`、`unpkg.com`、`cdn.tailwindcss.com`、`code.jquery.com`、`cdn.plot.ly`、`fonts.googleapis.com`、`fonts.gstatic.com`。其他请求（含外部图片、接口请求）一律拦截，不提供开关。
- **R9 兼容**：`localStorage` / `sessionStorage` 可用，数据只在本次运行中有效；页内锚点能滚动，重复点同一个也有效；表单的 `submit` 事件能触发；点外链没有反应，但不破坏预览。
- **R10 范围外的渲染**：公开分享页、HTML 导出、长图仍只显示代码，没有「预览」按钮。
- **R11** 新增文案提供中英文。

## Acceptance Criteria

- [ ] AC1（R1、R2）`html`、`svg`、内容为 SVG 的 `xml` 代码块写完后出现按钮；`js`、普通 `xml`、生成中的 `html`、点停止后没写完的 `html`（刷新后同样）没有；生成期间前面已写完的代码块仍可复制、下载。未点击前页面里没有 iframe。
- [ ] AC2（R3）1280px 以上为左右分栏，以下盖住聊天区；拖动窗口跨过分界时，预览里的计数器状态不丢。
- [ ] AC3（R4、R5）刷新、复制、下载、关闭可用；Escape 与 Android 返回键关闭预览；换代码块时替换；切换话题后关闭。
- [ ] AC4（R6）在长对话中部点「预览」，分栏打开后该代码块仍可见（Chromium 和桌面端 WebKitGTK 各看一次）。
- [ ] AC5（R7）在桌面端（Linux 调试版）运行会自行跳转、刷新跳转、内嵌外部页面的 HTML：不打开系统浏览器，外部站点收不到请求。
- [ ] AC6（R8、R9）Tailwind + Chart.js 页面正常显示；使用 `localStorage` 和表单的待办页可以增删；带锚点导航的落地页可以滚动；点外链后预览还在。
- [ ] AC7（R10）同一段对话的公开分享页、HTML 导出、长图里没有「预览」按钮。
- [ ] AC8 `pnpm lint`、`pnpm typecheck`、`pnpm test` 通过；用 HTTP 请求确认页面响应头含 `frame-src 'none'`，`/api/health` 不含，MCP OAuth 回调页的 nonce 策略不变。
- [ ] AC9 Android 模拟器走一遍：打开、交互、返回键关闭。
- [ ] AC10（需要用户）Windows 实机：预览内调用原生接口失败（检查用 HTML 见 `implement.md`）。

## Out of Scope

- React/Vue 工程编译、多文件项目、在线代码编辑器。
- 模型工具、独立存储、版本树、作品库、独立发布与托管。
- 源码/预览切换（源码就在消息里）、拖拽调宽、自动切到最新版本。
- 公开分享页内运行、HTML 附件预览（用过之后再决定）。
- 生成过程中实时预览。

## Known Limitations

- `alert`、`confirm`、`prompt` 无效；外部图片不显示。
- 不支持滚动锚定的旧版 Safari（可能包括旧系统上的 macOS 桌面端）打开分栏后，阅读位置会偏移。
- 死循环的代码会卡住整个页面，需要刷新应用；因为 R2，刷新后不会再次卡住。

## Notes

- 目标版本 1.5，不进 1.4.0。从 `dev-v1.4` 新开 `feat/html-artifact-preview` 分支开发。
