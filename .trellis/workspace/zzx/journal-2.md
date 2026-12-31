# Journal - zzx (Part 2)

> Continuation from `journal-1.md` (archived at ~2000 lines)
> Started: 2026-12-20

---



## Session 77: Capacitor 9 升级与 Android 17 局域网适配
<!-- trellis-session: v=2 fp=f3263beabcb27178 -->

**Date**: 2026-12-20
**Task**: Capacitor 9 升级与 Android 17 局域网适配
**Branch**: `dev-v1.3`

### Summary

升级至 Capacitor 9.2.0、AGP 9.4.1 和 Android SDK 37，最低支持 Android 8。支持按需申请局域网权限和从系统设置恢复；Android 17 局域网附件改用应用内流式下载，禁用全局 Cookie 共享并校验文件完整性。同步原生壳规范。Native 30 项测试、Debug 与未签名 Release 构建通过，在 Android 16 和 17 模拟器验证连接、附件下载与重定向 Cookie 隔离。

### Git Commits

| Hash | Message |
|------|---------|
| `657bb8c` | feat(android): upgrade to Capacitor 9 and support Android 17 LAN access |
| `e9eaee9` | docs(trellis): document Android LAN permissions, attachment downloads and cookie isolation |

### Status

[OK] **Completed**


## Session 78: 远程 MCP OAuth 授权与按需续期
<!-- trellis-session: v=2 fp=506b6c9396c0918d -->

**Date**: 2026-12-21
**Task**: 远程 MCP OAuth 授权与按需续期
**Branch**: `dev-v1.3`

### Summary

完成 Web、桌面及 Android MCP OAuth 授权回跳，支持 DCR、预注册客户端、加密凭据和并发续期。同址重新授权保留助手选择，已派发工具不重发。Context7 公网跨源和 Notion 同源联调通过，覆盖真实续期、撤销及隔离。A1–A8 验收通过，根项目 2555 项测试、生产构建及原生测试与构建通过。未测 Windows、macOS 和 Android 实体设备；Android lint 有两项既有翻译错误。

### Git Commits

| Hash | Message |
|------|---------|
| `990d1da` | feat(mcp): support OAuth authorization and automatic token refresh across web and native apps |
| `2fe48d7` | docs(trellis): document MCP OAuth design, security contracts and acceptance results |

### Status

[OK] **Completed**


## Session 79: MCP 非只读工具逐次审批
<!-- trellis-session: v=2 fp=03fae5603caaa6e7 -->

**Date**: 2026-12-21
**Task**: MCP 非只读工具逐次审批
**Branch**: `dev-v1.3`

### Summary

为非只读和未标注的 MCP 工具增加逐次审批、本人可见的完整参数、10 分钟超时、断线恢复及后台提醒，并同步规范。浏览器实测允许、拒绝、停止与并行审批，用户验收通过。精简后 lint、类型检查和 196 项定向测试通过；桌面端及 Android 原生后台通知尚未实机验证。

### Git Commits

| Hash | Message |
|------|---------|
| `c808fe0` | feat(mcp): require per-call approval for write and unmarked tools |
| `a1a4932` | docs(trellis): document MCP approvals, stream recovery and native reminders |

### Status

[OK] **Completed**


## Session 80: 聊天输入框斜杠命令与按消息版本保存技能选择
<!-- trellis-session: v=2 fp=28c8195c841d1748 -->

**Date**: 2026-12-22
**Task**: 聊天输入框斜杠命令与按消息版本保存技能选择
**Branch**: `dev-v1.3`

### Summary

新增 /new、/compact 和本轮单选技能，工具菜单只管理自动使用。按消息版本保存技能 ID，重新生成可沿用或覆盖。修复 Rime 组字时光标停在起点导致菜单消失的问题，用户实测通过。精简后相关回归测试、类型检查和 ESLint 通过；触屏已模拟验证，未做真机验收。

### Git Commits

| Hash | Message |
|------|---------|
| `3382292` | feat(chat): add slash commands and remember skill selections per message version |
| `7aa956e` | docs(trellis): document slash commands and per-version skill selection |

### Status

[OK] **Completed**


## Session 81: 验证 Tauri 桌面端与 Expo 移动端
<!-- trellis-session: v=2 fp=0695f0a50e8314b3 -->

**Date**: 2026-12-23
**Task**: 验证 Tauri 桌面端与 Expo 移动端
**Branch**: `dev-v1.4`

### Summary

用原型验证桌面端改用 Tauri + Node、移动端改用 Expo（原生页面 + WebView 聊天页），两端结论均为建议继续。Linux、Windows 和一台 Android 16 手机实测通过；macOS 只打过包，审批通知、Windows 上失败与停止的通知、iOS 未验证。期间修复了流式输出时反复重画流程图的问题并补回归测试。原型保留在 spike/tauri-expo（6419ff4），不合并，正式迁移另立任务。

### Git Commits

| Hash | Message |
|------|---------|
| `0c9fef0` | fix(chat): stop redrawing finished diagrams while a reply streams |
| `5ee2a19` | docs(trellis): plan the Tauri and Expo validation and record Linux results |

### Status

[OK] **Completed**


## Session 82: 桌面端仅远程版 Pika Chat Remote（Tauri）
<!-- trellis-session: v=2 fp=ce599218ea438b1b -->

**Date**: 2026-12-24
**Task**: 桌面端仅远程版 Pika Chat Remote（Tauri）
**Branch**: `dev-v1.4`

### Summary

用 Tauri 2 和系统网页引擎做出只连接远程服务器的独立桌面应用，与 Electron 完整版并存。安装包为 Windows exe、Linux deb 和 rpm、macOS 两种架构的 dmg，每个 2–3 MB，支持应用内更新。Linux 全部验收通过，Windows 11 由用户实测通过，macOS 只在 CI 中启动过；多显示器、断网后补发通知和 S3 直连未测。发布流程已试跑，五个安装包的签名和更新清单正确，没有发布任何东西。已合并到本地 dev-v1.4，未推送。

### Git Commits

| Hash | Message |
|------|---------|
| `2110f1c` | docs(trellis): plan the remote-only Tauri desktop app |
| `4ac33e1` | fix(native): parse server addresses without URL.parse |
| `197b2ad` | refactor(native): make local mode optional in the shell page |
| `5f78de3` | refactor(native): let a second desktop shell reuse the shell page |
| `31939da` | feat(chat): expose one generation's status to native shells |
| `276307d` | feat(native): hand followed turns to shells that notify themselves |
| `ad16df5` | feat(settings): leave out desktop storage that a shell does not keep |
| `d61f538` | feat(desktop-remote): add the window, server list and server pages |
| `1d2cf86` | feat(desktop-remote): keep servers apart, and recover from failures |
| `4173c56` | feat(desktop-remote): open attachments, save downloads and accept dropped files |
| `9a8e74f` | feat(desktop-remote): stay in the tray, and come back where the window was |
| `6e93a3e` | feat(desktop-remote): show and hide the window with a global shortcut |
| `d729aa6` | feat(desktop-remote): notify of replies and approvals |
| `58ecbc3` | feat(desktop-remote): sign in to MCP servers with the system browser |
| `83ebf2a` | feat(desktop-remote): add the developer mode and its log |
| `dd021b7` | feat(desktop-remote): measure and clear what the pages cache |
| `46e04aa` | feat(desktop-remote): send the app's own requests through the system's proxy |
| `bf80e38` | feat(desktop-remote): update from within the app |
| `b980d9b` | build(desktop-remote): describe the packages and what they need |
| `e2eb952` | ci(desktop-remote): package the app and operate it on Windows and macOS |
| `c60529b` | ci(release): release the remote-only app together with the other clients |
| `7464eda` | docs: present the remote-only desktop app |
| `5801cd0` | docs(spec): describe the remote-only desktop app and the shared release |
| `d0c1022` | docs(trellis): record the acceptance of the remote-only app |

### Status

[OK] **Completed**

### Next Steps

- 用户离线备份更新签名的私钥和密码，正式发布前完成
- 发布第二个版本时，验证从正式版本的应用内更新


## Session 83: 桌面端完整版迁移到 Tauri
<!-- trellis-session: v=2 fp=3cf5b7e13112b3c7 -->

**Date**: 2026-12-24
**Task**: 桌面端完整版迁移到 Tauri
**Branch**: `dev-v1.4`

### Summary

把桌面端完整版从 Electron 换成 Tauri：一个工程打包出完整版和仅远程版，本地模式的服务由随包的 Node 24 运行，沿用旧版的数据目录、密钥和设置，Electron 工程已删除，两个应用都新增 AppImage。GitHub 上三个系统的自动检查和两次发布试跑全部通过，21 个发布文件的体积、签名和更新清单核对无误；用最终的安装包替换真实旧版，Windows（Wine）和 Linux（容器）各四种情况都通过。macOS 的应用内更新没有测过。dev-v1.4 已推送，没有发布任何东西。

### Git Commits

| Hash | Message |
|------|---------|
| `2aea6eb` | docs(trellis): plan the full desktop app on Tauri |
| `114d77c` | feat(local): let a plain Node shell stop the server by closing stdin |
| `1bb0e7f` | build(desktop): bundle the local server together with Node |
| `4737303` | feat(desktop): build two apps from the Tauri project |
| `317bf3a` | fix(desktop): keep the other settings when one is invalid |
| `e3c96ea` | feat(desktop): run the server on this computer in the full app |
| `0b50539` | feat(desktop): offer both apps as AppImages |
| `a52cf3f` | feat(desktop): show this computer in the menus and the settings |
| `661b041` | fix(native): cancel a connection on the way back to the welcome page |
| `59b85ca` | build(desktop): let the full app replace an installed Electron version |
| `02e1609` | ci(release): release both Tauri apps instead of the Electron version |
| `9d2df00` | ci(desktop): operate the full app on every system |
| `14d1087` | build(desktop): delete the Electron project |
| `03b76f6` | refactor(desktop): remove the leftovers of the Electron version from the web app |
| `8368437` | build(desktop): rename the Tauri project to native/desktop |
| `f93615b` | docs(spec): describe the desktop apps on Tauri |
| `64df5b5` | docs: describe both desktop apps in the READMEs |
| `991f3b6` | docs(trellis): record the acceptance of the full desktop app |

### Status

[OK] **Completed**

### Next Steps

- 用户离线备份更新签名的私钥和密码，正式发布前完成
- v1.4.0 是否发布、何时发布由用户决定，更新日志到那时再提交
- 发布 v1.4.0 之后的第一个版本时，验证从 1.4.0 的应用内更新，macOS 也要看


## Session 84: Expo Mobile Migration Plan & P1 Foundation
<!-- trellis-session: v=2 fp=43c013b9bdbdb11c -->

**Date**: 2026-12-25
**Task**: Expo Mobile Migration Plan & P1 Foundation
**Branch**: `dev-v1.4`

### Summary

Completed Expo mobile migration UI spec & P1-P5 planning, implemented P1 foundation (mobileApi health check, preferences GET, web mobile embed contract & visual parity, Expo SDK 58 CNG workspace, Kotlin pika-webview & PikaSwipeDeck native module, @expo/ui attachment sheet), verified on Android 16 emulator and physical device, and applied ponytail-review cleanup.

### Git Commits

| Hash | Message |
|------|---------|
| `9f5a435` | docs(trellis): add Expo mobile migration plan and P1 design |
| `3fd01b4` | feat(mobile): add mobileApi health check, preferences GET, and web embed contract |
| `08a287d` | feat(mobile-expo): bootstrap Expo foundation and native pika-webview module |
| `7b6bc6b` | docs(trellis): record P1 acceptance and P2 follow-up notes |

### Status

[OK] **Completed**


## Session 85: P2 Expo mobile core navigation, native chat sheets, and image preview
<!-- trellis-session: v=2 fp=48cb77c64a110d42 -->

**Date**: 2026-12-26
**Task**: P2 Expo mobile core navigation, native chat sheets, and image preview
**Branch**: `dev-v1.4`

### Summary

Planned, implemented, device-verified, ponytail-simplified, and archived P2 (12-25-expo-mobile-core-nav-chat): native server management with mobileApi gate and 5s timeout, 3-way session expiry sync, fullscreen Workspace Hub with draft badges and 15s generation polling, global search with hit queue, fast cold-start recovery, Plan C native M3 chat sheets with max-height layout and virtualized FlatLists, native single-image zoom previewer, and basic embed settings overlay.

### Git Commits

| Hash | Message |
|------|---------|
| `f6246b1` | docs(trellis): plan P2 Expo core navigation, sheets, and image preview |
| `4df7557` | feat(mobile-expo): implement core navigation, native chat sheets, and image preview |
| `f69e450` | docs(trellis): sync P2 specs and mark acceptance complete |

### Status

[OK] **Completed**


## Session 86: P3 Expo Android system capabilities
<!-- trellis-session: v=2 fp=44ee6aa2f6e68605 -->

**Date**: 2026-12-26
**Task**: P3 Expo Android system capabilities
**Branch**: `dev-v1.4`

### Summary

Planned, implemented, verified, ponytail-simplified, and archived P3 (12-25-expo-mobile-capabilities): background keep-alive service with reply notifications and tap navigation, file open/download with the session cookie, MediaStore save and system share, image preview save/share, MCP OAuth through Custom Tabs, WebView feature check, Android 17 local network permission, and temporary chat cleanup. Checked on API 36/37 emulators; the user confirmed files, image preview and notifications on a phone. Public-server acceptance moved to P5 because released servers have no mobileApi yet.

### Git Commits

| Hash | Message |
|------|---------|
| `a7c4a2c` | docs(trellis): plan P3 Expo Android system capabilities |
| `6513e7f` | feat(mobile-expo): implement Android system capabilities |
| `d678b30` | docs(trellis): sync P3 specs and mark acceptance complete |

### Status

[OK] **Completed**

### Next Steps

- P4 (12-25-expo-mobile-settings-assistants): technical design and implementation plan


## Session 87: P5 Expo Android cutover
<!-- trellis-session: v=2 fp=9f05adc788d87f68 -->

**Date**: 2026-12-28
**Task**: P5 Expo Android cutover
**Branch**: `dev-v1.4`

### Summary

Planned, implemented, verified, ponytail-simplified, and archived P5 (12-25-expo-mobile-cutover): the Expo app replaces the Capacitor app in native/mobile with the release identity, upgrades a signed v1.3.0 install in place, and ships as arm64-v8a and armeabi-v7a APKs; CI and release.yml build it, and shell-ui no longer has code for the old Android app. Force-pushed dev-v1.4 at the user's request; CI and a release trial on bd7c6ac passed without publishing anything. The later simplification commit was only checked locally.

### Git Commits

| Hash | Message |
|------|---------|
| `85ea613` | feat(mobile-expo): take over the release identity and match the Capacitor app |
| `a774823` | build(mobile): replace the Capacitor app with the Expo project |
| `a59e6be` | refactor(native): drop the old Android app's code from shell-ui |
| `bd7c6ac` | docs: describe the Expo Android app and record P5 acceptance |
| `97481cc` | refactor: trim leftovers of the Android cutover |
| `9e9c13d` | docs(trellis): record the CI and release trial results of P5 |

### Status

[OK] **Completed**

### Next Steps

- 12-25-expo-mobile: go through AC1-AC4 one by one, then the public-server acceptance (AC6) with a self-built image
- Optional, not started: retry only the DMG step on Intel macOS runners; the code block download button in the Android app


## Session 88: Expo migration acceptance and v1.4.0-rc.1
<!-- trellis-session: v=2 fp=a46181bb59441b05 -->

**Date**: 2026-12-28
**Task**: Expo migration acceptance and v1.4.0-rc.1
**Branch**: `dev-v1.4`

### Summary

Went through AC1-AC6 of the parent task 12-25-expo-mobile and archived it. Tested the gaps on an Android 17 emulator in Chinese with the signed release build, and fixed native components that kept the old colors after a wallpaper change. Published the prerelease v1.4.0-rc.1 at the user's request: the image tag is 1.4.0-rc.1, and latest stays at v1.3.0. The macOS jobs needed three attempts because GitHub had no free machines. The user confirmed connection, sign-in, attachments and the denied local network permission against the public server.

### Git Commits

| Hash | Message |
|------|---------|
| `8c5894f` | fix(mobile): follow a new system palette without a restart |
| `e17c970` | docs(trellis): record the acceptance of AC1-AC4 of the Expo migration |
| `d7a9438` | prerelease: v1.4.0-rc.1 |
| `9333f6d` | docs(trellis): record the public server acceptance of the Expo migration |

### Status

[OK] **Completed**

### Next Steps

- Suggested before 1.4.0, not decided: package both desktop apps in one job per system, and retry only the DMG step
- Open: the code block download button does nothing in the Android app; the armeabi-v7a APK and the splash screen on Android 8-11 were never run


## Session 89: Android app visual polish
<!-- trellis-session: v=2 fp=f740099ec64c7684 -->

**Date**: 2026-12-29
**Task**: Android app visual polish
**Branch**: `dev-v1.4`

### Summary

Reviewed the plan for 12-28-mobile-style-polish three times, then checked the implementation another agent had made. Rewrote the overlay transitions, fixed content that stayed shifted left after connecting to a server and a composer that moved up when the tools sheet opened, and limited the landscape topic list to 640dp. A ponytail review then removed about 336 lines (one PillButton variant prop, a shared ErrorBanner, no wrapper views, CSS variables for the embedded pages). The user accepted the pages on their own phone.

### Git Commits

| Hash | Message |
|------|---------|
| `c0775f8` | feat(mobile): derive calmer surfaces and readable colors for every theme |
| `272e04b` | feat(mobile): restyle the native screens with shared components |
| `4b4fac1` | feat(mobile): animate secondary screens and dim the topic list behind the chat |
| `e108a66` | feat(mobile): match the embedded web pages to the native screens |
| `d317ee4` | docs(trellis): record the mobile style polish and sync the specs |

### Testing

- [OK] Web 2629, mobile 47 and Kotlin 5 tests pass; lint, type checks and check:themes pass
- [OK] Computed styles of the embedded pages are identical before and after the simplification in all 8 themes, light and dark
- [OK] Release APK walked through on an Android 16 emulator; the error boxes of the assistant editor, knowledge and memory screens were not opened after the simplification

### Status

[OK] **Completed**

### Next Steps

- Before 1.4.0: add these changes to both changelogs; servers need the matching version for the new chat, sign-in and embedded settings styles
- Accepted as is: contrast of 4.38-4.49 for a few existing web colors in light themes


## Session 90: HTML and SVG code block preview
<!-- trellis-session: v=2 fp=135d95f10cfccb20 -->

**Date**: 2026-12-29
**Task**: HTML and SVG code block preview
**Branch**: `feat/html-artifact-preview`

### Summary

Planned and built the preview for HTML and SVG code blocks: a Preview button on finished blocks runs the code in a sandboxed iframe beside the chat, or over it on narrow screens. Isolation was tried out in Chromium, Firefox and WebKitGTK before planning; it needs no native changes, only a frame-src header. The user then asked for an open and close animation and a resizable split. Two outside reviews of the code were judged and partly taken over, and a ponytail review removed 40 more lines.

### Git Commits

| Hash | Message |
|------|---------|
| `2fbf00e` | docs(trellis): plan the HTML and SVG preview |
| `21e5be4` | feat(chat): preview HTML and SVG code blocks |
| `3c77a27` | docs(trellis): record the HTML and SVG preview |

### Testing

- [OK] Web 2657 tests, lint and type check pass
- [OK] Chromium with a real mouse: buttons, streaming and stopped replies, share page and exports, animation, dragging, limits, remembered width, reduced motion
- [OK] Linux desktop app: isolation, animation, dragging, reading position; not repeated after the final simplification
- [OK] Android emulator: isolation, download, Back; Windows: the user confirmed that previewed code cannot reach the desktop app's interface. Both before the animation and resizing were added

### Status

[OK] **Completed**

### Next Steps

- Before 1.5: open a preview once on macOS (never tested), and try the animation and dragging on Android and Windows
- Known limit: with reduced motion in WebKit, opening the split after jumping to a message can move the reading position by several hundred pixels; a fix belongs in MessageList
- Changelog and version are untouched; both changelogs need an entry when 1.5 is released


## Session 91: Streaming Office and EPUB extraction
<!-- trellis-session: v=2 fp=bdd0c4a969201fee -->

**Date**: 2026-12-30
**Task**: Streaming Office and EPUB extraction
**Branch**: `fix/office-extraction-streaming`

### Summary

Reviewing the Docker memory plan showed that small valid Office files crash the server, so that became its own task and came first. docx and epub are now cut into small pieces for mammoth and node-html-markdown, xlsx and pptx are read as streams, reading stops at the text limit, and one Office file or ebook is read at a time. mammoth is pinned and patched, because thousands of unknown tags blocked it for over 45 seconds. Three outside reviews were judged and partly taken over, and a ponytail review removed 57 more lines from the extractors.

### Git Commits

| Hash | Message |
|------|---------|
| `5273654` | fix(files): stop small Office files from exhausting the memory |
| `1bf1ac3` | docs(trellis): record the streaming Office and EPUB extraction |

### Testing

- [OK] [OK] Web 2674 tests, lint and type check pass
- [OK] [OK] 512 MB container: the 5 extreme files one by one and all at once (339 MB), and 5 spreadsheets of 10.7 MB at once (389 MB); not repeated after the third review and the final simplification, which changed no limit
- [OK] [OK] 662 public documents against the old code: no crash, the slowest went from 19.6 s to about 0.4 s; 6 damaged or hostile files are no longer readable

### Status

[OK] **Completed**

### Next Steps

- Merge into dev-v1.4, then start 12-30-docker-memory-optimization: fill its two jsonl files and change base_branch from main to dev-v1.4
- Undecided: a restart policy in the compose files
- Known limit: a docx built for it can still block the server for about 2 s at a time, 7-13 s in total, without a crash
- Older problem, not fixed: a Markdown heading with 100,000 spaces blocks for about 2.9 s when the file is added to the knowledge base (headings() in extract/knowledge.ts)
- Changelog and version are untouched


## Session 92: Docker runtime memory optimization
<!-- trellis-session: v=2 fp=d6f997d6482fa9a2 -->

**Date**: 2026-12-30
**Task**: Docker runtime memory optimization
**Branch**: `perf/docker-memory`

### Summary

Lowered the memory of the Docker image. Without a limit, boot fell from 180 to 135 MB, the overall peak from 699 to 515 and idle from 230 to 198; in a 512 MB container the peak fell from 484 to 466. Parsers, the S3 SDK, sharp and undici load on first use, the models.dev catalog is compact, and V8's young generation is capped. The smaller heap made V8 collect later, so parallel uploads needed more memory; the upload route now reads the body once and cuts the file out of it. Passing images as bytes instead of data URLs was measured and rejected, because turns with tool calls needed more memory.

### Git Commits

| Hash | Message |
|------|---------|
| `614dc2d` | perf(server): lower the memory the Docker image uses |
| `b12369a` | docs(trellis): record the Docker memory optimization |

### Testing

- [OK] Web lint, type check and 2682 tests pass; the 306 affected tests, lint and types were repeated before the commit
- [OK] 448 MB container, 8 runs side by side: the old image was killed 3 times, the new one never
- [OK] Response times on one CPU core, 5 runs each: the first xlsx after a start takes about 60 ms longer, and no clear difference in chats; the first MCP OAuth connection and very large databases were not timed

### Status

[OK] **Completed**

### Next Steps

- Merge perf/docker-memory into dev-v1.4 (fast-forward); nothing is pushed
- Undecided: a restart policy in the compose files
- Topic import still uses formData(), which copies the file several times and may be slow with a very long boundary (not tested)
- Older problem, not fixed: headings() in extract/knowledge.ts blocks for about 2.9 s on a Markdown heading with 100,000 spaces
- Changelog and version are untouched
