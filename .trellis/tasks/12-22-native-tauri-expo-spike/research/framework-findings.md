# 框架调研（2026-12-22）

## 实测

| 项目 | 数值 | 说明 |
|---|---|---|
| v1.2.2 安装包 | Windows exe 148 MB，zip 184 MB；dmg 157 / 165 MB；AppImage 164 MB，deb 128 MB，rpm 110 MB；APK 3.2 MB | GitHub Release 资产 |
| v1.3.0 安装包（对比基线） | Windows exe 145 MB，zip 181 MB；dmg 153 / 162 MB；AppImage 161 MB，deb 128 MB，rpm 109 MB；APK 3.7 MB | GitHub Release 资产 |
| Electron 运行时压缩后 | 约 94 MB | 本机 0.4.2 linux-unpacked，xz -6，不含 server |
| 本地服务压缩后 | 约 22 MB | 本机 `native/desktop/server`，xz -6 |
| Node 24.21 Linux 二进制压缩后 | 约 30 MB | xz -6 |
| Tauri 完整版（估算） | 约 55–60 MB | Node + 服务端 + 壳，未实测 |

代码规模：桌面主进程约 2,100 行 TS；Android Kotlin 约 2,100 行；`src/components` 约 2.9 万行，其中聊天约 1.2 万行。

## Tauri（tauri 2.13.1 文档）

- 会话隔离：`profile_identifier` 支持 Windows（WebView2 101+）和 macOS 14+，不支持 Linux；Linux 待验证 `data_directory`。
  https://docs.rs/tauri/latest/tauri/webview/struct.WebviewBuilder.html
- 单窗口多 WebView（`add_child`）仍需 `unstable` feature，原型采用单 WebView。
  https://docs.rs/tauri/latest/tauri/window/struct.Window.html
- `background_throttling` 仅支持 macOS 14+ / iOS 17+。Windows 可试 WebView2 的 `disable-background-timer-throttling`。
  https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/webview-features-flags
- `cookies_for_url` 能读到 HttpOnly Cookie，可供 Rust 层请求服务端。
  https://docs.rs/tauri/latest/tauri/webview/struct.Webview.html
- 全局快捷键库在 Linux 上只支持 X11；现有 Electron 通过 GlobalShortcutsPortal 支持 Wayland（`native/desktop/src/main.ts:147`）。
  https://github.com/tauri-apps/global-hotkey
- 更新器强制签名，支持 deb、rpm、AppImage、NSIS、MSI。
  https://v2.tauri.app/plugin/updater/
- AppImage 从 2–6 MB 涨到 70 MB 以上。
  https://v2.tauri.app/distribute/appimage/
- WebKitGTK 在 NVIDIA 显卡上有白屏等已知问题。
  https://v2.tauri.app/develop/debug/linux-graphics/
- 自带 Chromium 的 `tauri-runtime-cef` 仍是 3.0.0-alpha.8，没有稳定版。
  https://crates.io/crates/tauri-runtime-cef

## 后台通知

- `/api/chat/generations?active=true` 返回进行中的任务和待审批 id，不含刚结束任务的最终状态。区分成功、失败和停止需要补充接口（`src/app/api/chat/generations/route.ts`）。
- 状态枚举已有 completed / stopped / failed / interrupted（`src/lib/schemas/generation.ts`）。

## Expo

- `@expo/ui` 自 SDK 56 起稳定，封装 SwiftUI 和 Jetpack Compose。
  https://expo.dev/blog/expo-ui-stable-sdk-56
- 服务端已启用 bearer 登录（`src/server/auth/index.ts:168`）。原生请求与 WebView 能否共用 Cookie 未确认，需在原型中验证。
- 官方旧数据：SDK 50 通用 APK 62.1 MB，商店按架构下载约 11.7 MB。
  https://docs.expo.dev/distribution/app-size/

## 本机环境

- 有 Android SDK（API 36、37.0、37.2 镜像）和 webkit2gtk4.1 2.54.5；没有 Rust 工具链，实施时需安装。
- `~/.config/Pika Chat` 是用户真实数据，原型不得读写（R2）。

## 补充（规划阶段核对）

- `expo/fetch` 的 Android 实现使用 `ForwardingCookieHandler`，即系统 WebView 的 Cookie 存储。
  https://raw.githubusercontent.com/expo/expo/main/packages/expo/android/src/main/java/expo/modules/fetch/ExpoFetchModule.kt
- `react-native-webview` 14.0.1 源码中没有 `setProfile`、`ProfileStore` 或 `addDocumentStartJavaScript`；PR #3950（`profile` 属性）已关闭未合并。
  https://github.com/react-native-webview/react-native-webview/pull/3950
- 现有 Android 端按服务器设置 WebView profile（`MainActivity.kt:189`），并依赖 `DOCUMENT_START_SCRIPT`（`RemoteBridge.kt:293`）。
- Tauri 的 Cookie 读取在 Windows 的同步命令和事件回调中会死锁，需用异步；`set_cookie` 可用。
- 任务终态记录在结束后至少保留 24 小时（`src/server/services/generation.service.ts` 的 `purgeTerminalGenerations`）。
- 查询时的版本：tauri CLI 2.13.1、expo 58.1.5、@expo/ui 58.2.1、react-native-webview 14.0.1。

## 审查意见核对（2026-12-22）

- 默认 `CookieManager` 是进程级的，且 Cookie 不区分端口，现有代码注释已写明（`PikaHostPlugin.kt` 的 `cookiesFor`）。
- 活跃任务接口按 `userId` 查询（`generation.service.ts:210`），`GenerationSummary` 没有临时对话标记，不能用来决定完成通知的范围。
- `setGenerating` 只有布尔值，且 `onError`（网络断开）后变为 false，不能单独作为任务结束的依据。
- 网页在三处得到任务 id：`data-topic`、重新生成、接续任务（`chat-pool.ts:237`、`:475`、`:546`）。
- 现有 Kotlin 共 2,135 行：MainActivity 668、PikaHostPlugin 543、RemoteBridge 423、ServerMenuDialog 232、Updates 133、GenerationKeepAliveService 107、McpOAuthRequest 29。
