# 仅远程版调研（2026-12-23）

原型的结论和数据见 `.trellis/tasks/archive/2026-12/12-22-native-tauri-expo-spike/research/phase1-tauri.md`。这里只记录原型没有覆盖的部分。

试验环境：隔离的 GNOME 51 会话（独立的 D-Bus、HOME 和运行目录，不碰用户的桌面和密钥环），tauri 2.13.1（开启 `unstable`）、wry 0.58.2、tao 0.38.0，WebKitGTK 2.54.5。Windows 和 macOS 部分只读了源码和官方文档，没有实际运行。

## 试验一：多个网页视图叠放在一个窗口里

用 `Window::add_child` 叠放视图，在 Linux 上验证：

- 透明视图能盖在服务器页上，菜单以外的页面仍可见。
- 服务器页被盖住或隐藏后再显示，没有重新加载：计数器继续走，输入框内容保留。
- 每个网页视图约占 60–75 MB（PSS），所以标题栏、菜单和服务器列表应合成一个视图。

## 试验二：自绘标题栏和切换服务器

窗口只放两个视图：下层是服务器页，上层是外壳视图（标题栏、菜单和服务器列表，直接复用 `shell-ui` 的构建结果）。外壳视图平时只有 34 px 高，打开菜单或服务器列表时扩大到整个窗口。

| 验证点 | Wayland | X11 |
|---|---|---|
| 外观与 Electron v1.3.0 截图对比 | 相同，含窗口阴影 | 同左 |
| 拖标题栏、拖左边、上边和右下角，双击和按钮最大化、还原 | 通过，位置和尺寸与拖动量一致 | 通过，但还原按钮的结果没有记录 |
| 打开菜单、打开服务器列表、切换服务器的连续截图 | 没有闪白 | 未逐帧看 |
| 关闭旧服务器视图、用另一个数据目录新建视图后，菜单仍在最上层，缩放仍跟随 | 通过 | 通过 |
| 切换后旧网页进程退出 | 通过。每连过一台服务器会留下一个约 15 MB 的网络进程，退出应用后全部消失 | 未测 |

三个必须遵守的做法：

1. **用 GTK 自带的窗口装饰**。窗口按无边框创建，再放一个空的标题栏控件并调用 `gtk_window.set_decorated(true)`，用 CSS 去掉圆角。阴影和四边缩放由 GTK 提供，不用自己处理鼠标事件。X11 上会打印一条 `gtk_window_set_titlebar() called on a realized window` 警告，不影响使用。
2. **不要按窗口尺寸算布局**。这种窗口的 `inner_size()` 包含阴影（1100×797 的内容会得到 1152×849）。做法是把 Tauri 的视图容器整体放进 `gtk::Overlay` 作主层，只把外壳视图移出来作叠加层，由 `connect_get_child_position` 决定它的高度；改变高度后要调用 `queue_resize()`。服务器视图照常用 `add_child(...auto_resize())` 创建，切换服务器时不用搬动控件。
3. **点击菜单外关闭后要主动把焦点还给服务器页**，否则键盘输入会丢失。

没有验证：中文输入法、KDE、多显示器和不同缩放。

## 试验三：Wayland 全局快捷键

Tauri 的快捷键库在 Linux 上只支持 X11。完整版在 Wayland 上靠系统的 GlobalShortcuts 接口（`native/desktop/src/main.ts:147`），用 Rust 的 `ashpd` 0.14.3（开启 `global_shortcuts`）实测同一个接口：

| 情况 | 结果 |
|---|---|
| 首次绑定 | 系统弹出“添加快捷键”确认框，同意后按键触发 |
| 再次启动 | 不再询问，直接可用 |
| 用快捷键本身作编号，换成另一个键 | 重新询问；同意后旧键失效，新键可用 |
| 在确认框点取消 | 返回错误，可以识别 |
| 没有与应用标识同名的 `.desktop` 文件 | 接口拒绝：`An app id is required` |

所以安装包必须包含 `/usr/share/applications/io.github.jasonzzx.pikachat.remote.desktop`，程序启动时先用 `ashpd::register_host_app` 登记。Tauri 的打包工具按产品名命名这个文件（`Pika Chat Remote.desktop`），没有改名选项。

## Windows（未运行，来自源码和文档）

- wry 0.58.2 创建视图时已开启 `IsNonClientRegionSupportEnabled`（`src/webview2/mod.rs:713`），现有标题栏样式里的 `app-region: drag` 可以直接得到系统的拖动、双击最大化和右键窗口菜单：https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2settings9
- 新建的子视图会排到最上层（`mod.rs:317`），`set_bounds` 不改变层级。所以每次新建服务器视图后，要把外壳视图提回最上层。
- Tauri 只给填满窗口的主视图加边缘缩放（`tauri-runtime-wry-2.14.0/src/lib.rs:5035`），子视图没有。Windows 上在添加子视图后再调用一次 `set_decorations(false)` 会重新附加（`lib.rs:3605`），是否有效待验证。
- 透明视图能否透出下面的另一个 WebView2，没有找到资料，必须实测。

自绘标题栏在 Tauri 上的已知问题（2026-12-23 仍为 open）：

- Linux 不能拖边缩放：https://github.com/tauri-apps/tauri/issues/16266 （已用上面的做法绕过）
- Windows 最大化和还原时窗口消失几帧：https://github.com/tauri-apps/tauri/issues/16797
- Windows 没有贴靠布局：https://github.com/tauri-apps/tauri/issues/4531
- Windows 10 缺少上边框：https://github.com/tauri-apps/tauri/issues/16304

## macOS（未运行，来自源码和文档）

- **标题栏**：`WindowBuilder` 没有设置红黄绿按钮位置的方法，但 `WindowBuilder::from_config` 会读取窗口配置里的 `trafficLightPosition`、`titleBarStyle` 和 `hiddenTitle`（`tauri-runtime-wry-2.14.0/src/lib.rs:819`）。所以不必改用 `WebviewWindowBuilder`，窗口结构可以与 Linux 试验程序相同。
- **透明视图**：wry 直接关闭网页背景（`wry-0.58.2/src/wkwebview/mod.rs:442`），不需要 `macos-private-api`；这个开关只影响窗口本身的透明。
- **独立登录**：`profile_identifier` 只在 macOS 14 以上生效，更低的版本退回共用的默认数据（`wry-0.58.2/src/wkwebview/mod.rs:292`）。
- **视图层级**：新视图用 `addSubview` 加到最上层（`mod.rs:754`），要把它移到外壳视图下面。
- **加载失败**：wry 只转发“开始显示”和“加载完成”，没有失败事件。
- **通知**：`notify-rust` 4.19.1 默认使用已弃用的 `NSUserNotification`，另有 `preview-macos-un` 功能使用现行接口，两者都支持点击回调。旧接口在 macOS 26 上是否还能弹出通知没有权威说法，只找到一份未经证实的用户报告：https://claudeissues.com/issue/59623-pushnotification-tool-reports-success-but-no-banner-is-delivered-macos-desktop-n
- **http 服务器**：系统默认阻止网页视图加载 http 地址，要在 `Info.plist` 里放开：https://developer.apple.com/documentation/bundleresources/information-property-list/nsapptransportsecurity
- **局域网**：应用首次访问局域网时系统会询问用户：https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy
- **删除登录数据**：`remove_profile` 支持 macOS 和 Windows，旧名 `remove_data_store` 已弃用。Windows 上刚关闭视图时可能失败，可以稍后重试（`tauri-2.13.1/src/app.rs:506`）。
- **更新**：打包目标包含 `app` 时才会生成更新包，只写 `dmg` 不会（`tauri-bundler` 的 `bundle.rs:252`）。更新插件支持 macOS，替换整个应用，没有写权限时用系统对话框请求管理员权限。完整版在 macOS 上只提示新版本并打开下载页（`native/desktop/src/updater.ts:15`）。

## 更新

- `tauri-plugin-updater` 2.14.1 支持 Windows 安装程序、deb 和 rpm。清单按 `{系统}-{架构}-{安装包类型}` 查找，没有时退到 `{系统}-{架构}`。deb/rpm 依次尝试 pkexec、zenity 或 kdialog、sudo 提权。
- 更新包必须签名。
- 完整版读取 `latest.yml` 和 `latest-linux.yml`，仅远程版用自己的清单文件，同一个 Release 里不会冲突。

## 安装包

- 空壳程序 7.2 MB，压缩后 2.2 MB；加上更新、快捷键、对话框、打开文件和 Wayland 快捷键后为 9.5 MB，压缩后 3.0 MB（均为 xz 9）。据此估算安装包为 3–5 MB。
- Tauri 的 Windows 安装模板自带安装目录页和“卸载时删除应用数据”选项。
- 系统库版本：Ubuntu 22.04 和 24.04、Debian 12 的更新源提供 WebKitGTK 2.50 以上，满足 Next.js 和 Tailwind 对 Safari 16.4 的要求。Linux 包应在 Ubuntu 22.04 上构建。
- AppImage 需要打包网页引擎，超过 70 MB。

## 其他设计要点

- **系统代理和证书**：Electron 的 `net.fetch` 跟随系统设置。reqwest 0.13 在 Windows 上读取系统的固定代理，不支持 PAC；在 Linux 上只读环境变量，要另外接 GIO 的代理接口。
- **浏览器痕迹**：wry 已关闭 WebView2 的链接状态栏。右键菜单、查找、打印和下载浮层要自己关。完整版没有右键菜单。
- **清理缓存**：`clear_all_browsing_data` 会连登录一起清掉，要改用各平台自己的磁盘缓存接口，做法见设计第 11 节。
- **拖放附件**：要关闭 Tauri 自己的拖放处理，网页才能收到文件。
- **Linux 音视频**：能播放的格式取决于系统安装的解码器。

## 审查后的补充核实

另一份审查提出的问题逐条对照源码核实，事实都成立。版本同上，路径省略 crate 的公共前缀。

| 问题 | 依据 | 结论 |
|---|---|---|
| 自带密钥的直连对话有没有服务端任务 | 网页从 `data-topic` 得到服务端任务 id（`src/lib/demo/transport.ts:66`），断开时标记中断（`src/server/ai/browser-channel.ts:38`），最终状态同样入库（`src/server/ai/generation-runner.ts:597`）；原型 `50bd337` 也会登记 | 有。通知不用区分模型来源 |
| “加载完成”能否代表成功 | WebView2 的 `NavigationCompleted` 不看是否成功（`wry-0.58.2/src/webview2/mod.rs:774`）；WebKitGTK 在 `load-failed` 之后一定再发 `FINISHED`（WebKit 源码 `WebKitWebView.cpp` 的信号说明）；WKWebView 只在成功时触发；`about:blank` 都会触发 | 不能，改用网页的第一条主题消息 |
| 按地址读取 Cookie | macOS 上比较 `cookie.domain() == url.domain()`（`wry-0.58.2/src/wkwebview/mod.rs:1315`），`url` 对 IP 地址返回 `None` | IP 地址的服务器永远取不到，改为取全部再按主机名筛选 |
| Linux 上 profile 何时释放 | Tauri 有意保留到应用退出（`tauri-runtime-wry-2.14.0/src/lib.rs:2578`）；缓存与 Cookie 在同一目录（`wry-0.58.2/src/webkitgtk/web_context.rs`），实际目录里有 `WebKitCache`、`CacheStorage`、`storage` 等 | 打开过的不能直接删目录 |
| 运行时授权能否撤销 | `add_capability` 只追加（`tauri-2.13.1/src/ipc/authority.rs:150`），没有删除接口；视图和窗口条件取“或”（`authority.rs:475`） | 每个来源只加一次，只写视图名 |
| macOS 更新包重名 | 文件名是 `.app` 名加 `.tar.gz`，不带架构（`tauri-bundler` 的 `updater_bundle.rs`）；`release.yml:366` 合并产物；`build-and-push` 目前不等新任务（`release.yml:134`） | 上传前改名，并调整依赖 |
| 改文件名是否影响验签 | 只校验内容和签名里的版本号（`tauri-plugin-updater-2.14.1/src/updater.rs:1893`） | 不影响 |
| `URL.parse` | Safari 18 和 Chrome 126 起支持，`URL.canParse` 从 Safari 17 和 Chrome 120 起支持：https://github.com/mdn/browser-compat-data/blob/main/api/URL.json 。macOS 14 自带的是 Safari 17 | 改用 `URL.canParse` 加 `new URL` |
| Wayland 全局快捷键 | GNOME 从 48.rc 开始提供：https://gitlab.gnome.org/GNOME/xdg-desktop-portal-gnome/-/raw/main/NEWS 。Ubuntu 22.04 和 Debian 12 的 GNOME 更旧 | 按系统能力提供 |
| Wayland 窗口位置 | tao 标明不支持（`tao-0.38.0/src/window.rs:730`） | 只恢复大小和最大化状态 |
| WebKitGTK 最低版本 | wry 链接了 `webkit_cookie_manager_get_all_cookies`（`wry-0.58.2/src/webkitgtk/mod.rs:1393`），这个接口从 2.42 才有 | 安装包声明最低 2.42 |

第二轮审查的问题同样逐条核实，事实都成立：

| 问题 | 依据 | 结论 |
|---|---|---|
| Linux 上 A → B → A 后的下载 | 上下文按数据目录复用（`tauri-runtime-wry-2.14.0/src/lib.rs:4495`）；下载处理挂在上下文上，不随视图移除（`wry-0.58.2/src/webkitgtk/web_context.rs:314`）；旧视图的处理函数先执行，找不到视图就返回 `false`（`tauri-2.13.1/src/webview/mod.rs:903`），wry 取消下载并终止信号，新的处理函数不会执行 | 按源码会失效，M2 实测 |
| Cookie 匹配 | `cookie_store` 的 `matches` 检查域名、`Path`、`Secure` 和 `HttpOnly`（`cookie_store-0.22.1/src/cookie.rs:133`），`reqwest` 的 `cookies` 功能已经包含它。它不区分端口。`cookie` 库的 `domain()` 会去掉开头的点（`cookie-0.18.4/src/lib.rs:807`），分不出“仅限本主机”的 Cookie；服务器页不能跳到其他网站，实际不受影响 | 用它计算单次请求的 `Cookie` 头 |
| 其他设备发起的任务 | `ChatView` 会主动继续服务端正在进行的任务（`src/components/chat/ChatView.tsx:828`），原型在 `resumeGeneration()` 里登记 | 打开过就算正在跟踪，需求改了措辞 |
| 退出账号 | `signOutAndReset()` 和 `AccountProvider` 的 `discardAccountOwnedState()` 是仅有的两处身份变化边界 | 两处都清空登记 |
| 取消连接 | 完整版在 `listServers`、`returnToServer` 和 `showShell` 里让连接编号失效（`native/desktop/src/main.ts:394`、`:420`、`:741`） | 新应用沿用，`shell-ui` 不用改 |
| macOS 下载结果 | 完成回调的路径固定为 `None`（`wry-0.58.2/src/wkwebview/download.rs:98`） | 开始下载时记下路径 |
| 手动触发发布流程 | `build-and-push` 只在标签上运行（`release.yml:135`），`create-release` 依赖它，手动触发时一起跳过 | 拆出 `release-assets` 任务 |
