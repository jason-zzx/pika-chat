# 技术设计：桌面端仅远程版

需求见 `prd.md`，试验依据见 `research/tauri-remote-findings.md`。

## 1. 总体结构

```
┌ 窗口（无边框）──────────────────────────────┐
│ 外壳视图 chrome（上层，透明）                 │  本地页面：标题栏 + 服务器列表 + 服务器菜单
│   平时只占顶部 34 px，需要时扩大到整个窗口      │  接口 window.pikaShell
├────────────────────────────────────────────┤
│ 服务器视图 remote-<n>（下层，从 34 px 开始）   │  已部署的网页，每台服务器一个独立 profile
│                                            │  接口 window.pikaNative
└────────────────────────────────────────────┘
        Rust 主程序：窗口、连接、通知、托盘、快捷键、更新、存储
```

- 网页仍是服务器上的顶层页面，不跨域，不改服务端的登录和来源校验。
- 外壳页复用 `native/shell-ui`，不重写界面。
- 主程序只有一个窗口、最多两个视图。切换服务器时关闭旧的服务器视图再新建，因为 profile 只能在创建时指定。

## 2. 工程结构

新增 `native/desktop-remote/`，加入 `native/pnpm-workspace.yaml`：

```
native/desktop-remote/
  package.json               build / start / dist / typecheck
  scripts/build.mjs          esbuild 打包两份脚本和外壳页，复制 shell-ui/dist；Rust 会嵌入 dist，要先于 cargo 运行
  scripts/smoke-server.mjs   CI 启动检查用的模拟服务器
  scripts/smoke-windows.ps1  在 CI 的 Windows 上安装应用，用真实的鼠标键盘操作窗口
  scripts/release-assets.mjs 上传前改名，合并后生成 latest-remote.json
  src/shell-frame.ts         注入外壳视图的所有框架：把顶层的 pikaShell 交给 iframe，并在首帧前应用外观
  src/remote-bridge.ts       定义 window.pikaNative，注入服务器视图的主框架
  src/shortcuts.ts           两个视图共用的应用内快捷键，macOS 上由菜单栏触发
  src/dropped-files.ts       Linux 上让网页收到拖入的文件，见第 6 节
  src/chrome/                外壳视图的顶层页面（index.html、main.ts、style.css），main.ts 定义 window.pikaShell
  src-tauri/
    tauri.conf.json  tauri.<平台>.conf.json  tauri.updates.conf.json  Info.plist  Cargo.toml  Cargo.lock  build.rs  capabilities/  icons/  linux/*.desktop
    src/  main  config  theme  logger  views  shell  window  connection  page  files  http  menus  hotkey  i18n  watcher  toast  oauth  updates  storage
```

- 平台相关的窗口代码放在 `views/linux.rs`、`views/windows.rs` 和 `views/macos.rs`，其余文件共用。
- 版本号：`tauri.conf.json` 的 `version` 指向根目录 `package.json`。
- 发布配置沿用原型：`opt-level = "s"`、`lto`、`codegen-units = 1`、`strip`、`panic = "abort"`。
- Tauri 开启 `unstable`（多视图）、`tray-icon`、`linux-ksni`（见第 8 节）、`devtools`（开发者模式需要，连同 M4 设置部分的代码只让压缩后的程序增加约 18 KB）。多视图接口仍可能变动，所以提交 `Cargo.lock`，升级 Tauri 单独进行并重测第 3 节。

| 标识 | 值 |
|---|---|
| 应用标识，也是 Windows 通知用的链接协议名 | `io.github.jasonzzx.pikachat.remote` |
| 程序名、deb 和 rpm 包名 | `pika-chat-remote` |
| 配置 | Linux `~/.config/<标识>/`，Windows `%APPDATA%\<标识>\`，macOS `~/Library/Application Support/<标识>/`，文件名 `config.json` |
| 网站数据、日志 | Linux `~/.local/share/<标识>/`，Windows `%LOCALAPPDATA%\<标识>\`，macOS `~/Library/WebKit/<标识>/` 和 `~/Library/Logs/<标识>/` |

## 3. 窗口与视图

### 外壳视图

窗口用 `WindowBuilder` 创建，两个视图都用 `add_child` 加入，三个平台相同，也与试验程序一致。

顶层页面直接挂载 `shell-ui` 的标题栏（Windows 的系统拖动区域不保证支持 iframe），下面放两个同源 iframe：服务器列表页和菜单页（`shell/index.html` 加原有的查询参数）。`main.ts` 在顶层定义 `pikaShell`，iframe 引用顶层的对象，所以三部分共用一个网页进程。

| 状态 | 外壳视图大小 | 显示内容 |
|---|---|---|
| `Strip` | 顶部 34 px | 标题栏 |
| `Page` | 整个窗口 | 标题栏 + 列表、表单、连接中或失败页 |
| `Menu` | 整个窗口，标题栏以下透明 | 标题栏 + 服务器菜单 |

- 状态由 Rust 保存。进入 `Page` 或 `Menu` 时，先让页面渲染新内容，`shell-ui` 通过可选的 `host.rendered()` 回报就绪后再扩大视图，避免闪出上一次的画面。每次切换有编号，迟到的回报会被忽略。回到 `Strip` 时先缩小再清空。
- 进入 `Page` 时服务器视图不隐藏、不重载，只是被盖住（R7）。
- 每次离开 `Menu` 或 `Page` 都聚焦服务器视图。窗口重新获得焦点时，按当前状态聚焦对应视图。点击标题栏会让外壳视图拿到键盘，松开鼠标后交还网页。
- 菜单在失去焦点、缩放、最小化、隐藏和最大化时关闭，与完整版一致。因失去焦点而关闭时不再抢回焦点。
- Windows 的焦点事件不能直接用（M1 在 CI 上实测）：
  - 重复聚焦一个已有焦点的视图，会先报告失去、再报告获得。上一条“获得焦点时聚焦视图”会因此无限循环，网页收不到键盘和点击，拖动和缩放也会被打断。所以 `views::focus` 先检查焦点是否已在视图里。
  - 焦点在两个视图之间移动时，窗口也会报告失去焦点。所以判断用户是否离开窗口要用 `views::is_active`（比较前台窗口），菜单关闭和第 7 节的“在前台”都用它。
- 网页全屏（例如视频）时标题栏高度为 0，服务器视图占满窗口。Tauri 只知道自己发起的全屏，所以 Linux 看 GDK 窗口的状态，Windows 监听 `ContainsFullScreenElementChanged` 后让窗口全屏。打开外壳页前先让网页退出全屏，否则换到另一台服务器后，窗口停在全屏，又没有标题栏。

### Linux

- 窗口按无边框创建，放入空标题栏控件后调用 `set_decorated(true)`，由 GTK 提供阴影和拖边缩放，CSS 去掉圆角。
- `vbox → gtk::Overlay → [Tauri 视图容器（上边距 34 px），外壳视图]`。外壳视图的高度由 `connect_get_child_position` 按状态决定，状态改变后调用 `queue_resize()`。不对外壳视图调用 `set_bounds`。
- 最小尺寸设在 `Overlay` 上：GTK 把 `tauri.conf.json` 里的最小值当成包含阴影的尺寸，窗口会偏小。
- 保存窗口大小用 `gtk_window.size()`，Tauri 的 `inner_size()` 会把阴影算进去。显示和隐藏窗口也直接调用 GTK，见第 8 节。
- 拖动标题栏：`mousedown` 调用 `start_dragging()`，双击切换最大化。

### Windows

- 窗口缩放时用 `set_bounds` 重排两个视图。最小化时窗口比标题栏还矮，跳过重排，否则网页会按错误的尺寸排版一次。
- 新建服务器视图后，用 `SetWindowPos(HWND_TOP)` 把外壳视图提回最上层。
- 拖动、双击和右键窗口菜单由现有的 `app-region: drag` 提供。没有拖动的单击仍会传给网页，所以外壳页自己的拖动处理只在不支持这个属性的 WebKit 上启用。
- 边缘缩放：左、右、下三边由窗口外侧的隐形边框负责；上边靠 Tauri 的缩放条，添加子视图后再次调用 `set_decorations(false)` 才会附加，每次新建服务器视图后要和外壳视图一起提到最上层。四边四角在 CI 上都已通过。
- 透明叠加可用：CI 的 Windows Server 2025 上，菜单带着圆角和阴影盖在网页上。不需要把菜单拆成独立视图。

### macOS

- 使用 `TitleBarStyle::Overlay`、隐藏系统标题，红黄绿按钮与标题栏垂直居中。配置里的 y 不是按钮的上边距，tao 换算后按钮中心在 `(14 + y) / 2`，所以写 20。`WindowBuilder` 没有设置按钮位置的方法，所以写在窗口配置里，用 `WindowBuilder::from_config` 读入。`TitlebarState.platform` 为 `darwin` 时，`shell-ui` 已经会让出按钮的位置，并且不画自己的按钮。
- 与 Windows 一样用 `set_bounds` 排布。新建服务器视图后，用 `addSubview:positioned:relativeTo:` 把它放到外壳视图下面，不动外壳视图，以免它丢失焦点。
- 拖动和双击与 Linux 做法相同。阴影和边缘缩放由系统提供。
- 进入系统全屏时标题栏高度为 0。

### 主题和首帧

- 网页的调色板由注入脚本采样后发给 Rust，Rust 转发给外壳视图，并保存 `mode` 和 `preset`。打开外壳页时，标题栏先沿用服务器页的颜色，等外壳页报告自己的颜色再换，与完整版一致，否则会闪一下上一次的颜色。
- 采样代码现在写在 `native/desktop/src/preload-remote.ts` 的 `installThemeObserver`，移到 `native/shell-ui/src/page-theme.ts`，由两个桌面端共用，内容不变。外壳页首帧前应用外观的代码同样移到 `appearance.ts` 共用。
- 窗口先隐藏创建，背景色取自保存的外观，外壳页就绪后再显示。
- 服务器视图先打开 `about:blank`，没有 `pika_theme` Cookie 时写入一个，再打开服务器地址。

## 4. 两个网页接口

### 权限边界

- 外壳视图使用静态 capability，只对本地页面开放外壳命令。
- 服务器视图用 `CapabilityBuilder` 按来源授权：视图 `remote-*`、该服务器的来源、只有 `page_*` 命令，不开放任何 `core:*` 权限。Tauri 只能追加、不能撤销（`tauri-2.13.1/src/ipc/authority.rs:150`），所以每个来源在一次运行中只添加一次，数量不会随切换次数增长。
- 两份 capability 都只写 `webview`，不写 `window`：Tauri 对两者取“或”（`authority.rs:475`），写了窗口名会把权限给同一窗口里的另一个视图。原型写的是 `window`，不能照搬。
- 授权用的来源写成 URLPattern，其中冒号等字符有特殊含义，主机名必须转义，否则 IPv6 地址会让应用崩溃。
- 每个 `page_*` 命令都核对调用者是当前编号的服务器视图，并且地址来源与服务器一致。Tauri 在进入命令前就会按来源授权并解析参数，所以格式校验写在参数类型里。长度上限和取值范围沿用完整版主进程的校验（例如标题不超过 200 个字符）。
- Rust 到网页只通过 `eval` 调用注入脚本登记的函数，网页收不到事件，也看不到其他服务器（R9）。

### `window.pikaNative`（服务器页）

| 成员 | 做法 |
|---|---|
| `serverName`、`appVersion`、`connectedSince` | 创建视图时写入脚本 |
| `trackGeneration(id)` | 登记任务，包括自带密钥的直连对话，见第 7 节 |
| `clearTrackedGenerations()` | 退出账号或账号变化时清空登记，见第 7 节 |
| `notify(...)` | 类型里的必填成员，给一个空函数：有 `trackGeneration` 时网页不会调用它 |
| `showServerMenu`、`openServers` | 切换外壳视图状态，锚点乘以缩放比例；菜单的页面从标题栏下方开始，不用再加标题栏高度 |
| `setTemporaryTopic`、`navigation`、`mcpOAuth` | 与完整版语义相同 |
| `desktop.*` | 与完整版相同，但没有 `openLocalDataFolder`，存储统计里没有本地数据和更新安装包 |
| `setGenerating`、`shareLink`、`shareFile`、`saveFile` | 不提供，与完整版在 Windows 和 Linux 上一致 |

应用内快捷键（R15）由注入脚本处理，两个视图都有；WebView2 自带的快捷键全部关闭。返回在捕获阶段处理；其余的等网页处理完再执行，这样设置页可以把它们录制成全局快捷键。Linux 上 wry 只在顶层页面补发鼠标侧键事件，外壳页要转给所在的 iframe。macOS 改由菜单栏提供，脚本不处理，避免触发两次。

### `window.pikaShell`（外壳页）

沿用 `native/shell-ui/src/host.ts`，只拆出本地模式：

```ts
interface PikaShell {
  // desktop 里的 openLocalLog 和 getLocalError 移到这里；没有这一组就没有本地模式
  local?: { openLog(): Promise<void>; getError(): Promise<string | null> };
}
type ServerMenuData = { localName?: string /* 没有时不显示本机一行 */ };
```

`nav-stack.ts`、`main.ts` 和 `server-menu.ts` 里用 `host.desktop` 判断本地模式的地方改为判断 `host.local`。完整版两组都提供，行为不变；Android 两组都不提供，也不变。

## 5. 服务器与连接

配置文件（写临时文件再改名；无法解析时记录日志并使用默认值）：

```
servers[{id: UUID, name, url, zoom}]  lastServerId  connectedSince
hotkey  closeAction  notificationsEnabled  developerMode  appearance{mode, preset}
window{bounds{position[x, y], size[宽, 高]}, maximized}  removedServers[UUID]
```

连接流程，每一步都核对连接编号，过期的连接直接放弃：

1. 外壳页检查 `/api/health`，提示不是 Pika Chat、连不上或版本不一致。
2. `connect(id)`：删除旧服务器的临时对话，关闭旧视图，按 UUID 对应的 profile 新建视图。
3. 只有收到网页的第一条主题消息才算连接成功，切到 `Strip`。这条消息要通过第 4 节的核对，所以一定来自当前连接和该服务器。不使用“加载完成”事件：`about:blank` 和加载失败都会触发它（WebView2 见 `wry-0.58.2/src/webview2/mod.rs:774`，WebKitGTK 也一样）。
4. 以下情况显示 `?failed=<id>`，不露出浏览器自带的错误页：
   - 主框架没有得到服务器响应（域名、连接、TLS、超时）。Linux 用 `load-failed` 信号，Windows 用 `NavigationCompleted` 的错误码；被取消和转成下载的导航不算。
   - 连接后 30 秒仍未成功。macOS 上 wry 不报告加载失败，只能靠这一条。

   服务器返回的 HTTP 错误页照常显示，与完整版一致。

- **取消连接**：`shell-ui` 的取消和返回只在页面之间导航（`native/shell-ui/src/main.ts:226`），但最后一定会调用 `listServers` 或 `returnToServer`，完整版就靠这两处让进行中的连接失效（`native/desktop/src/main.ts:420`、`:741`）。新应用照做：收到其中任何一个，或者要切回外壳页时，作废进行中的连接编号并关闭它的视图，之后到达的主题消息因编号不符被丢弃。已经连上的服务器不受影响。旧服务器的视图在 `connect` 时已经关闭，没有页面可返回时 `returnToServer` 显示服务器列表，与完整版一致。
- **profile**：Linux 用 `data_directory(profiles/<UUID>)`，Windows 和 macOS 用 `profile_identifier(UUID)`。macOS 14 以下会退回所有服务器共用的数据，所以最低版本定为 14。
- **等待释放（Windows）**：视图关闭后，WebView2 还要一会儿才写完 Cookie 并释放文件，磁盘繁忙时更久。这期间为同一个 profile 新建的视图读不到任何 Cookie，像是退出了登录，它写入的也不会保存。所以 `connect` 先等 `views::profile_released`（能独占打开 `Network/Cookies`，最多 10 秒）再新建视图。在 CI 上连续切换：不等待时 73 次丢 4 次，等待后 163 次没有丢，其中只有 2 次真的需要等。网页的本地存储不受影响。macOS 是否有类似情况未验证。
- **改地址**：来源变化时换一个新的 UUID，旧 profile 走删除流程，名称、顺序和缩放保留。Cookie 不区分端口，沿用旧 profile 会把旧的登录凭据发给同一主机的另一个端口。`shell-ui` 保存后会重新读取列表，不受 UUID 变化影响。只改名称时更新标题，不重新加载。
- **删除服务器**：先删临时对话并关闭视图，再删除 profile。Windows 和 macOS 用 `remove_profile(UUID)`，Linux 直接删除目录。Tauri 会占用打开过的 profile 直到退出，文件可能删不掉或又被写入一次，所以把 UUID 记入 `removedServers`，下次启动时再删一遍。Linux 实测：登录数据立即消失，只剩一个空目录，下次启动时清除。重新添加会得到新的 UUID，因此一定是未登录状态。
- **进程崩溃**：按视图标签区分。Linux 用 `web-process-terminated`，Windows 用 `ProcessFailed`，macOS 用 Tauri 的 `on_web_content_process_terminate`。服务器视图自动重新加载一次，10 秒内再次崩溃则显示失败页。外壳视图也自动重新加载一次并恢复当前状态，10 秒内再次崩溃就不再重试，等窗口下次获得焦点时再加载。Windows 上 WebView2 的主进程退出会关掉所有视图，这时重启应用；启动不足 10 秒就发生则直接退出，避免反复重启。

## 6. 导航、下载和权限

| 情况 | 处理 |
|---|---|
| 主框架跳往其他来源，含服务器重定向 | 阻止，用系统浏览器打开 |
| 新窗口，其他来源 | 用系统浏览器打开（仅 http、https、mailto） |
| 新窗口，本服务器的 `/api/files/<id>` | 由 Rust 带登录 Cookie 下载到缓存目录，边收边写。S3 直连时会重定向到存储服务器，`reqwest` 跨主机时自动去掉 Cookie。允许列表里的扩展名用默认应用打开，其余只在文件管理器中定位。Windows 上写入“来自互联网”的标记，与浏览器下载的文件一致 |
| 新窗口，本服务器的其他地址 | 忽略 |
| 网页触发的下载和导出 | 先存到缓存目录，完成后弹出保存对话框再移动，取消则删除。S3 直连的下载链接如果被引擎当成跳转，就按第一行交给系统浏览器下载。目标路径在开始下载时记下，三个平台都用记下的路径：macOS 的完成回调不带路径（`wry-0.58.2/src/wkwebview/download.rs:98`） |
| 权限请求 | 只允许写剪贴板。录屏不走权限请求，另外关闭：Linux 关掉媒体流（网页没有用到），Windows 取消 `ScreenCaptureStarting`，macOS 由系统询问用户 |
| 拖放 | 关闭 Tauri 的拖放处理，交给网页。Linux 另见下文 |
| 右键 | 注入脚本在冒泡阶段取消浏览器自带菜单，三个平台同一做法，与完整版一致；网页自己的菜单不受影响 |

**Linux 上重新打开同一台服务器后的下载**：同一台服务器的视图始终用同一个标签 `remote-<UUID>`。Tauri 按数据目录复用网页上下文，wry 把下载处理挂在上下文上而且不移除（`wry-0.58.2/src/webkitgtk/web_context.rs:314`），所以 A → B → A 之后，最先收到下载的是旧视图的处理函数；Tauri 按标签找不到旧视图就取消下载（`tauri-2.13.1/src/webview/mod.rs:903`）。M2 实测：标签每次不同时，切回来之后下载和导出都没有反应；沿用标签后正常。旧的处理函数也会触发完成事件，所以完成处理取出记录后，重复调用时什么也不做。同一个地址可以同时下载两次，所以按目标路径找记录；macOS 和下载失败时没有路径，才按地址找。

**Linux 上拖入文件**：WebKitGTK 修复 CVE-2025-13947 之后，网页收不到从其他程序拖来的文件，至今没有恢复（<https://bugs.webkit.org/show_bug.cgi?id=323277>），用最小的 WebKitGTK 窗口也能复现。由外壳补上：

1. GTK 的拖放信号先到外壳。来源是其他程序、内容是本地文件时，通知 `dropped-files.ts`，它把网页看不到文件的拖动事件换成带 `Files` 的同类事件，网页照常显示提示层。
2. 松手时脚本打开一个文件输入框，WebKit 随即询问选了哪些文件，外壳用拖入的文件回答，不显示对话框。脚本再用得到的文件触发 `drop`。文件由 WebKit 直接读取，不经过 Rust。

那个漏洞是网页把自己发起的拖动写成任意本地文件。这里只接受其他程序发起的拖动，而且只在松手后的那一次询问里交出文件。引擎修好后，网页直接收到文件，这段代码自动不起作用。

`on_navigation` 底层的两个接口（WebKitGTK 的 `decide-policy`、WebView2 的 `NavigationStarting`）对服务器重定向也会触发，对所有框架生效；网页里目前没有 iframe，不受影响。扩展名允许列表与 `native/desktop/src/main.ts` 的 `OPENABLE_EXTENSIONS` 保持一致。

## 7. 通知

```
网页得到任务 id ─ trackGeneration(id) → Rust 登记（只属于当前服务器）
每 10 秒一轮，间隔固定：读一次 Cookie，并行查询全部任务
  GET /api/chat/generations/<id>，需要通知时再取 /api/topics/<id>，两步合计时限 8 秒
  进行中，且有新的审批 id → 通知一次“等待审批”，同一轮的多个合并
  completed → 通知“已完成”   failed / interrupted → 通知“失败”   stopped → 不通知
  已结束 → 记为已结束，不再查询
  返回 401、403、404、410 → 移除登记
  其他错误（429、5xx、超时、断网）→ 下一轮再查
```

- 服务端和网页改动取自原型的 `e85eebe`（查询单个任务）和 `50bd337`（登记任务）。任务结束后接口不再返回助手 id，话题标题和跳转路径从 `/api/topics/<id>` 取。
- 不区分模型来源。自带密钥的直连对话由网页执行，但服务端同样有任务和最终状态，网页中断时记为 `interrupted`；原型也会登记它们。如果再让网页调用 `notify`，就会重复通知（R18）。
- 移除登记的四个状态码与网页放弃重连时相同（`src/components/chat/chat-pool.ts:531`）。
- 已结束的任务要记住，不能直接移除：任务在断网期间结束时，网页在窗口重新显示后还会重连一次并再次登记，这时再收起窗口，同一个任务会通知两次（实测）。清空登记时一并清除。
- 间隔 10 秒加查询 8 秒，最迟 18 秒发出通知，留在 20 秒以内。
- 网页继续其他设备发起的任务时也会登记：打开一个正在生成的话题，`ChatView` 会主动调用 `resumeGeneration()`（`src/components/chat/ChatView.tsx:828`）。这属于 R17 的“正在跟踪”，不需要区分设备。
- **退出账号**：不能只等 401。退出前发出的查询可能在退出后才成功返回，马上重新登录同一账号时也不会出现 401。网页在 `signOutAndReset()` 确认退出后（`src/lib/sign-out.ts`），以及 `AccountProvider` 发现账号变化时，调用 `clearTrackedGenerations()`；迟到的结果过不了发送前的核对。
- 登记时不判断前后台，只在发通知时判断：`views::is_active`（见第 3 节）成立，并且处于 `Strip` 状态才算在前台。所以“发完立刻关窗”不会漏。
- 用户离开窗口时立即多查一轮，已经结束的任务只记下，不通知：用户已经看到它结束。只靠每 10 秒一轮，看着回复结束后马上关窗，仍会收到“已完成”（实测）。还在等待审批的不记，由下一轮照常通知。离开后、服务器回答前的一瞬间结束的任务也算看过。
- 切换服务器时清空登记。两步查询都完成、准备发通知时，再核对一次登记仍在。网页恢复正在进行的对话时会重新登记。

点击通知：

- **Linux**：直接用 `zbus` 调用桌面的通知服务，监听默认动作，`desktop-entry` 设为应用标识，系统才能显示正确的名称和图标。不用 `notify-rust`：它每读一条消息就重新建立一次消息流（`notify-rust-4.18.2/src/xdg/zbus_rs.rs:147`），而 GNOME 在点击时紧接着发出 `ActivationToken` 和 `ActionInvoked` 两条消息，后一条会丢失，点击没有反应（实测）。`zbus` 本来就在依赖里。
- **Windows**：系统通知带 `<应用标识>:<话题地址>`，由安装程序注册的协议启动应用，单实例插件转给正在运行的窗口；应用没有运行时，链接是启动参数，首次连接直接打开这个话题。任何网页都能发出这种链接，所以只接受当前服务器的 `/assistant/` 路径，其他链接只显示窗口。
- **macOS**：用 `mac-usernotifications`（`notify-rust` 的 `preview-macos-un` 也基于它），使用系统现行的 `UNUserNotificationCenter`，首次通知前请求授权，等待点击的方式与 Linux 相同。不经过 `notify-rust`：它的接口是同步的，主线程的事件循环当时不在空闲状态就会报错，也不会请求授权。退出应用后点击旧通知只会启动应用，不会跳转话题。

## 8. 托盘、快捷键和退出

- **单实例**：`tauri-plugin-single-instance`，再次启动时显示已有窗口并处理链接参数（`main.rs` 的 `started`）。没有会话总线时插件不起作用，应用照常启动。
- **托盘**：Linux 用 Tauri 的 `linux-ksni`，直接通过 D-Bus 提供图标，不加载系统的托盘库；默认的实现找不到 `libayatana-appindicator3` 时会让应用在启动时崩溃。桌面没有托盘时图标不出现，托盘晚于应用启动时自动补上。Windows 和 Linux 左键切换窗口，右键打开菜单；macOS 点击打开菜单，用现有的模板图标。点击托盘图标会先让窗口失去焦点，所以 300 毫秒内失去过焦点也算“正在使用”，否则左键永远不会隐藏窗口。
- **Tauri 命令行仍会查找托盘库**：只要开启 `tray-icon`，它就在打包时用 pkg-config 查找，找不到直接失败，并把它写进安装包的依赖。所以构建机要装 `libayatana-appindicator3-dev`，安装包会多一个用不到的依赖 `libayatana-appindicator3-1`（rpm 为对应的库文件），受支持的系统都有。
- **关闭窗口**：按 `closeAction` 隐藏或退出，macOS 只隐藏，`RunEvent::Reopen` 时重新显示。窗口是否显示由 `Shell.visible` 记录，不问 Tauri：Linux 上它的结果会晚一步。
- **macOS 菜单栏**：沿用完整版的内容，“视图”里多一项“返回”。“编辑”菜单不能省，否则网页里的复制和粘贴快捷键不可用。返回、重新加载和缩放通过 `pika-shortcut` 事件交给 `src/shortcuts.ts`，与其他系统执行同样的操作。“退出”用自己的菜单项：系统自带的会立即结束应用，来不及删除临时对话。从 Dock 图标退出或注销时仍是这样，tao 没有提供拦截的办法，由服务器清理。
- **全局快捷键**：Windows、macOS 和 X11 用 `tauri-plugin-global-shortcut`，Wayland 用 `ashpd`。先登记应用标识，再以快捷键文本作为编号绑定，换键时系统会重新询问。桌面环境没有这个接口时，录制返回失败，网页按现有方式提示；启动时只记日志。默认快捷键与完整版相同，同时运行时先注册的生效。
  - 启动时用户在系统确认框点取消，就把快捷键设为空，否则每次启动都会再问。录制时点取消则保留原来的，GNOME 不会为它再问一次。GNOME 对取消只返回“其他错误”，所以确认框返回的任何失败都按取消处理。
  - 确认框不属于应用窗口，可能被窗口盖住。它还开着时，录制新快捷键立即返回失败，不排队等待。
  - `ashpd` 用 0.13：0.14 起依赖 zbus 6，而单实例插件和托盘用 zbus 5，会打包两份。
  - X11 上不能用单引号键，插件把它当成另一个字符，录制返回失败。
- 网页录制器输出 Electron 格式（`src/lib/desktop-hotkey.ts`）。插件能直接读取，只有 `Return` 要换成 `Enter`；Wayland 接口用 X 的键名，写成一张表并加单元测试。
- **窗口位置**：隐藏和退出时保存，窗口第一次显示前恢复。
  - Wayland 不允许应用指定位置，只恢复大小和最大化状态。
  - Windows 用 `GetWindowPlacement` 和 `SetWindowPlacement`：系统自己记得最大化之前的位置，也会把屏幕外的窗口移回来。设置两次，因为移到缩放比例不同的显示器时窗口大小会被调整。
  - macOS 只保存当前的位置和大小，最大化的窗口就是一个同样大的窗口。
  - Linux 和 macOS 上，标题栏的中点不在任何显示器里时不恢复位置。
  - X11 上，最大化的窗口隐藏后会忘记原来的大小，所以每次显示前重新设置；这样还原后大小不变，但位置居中。
- **显示窗口**：Wayland 不允许应用把自己的窗口提到前面，GNOME 只会弹出“已就绪”通知；但新出现的窗口会得到焦点，所以先隐藏再显示，打开着的提示框随后同样处理，否则会留在窗口后面。X11 要先更新窗口的用户操作时间，否则窗口管理器认为用户正在用别的窗口，不给焦点。
- **隐藏后网页继续运行**：
  - Linux 实测隐藏 12 分钟，流式输出照常写入页面，计时器稳定在每秒一次，没有越来越慢；没有另外关闭这个限制。
  - Windows 用浏览器参数 `--disable-background-timer-throttling` 关闭限制，Chromium 默认会在隐藏几分钟后把计时器降到每分钟一次；`smoke-windows.ps1` 会检查。所有视图的浏览器参数必须相同，而且会替换掉 wry 的默认参数，要一起写上。
  - macOS 用 Tauri 的 `background_throttling`。
- **退出**：标题栏、托盘、菜单栏和 `ExitRequested` 都走 `window::quit`，只执行一次：保存设置，隐藏窗口，移除托盘图标，删除当前临时对话（最多等 3 秒），再退出。等待期间已经让出单实例，再次启动会得到新的窗口。更新安装前的收尾见第 12 节。收进托盘时不删除。

## 9. MCP 授权

与完整版的契约相同：`prepare()` 在 `127.0.0.1` 的随机端口开始监听，返回 `{ kind: "desktop", port }`；`open()` 打开系统浏览器，收到 `/mcp/oauth/return` 后校验 `requestId` 并返回 `ticket`，10 分钟超时。检查条件沿用 `native/desktop/src/mcp-oauth.ts`：只接受 GET，`Host`、路径和参数必须完全一致。

用 `tokio` 的 `TcpListener` 监听：丢弃它就会停止等待并关闭端口，标准库的 `accept` 则无法中途取消。请求头用依赖里已有的 `httparse` 解析，不手写解析，也不引入 HTTP 服务框架。

每次 `prepare()` 只属于当时的页面。取消、切换服务器、网页刷新或跳转、网页进程退出和应用退出时关闭监听并返回空结果，之后到达的回调没有接收者，不会交给新页面。收进托盘时保持。

## 10. 外壳自己的网络请求

- 统一使用 `reqwest`，更新插件本来就依赖它；全部请求共用 `http::configure` 里的一份配置。TLS 用 `native-tls`：Windows 走 SChannel，macOS 走系统安全框架，Linux 走系统的 OpenSSL，直接使用系统证书，也不用打包加密库。
- 代理：Windows 和 macOS 由 `reqwest` 读取系统设置；Linux 用 `Proxy::custom` 调用 GIO 的 `ProxyResolver`，与 WebKitGTK 使用同一来源：GNOME 里是系统设置，其他桌面还会读取环境变量。更新插件通过 `configure_client` 使用同样的配置。
  - `reqwest` 只在创建客户端时读取一次 Windows 和 macOS 的代理设置，而应用会在托盘里运行很多天，所以每次使用都新建客户端（任务查询每轮一个），不保留。Linux 上每次连接都重新询问 GIO，改动立即生效。
  - SOCKS 代理只在 Linux 上支持，由代理解析主机名（`socks5h`），与 GIO 一致。
- **登录 Cookie**：任务查询、删除临时对话和下载附件共用一个函数，用 `cookies()` 取出当前 profile 的全部 Cookie，放进 `reqwest` 自带的 `cookie::Jar`，由它按请求地址匹配域名、`Path`、`Secure` 和有效期，得出这一次请求的 `Cookie` 头，不自己写匹配规则；放入前统一 IPv6 方括号的写法。只把算出的请求头加到这一次请求上，不把 Jar 交给客户端：Jar 不区分端口，重定向到同一主机的其他端口时会带上登录凭据，而单独加的请求头在主机、端口或协议变化时会被 `reqwest` 去掉（`reqwest-0.13.5/src/redirect.rs:239`）。不用 `cookies_for_url`：它在 macOS 上与 `url.domain()` 比较，服务器是 IP 地址时永远取不到（`wry-0.58.2/src/wkwebview/mod.rs:1315`）。三个平台走同一条路径，在 Windows 和 Linux 上实测也能覆盖它，匹配部分另加单元测试。读取会等待主线程，只能在后台线程调用。
- **时限**：`reqwest` 默认没有总时限，要逐项设置：地址检查 5 秒，任务查询 8 秒，删除临时对话 3 秒。附件下载只限制连接和两次读取之间的时间，不限制总时长。

## 11. 设置、存储和日志

- 网页 `PikaNativeDesktop.openLocalDataFolder`、`DesktopStorageUsage.localDataBytes` 和 `updaterCacheBytes` 改为可选。没有时，`DesktopSettingsSection` 不显示对应的行，合计也不计入。统计返回前会先显示全部四行，实测约 6 毫秒后去掉多余的两行，不另外处理。
- 存储统计只算列表里各服务器的引擎磁盘缓存，外壳视图自己的缓存不算。Windows 上包括 `Cache`、`Code Cache`、`GPUCache` 和两个 Dawn 目录，macOS 上是 `NetworkCache`。WebKit 用硬链接把同一份内容放在两个目录里，所以大小要除以链接数，否则会多算一倍。
- 清理网页缓存只清磁盘缓存，不删除 profile 目录。Linux 上缓存和 Cookie 就在同一个目录里（`wry-0.58.2/src/webkitgtk/web_context.rs`），删错会丢失登录：
  - Linux：保留本次打开过的每台服务器的 `WebsiteDataManager`，调用它的 `clear(DISK_CACHE)`；没打开过的只删 `WebKitCache` 子目录。
  - Windows：当前服务器用 `Profile2::ClearBrowsingData(DISK_CACHE)`；其他的只删 profile 目录里的缓存子目录，被占用的文件跳过。
  - macOS：按 UUID 取得 `WKWebsiteDataStore`，调用 `removeDataOfTypes`，不需要打开视图。
- 清理日志和临时文件：清空 `desktop.log`，删除 `desktop.log.1` 和附件、下载的缓存目录。与完整版一样，正在进行的下载会丢失。
- 开发者模式与完整版相同：打开后，关于页、外壳页页脚和托盘菜单里有打开开发者工具和日志的入口，日志在文件管理器中定位。Tauri 的 `devtools` 对所有视图始终生效，不能随设置开关，所以由打开工具的命令检查设置。其他入口本来就关闭：右键菜单由脚本拦截，WebView2 的快捷键已关闭，WebKitGTK 没有对应的快捷键。macOS 上视图因此始终允许 Safari 的“开发”菜单连接，这一处无法随设置关闭。
- 开发者工具在 Linux 上默认停靠在视图内部。外壳视图平时只有标题栏那么高，停靠后标题栏会消失，所以它的工具改为单独的窗口；服务器页保持停靠。托盘入口先显示窗口。
- 日志 `desktop.log`：启动时超过 1 MB 就改名为 `desktop.log.1` 并新建。只记录本程序自己的消息和崩溃信息，不收依赖库的日志，不记录 Cookie、令牌和对话内容。附件下载和打开浏览器出错时去掉地址，因为 S3 直连的地址里带有签名；`open` 的错误信息会包含完整的命令。
- Linux 内存：不限制网页引擎的内存增长。实测 `JSC_heapGrowthMaxIncrease` 没有效果，`JSC_forceRAMSize` 最多省约 20 MB（约 4%），不值得依赖引擎的非正式选项，数据见 `research/acceptance.md`。

## 12. 打包、更新和发布

| 平台 | 安装包 | 要点 |
|---|---|---|
| Windows | NSIS，按用户安装 | 英文和简体中文，图片与完整版相同，只换底色；可选目录，卸载时可选删除数据；缺少 WebView2 时下载安装；注册通知用的协议：`tauri.windows.conf.json` 里写上 `plugins.deep-link` 的协议名，Tauri 自带的安装模板就会为当前用户注册，卸载时移除，不需要安装 `deep-link` 插件，也不用另写安装脚本 |
| Linux | deb、rpm，xz 压缩 | 在 Ubuntu 22.04 上构建；声明 WebKitGTK（2.42 或更新，wry 链接的接口从这一版才有）和 OpenSSL 3 依赖，GTK 3 和托盘库由 Tauri 自动加入，见第 8 节 |
| macOS | Apple 芯片和 Intel 各一个 dmg | 分别在 `macos-latest` 和 `macos-15-intel` 上构建；临时签名（`signingIdentity: "-"`），与完整版一样需要用户执行一次 `xattr`；最低系统版本 14.0 |

- **`.desktop` 文件**：真正的文件命名为 `<应用标识>.desktop`，通过 `files` 加入安装包，否则 Wayland 快捷键会被系统拒绝。Tauri 自动生成的 `Pika Chat Remote.desktop` 用模板写成 `Hidden=true`，等同于不存在。
- **Linux 依赖**：
  - rpm 按库名声明 `libssl.so.3()(64bit)`。Fedora 45 自带的是 OpenSSL 4，靠这一条才会装上 `openssl3-libs`。
  - 网页播放 mp3、wav 和 webm 所需的插件随 WebKitGTK 安装；AAC 和 H.264 还需要 libav 插件，deb 和 rpm 都把它写成推荐依赖。
  - 应用内更新用 `dpkg -i` 和 `rpm -U` 安装，不会补装新的依赖，所以以后新增依赖时，旧版本无法直接更新。
- **macOS 的 `Info.plist`**：`NSAllowsArbitraryLoadsInWebContent` 允许网页视图打开 http 服务器；`NSLocalNetworkUsageDescription` 说明为什么访问局域网。系统会在首次访问局域网时询问，允许之前的那次地址检查会失败，重试即可。
- **更新**：`tauri-plugin-updater` 读取最新 Release 里的 `latest-remote.json`，键为 `windows-x86_64`、`linux-x86_64-deb`、`linux-x86_64-rpm`、`darwin-aarch64` 和 `darwin-x86_64`；macOS 的更新包是 `.app.tar.gz`，打包目标要写 `app,dmg`，只写 `dmg` 不会生成它。更新包下载到内存并验签（`Update::download` 直接返回内容，只有几 MB），用户确认后安装，选择以后再说就丢弃，不建立更新缓存。清单里只有 `version` 和 `platforms`；签名里带有版本号，从第一版起打开 `requireSignedVersion`，把旧的安装包冒充新版本会被拒绝。预发布版本不会成为 GitHub 的 “latest”，因此不会推送给用户。
- **更新过程**：同一时间只进行一次检查，期间再次点击只显示窗口，Linux 上还会把打开着的提示框带到前面。提示框没有父窗口，因为窗口可能已收进托盘，有父窗口的提示框会一起消失。用户选择安装后，先与退出一样收尾（`window::shut_down`：保存设置、隐藏窗口、移除托盘图标、删除临时对话），再安装并重启。这时不让出单实例，安装期间再次启动没有反应：新启动的应用会清空下载目录，删掉正要安装的 rpm，或者继续以旧版本运行；安装失败时提示用户，然后重新启动原来的版本。Windows 上由安装程序结束并重新启动应用。
- **deb 取消授权**：插件在 `pkexec` 失败后还会依次尝试 `zenity` 或 `kdialog` 询问密码和终端里的 `sudo`，所以用户取消后可能再看到一次密码框。
- **更新 rpm**：Fedora 45 的 rpm 默认拒绝安装没有签名的包，而插件执行的正是 `rpm -U`，会失败。下载时已经用我们自己的密钥验签，所以更新代码要自己执行 `pkexec rpm -U --nosignature <文件>`，不用插件的安装。用户首次安装用 `dnf install`，不受影响。
- **签名**：公钥写在 `tauri.conf.json` 的 `plugins.updater.pubkey`；CI 使用 `TAURI_SIGNING_PRIVATE_KEY` 和 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。密钥由用户自己生成和保管，不经过对话。更新文件由 `tauri.updates.conf.json` 打开，工作流只在有密钥时把它传给 `pnpm dist`，所以 `ci.yml`、来自 fork 的 PR 和本地打包都不需要密钥。两者不配对时 Tauri 只在打包日志里警告，而这样发布的应用再也无法更新，所以 `release-assets.mjs merge` 会比较公钥和签名里的密钥编号，不一致就让发布失败。缺少密钥时没有签名文件，同一步也会失败，这时还没有发布任何东西。
- **CI**：新增可复用的工作流 `.github/workflows/desktop-remote.yml`，包含三个平台的 clippy、测试和打包。macOS 分别在 Apple 芯片和 Intel 机器上构建，并从 dmg 启动一次应用，确认能连接服务器、10 秒内不退出；Windows 任务安装后用真实的鼠标键盘操作窗口（`scripts/smoke-windows.ps1`）。两者都连接 `scripts/smoke-server.mjs`，并上传截图。`ci.yml` 和 `release.yml` 都调用它，也可以手动运行，用来产出测试包。
- **发布**：每台构建机在上传前用 `release-assets.mjs rename` 把产物改名为 `pika-chat-remote-<版本>-<系统>-<架构>.<扩展名>`，与完整版的命名方式一致，签名文件随之改名（验签不看文件名）。改名不能推迟到合并之后：Tauri 给两个 macOS 架构生成同名的 `Pika Chat Remote.app.tar.gz`。
- **合并和清单**：`release-assets` 任务等待全部客户端构建，把名为 `desktop-*` 和 `android-apk` 的产物各下载到单独的目录，由 `release-assets.mjs merge` 检查重名和缺少的文件，合并到一个目录，并用签名生成 `latest-remote.json`，再作为一个产物上传，其中不含签名文件。下载时不能合并（`merge-multiple`），否则同名文件会先互相覆盖。截图的产物因此不能以 `desktop-` 开头。
- **手动运行**：在分支上手动触发 `release.yml`，会构建全部客户端和 Docker 镜像，直到生成清单，但不发布任何东西：镜像只在标签上推送，`build-and-push` 和依赖它的 `create-release` 也只在标签上运行。
- **发布顺序**：`build-and-push` 等待 Docker 构建和 `release-assets`，`create-release` 只下载合并好的产物并发布。任何一个构建或清单出错时，Docker 镜像和 Release 都不会发布。

## 13. 对现有代码的改动

| 位置 | 改动 | 对现有客户端的影响 |
|---|---|---|
| 服务端 | 新增 `GET /api/chat/generations/[id]` | 无，只是新增 |
| `chat-pool.ts`、`ChatPoolBridge.tsx`、`global.d.ts` | 任务登记 | 没有 `trackGeneration` 时走原路径 |
| `DesktopSettingsSection.tsx`、`global.d.ts` | 本地数据和更新安装包两行可选 | 完整版仍提供，显示不变 |
| `native/shell-ui` | 拆出 `host.local`，导出标题栏和主题采样；`servers.ts:5` 的 `URL.parse` 改为先用 `URL.canParse` 判断再 `new URL`，因为 macOS 14 的网页引擎没有前者 | 完整版和 Android 行为不变 |
| `native/desktop` | 提供 `host.local`，改用共用的主题采样 | 行为不变，需回归 |
| CI、README、外壳规范 | 新增任务和说明 | 无 |

## 14. 取舍

- **两个视图，不用三个**：省约两个网页进程（各 60–75 MB）。代价是外壳视图要随状态改变大小。
- **复用 `shell-ui`，不用 Rust 画界面**：外观与完整版自然一致，也只维护一份。代价是常驻一个网页进程。
- **轮询，不用长连接**：每 10 秒一次、只在有登记任务时进行，足以满足 20 秒的要求，断网恢复也更简单。
- **Windows 和 macOS 上，外壳自己的请求不支持 PAC 代理脚本和 SOCKS 代理**：`reqwest` 不读取这两种系统设置，需要另写一套系统接口。固定的 HTTP 代理不受影响，网页本身也不受影响，有实际需求再补。

## 15. 回滚

- 新应用独立安装、独立更新，不会改动完整版。发布后有严重问题时，从 Release 中撤下它的安装包和 `latest-remote.json`，已安装的用户停在原版本。
- 在 `release.yml` 里去掉对新工作流的调用，就恢复原来的发布流程。
- 服务端和网页改动都是新增或可选，保留也不影响现有客户端。影响现有客户端的代码集中在三处：`chat-pool.ts` 和 `ChatPoolBridge.tsx`（所有客户端的完成通知）、`shell-ui` 的 `main.ts` 和 `nav-stack.ts`（完整版和 Android 的启动流程）、`native/desktop/src/preload-remote.ts`（完整版的主题同步）。
