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
  package.json               build / dev / dist / test / typecheck
  scripts/build.mjs          esbuild 打包两份脚本和外壳页，复制 shell-ui/dist
  scripts/release-assets.mjs 上传前改名，合并后生成 latest-remote.json
  src/shell-host.ts          定义 window.pikaShell，注入外壳视图的所有框架
  src/remote-bridge.ts       定义 window.pikaNative，注入服务器视图的主框架
  src/chrome/                外壳视图的顶层页面（index.html、main.ts、style.css）
  src-tauri/
    tauri.conf.json  Cargo.toml  Cargo.lock  build.rs  capabilities/  icons/  linux/*.desktop
    src/  main  config  views  shell  page  watcher  toast  hotkey  oauth  updates  http  storage  i18n
```

- 平台相关的窗口代码放在 `views/linux.rs`、`views/windows.rs` 和 `views/macos.rs`，其余文件共用。
- 版本号：`tauri.conf.json` 的 `version` 指向根目录 `package.json`。
- 发布配置沿用原型：`opt-level = "s"`、`lto`、`codegen-units = 1`、`strip`、`panic = "abort"`。
- Tauri 开启 `unstable`（多视图）、`tray-icon`、`devtools`（开发者模式需要）。多视图接口仍可能变动，所以提交 `Cargo.lock`，升级 Tauri 单独进行并重测第 3 节。

| 标识 | 值 |
|---|---|
| 应用标识，也是 Windows 通知用的链接协议名 | `io.github.jasonzzx.pikachat.remote` |
| 程序名、deb 和 rpm 包名 | `pika-chat-remote` |
| 配置 | Linux `~/.config/<标识>/`，Windows `%APPDATA%\<标识>\`，macOS `~/Library/Application Support/<标识>/`，文件名 `config.json` |
| 网站数据、日志 | Linux `~/.local/share/<标识>/`，Windows `%LOCALAPPDATA%\<标识>\`，macOS `~/Library/WebKit/<标识>/` 和 `~/Library/Logs/<标识>/` |

## 3. 窗口与视图

### 外壳视图

窗口用 `WindowBuilder` 创建，两个视图都用 `add_child` 加入，三个平台相同，也与试验程序一致。

顶层页面直接挂载 `shell-ui` 的标题栏（Windows 的系统拖动区域不保证支持 iframe），下面放两个同源 iframe：服务器列表页和菜单页（`shell/index.html` 加原有的查询参数）。`shell-host.ts` 在顶层定义 `pikaShell`，iframe 直接引用顶层的对象，所以三部分共用一个网页进程。

| 状态 | 外壳视图大小 | 显示内容 |
|---|---|---|
| `Strip` | 顶部 34 px | 标题栏 |
| `Page` | 整个窗口 | 标题栏 + 列表、表单、连接中或失败页 |
| `Menu` | 整个窗口，标题栏以下透明 | 标题栏 + 服务器菜单 |

- 状态由 Rust 保存。进入 `Page` 或 `Menu` 时，先让页面渲染新内容，页面回报就绪后再扩大视图，避免闪出上一次的画面。回到 `Strip` 时先缩小再清空。
- 进入 `Page` 时服务器视图不隐藏、不重载，只是被盖住（R7）。
- 每次离开 `Menu` 或 `Page` 都调用服务器视图的 `set_focus()`。窗口重新获得焦点时，按当前状态聚焦对应视图。
- 菜单在失去焦点、缩放、最小化、隐藏和最大化时关闭，与完整版一致。
- 网页全屏（例如视频）时标题栏高度为 0，服务器视图占满窗口。Linux 监听 `enter-fullscreen`，Windows 监听 `ContainsFullScreenElementChanged`。

### Linux

- 窗口按无边框创建，放入空标题栏控件后调用 `set_decorated(true)`，由 GTK 提供阴影和拖边缩放，CSS 去掉圆角。
- `vbox → gtk::Overlay → [Tauri 视图容器（上边距 34 px），外壳视图]`。外壳视图的高度由 `connect_get_child_position` 按状态决定，状态改变后调用 `queue_resize()`。不对外壳视图调用 `set_bounds`。
- 保存窗口大小用 `gtk_window.size()`，Tauri 的 `inner_size()` 会把阴影算进去。
- 拖动标题栏：`mousedown` 调用 `start_dragging()`，双击切换最大化。

### Windows

- 窗口缩放时用 `set_bounds` 重排两个视图。
- 新建服务器视图后，用 `SetWindowPos(HWND_TOP)` 把外壳视图提回最上层。
- 拖动、双击和右键窗口菜单由现有的 `app-region: drag` 提供。
- 边缘缩放：添加子视图后再次调用 `set_decorations(false)`，让 Tauri 重新附加缩放层。无效时在外壳层自己处理边缘命中。
- 透明叠加不可用时，把菜单拆成按需创建的独立视图，外壳视图继续负责标题栏。点外面关闭和焦点恢复的做法等 M1 实测失败后再设计，不预先实现。

### macOS

- 使用 `TitleBarStyle::Overlay`、隐藏系统标题，红黄绿按钮放在 (12, 10)，与完整版相同。`WindowBuilder` 没有设置按钮位置的方法，所以写在窗口配置里，用 `WindowBuilder::from_config` 读入。`TitlebarState.platform` 为 `darwin` 时，`shell-ui` 已经会让出按钮的位置，并且不画自己的按钮。
- 与 Windows 一样用 `set_bounds` 排布。新建服务器视图后，用 `addSubview:positioned:relativeTo:` 把它放到外壳视图下面，不动外壳视图，以免它丢失焦点。
- 拖动和双击与 Linux 做法相同。阴影和边缘缩放由系统提供。
- 进入系统全屏时标题栏高度为 0。

### 主题和首帧

- 网页的调色板由注入脚本采样后发给 Rust，Rust 转发给外壳视图，并保存 `mode` 和 `preset`。
- 采样代码现在写在 `native/desktop/src/preload-remote.ts` 的 `installThemeObserver`，移到 `native/shell-ui/src/page-theme.ts`，由两个桌面端共用，内容不变。
- 窗口先隐藏创建，背景色取自保存的外观，外壳页就绪后再显示。
- 服务器视图先打开 `about:blank`，没有 `pika_theme` Cookie 时写入一个，再打开服务器地址。

## 4. 两个网页接口

### 权限边界

- 外壳视图使用静态 capability，只对本地页面开放外壳命令。
- 服务器视图用 `CapabilityBuilder` 按来源授权：视图 `remote-*`、该服务器的来源、只有 `page_*` 命令，不开放任何 `core:*` 权限。Tauri 只能追加、不能撤销（`tauri-2.13.1/src/ipc/authority.rs:150`），所以每个来源在一次运行中只添加一次，数量不会随切换次数增长。
- 两份 capability 都只写 `webview`，不写 `window`：Tauri 对两者取“或”（`authority.rs:475`），写了窗口名会把权限给同一窗口里的另一个视图。原型写的是 `window`，不能照搬。
- 每个 `page_*` 命令先核对调用者是当前编号的服务器视图，并且地址来源与服务器一致，然后才解析参数。长度上限和取值范围沿用完整版主进程的校验（例如标题不超过 200 个字符）。
- Rust 到网页只通过 `eval` 调用注入脚本登记的函数，网页收不到事件，也看不到其他服务器（R9）。

### `window.pikaNative`（服务器页）

| 成员 | 做法 |
|---|---|
| `serverName`、`appVersion`、`connectedSince` | 创建视图时写入脚本 |
| `trackGeneration(id)` | 登记任务，包括自带密钥的直连对话，见第 7 节 |
| `clearTrackedGenerations()` | 退出账号或账号变化时清空登记，见第 7 节 |
| `notify(...)` | 类型里的必填成员，给一个空函数：有 `trackGeneration` 时网页不会调用它 |
| `showServerMenu`、`openServers` | 切换外壳视图状态，锚点乘以缩放比例并加上标题栏高度 |
| `setTemporaryTopic`、`navigation`、`mcpOAuth` | 与完整版语义相同 |
| `desktop.*` | 与完整版相同，但没有 `openLocalDataFolder`，存储统计里没有本地数据和更新安装包 |
| `setGenerating`、`shareLink`、`shareFile`、`saveFile` | 不提供，与完整版在 Windows 和 Linux 上一致 |

应用内快捷键（R15）由注入脚本在捕获阶段处理，两个视图都有；WebView2 自带的快捷键全部关闭。macOS 改由菜单栏提供，脚本不处理，避免触发两次。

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
window{x, y, width, height, maximized}  pendingRemovals[UUID]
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
- **改地址**：来源变化时换一个新的 UUID，旧 profile 走删除流程，名称、顺序和缩放保留。Cookie 不区分端口，沿用旧 profile 会把旧的登录凭据发给同一主机的另一个端口。`shell-ui` 保存后会重新读取列表，不受 UUID 变化影响。只改名称时更新标题，不重新加载。
- **删除服务器**：先删临时对话并关闭视图，再删除 profile。Windows 和 macOS 用 `remove_profile(UUID)`。Linux 上 Tauri 会占用打开过的 profile 直到退出（`tauri-runtime-wry-2.14.0/src/lib.rs:2578`），所以先用它的 `WebsiteDataManager` 清空全部数据，目录留到下次启动再删；本次没打开过的直接删目录。没能立即删除的都记入 `pendingRemovals`，下次启动、创建视图之前处理。重新添加会得到新的 UUID，因此一定是未登录状态。
- **进程崩溃**：按视图标签区分。Linux 用 `web-process-terminated`，Windows 用 `ProcessFailed`，macOS 用 Tauri 的 `on_web_content_process_terminate`。服务器视图自动重新加载一次，10 秒内再次崩溃则显示失败页。外壳视图也自动重新加载一次并恢复当前状态，10 秒内再次崩溃就不再重试，等下次显示窗口时再加载。

## 6. 导航、下载和权限

| 情况 | 处理 |
|---|---|
| 主框架跳往其他来源，含服务器重定向 | 阻止，用系统浏览器打开 |
| 新窗口，其他来源 | 用系统浏览器打开（仅 http、https、mailto） |
| 新窗口，本服务器的 `/api/files/<id>` | 由 Rust 带登录 Cookie 下载到缓存目录，边收边写。S3 直连时会重定向到存储服务器，`reqwest` 跨主机时自动去掉 Cookie。允许列表里的扩展名用默认应用打开，其余只在文件管理器中定位 |
| 新窗口，本服务器的其他地址 | 忽略 |
| 网页触发的下载和导出 | 先存到缓存目录，完成后弹出保存对话框再移动，取消则删除。S3 直连的下载链接如果被引擎当成跳转，就按第一行交给系统浏览器下载。目标路径在开始下载时记下，三个平台都用记下的路径：macOS 的完成回调不带路径（`wry-0.58.2/src/wkwebview/download.rs:98`） |
| 权限请求 | 只允许写剪贴板 |
| 拖放 | 关闭 Tauri 的拖放处理，交给网页 |
| 右键 | 注入脚本在冒泡阶段取消浏览器自带菜单，三个平台同一做法，与完整版一致；网页自己的菜单不受影响 |

**Linux 上重新打开同一台服务器后的下载**：按源码会失效。Tauri 按数据目录复用网页上下文，wry 把下载处理挂在上下文上而且不移除（`wry-0.58.2/src/webkitgtk/web_context.rs:314`），所以 A → B → A 之后，最先收到下载的是旧视图的处理函数；Tauri 找不到旧视图就返回 `false`（`tauri-2.13.1/src/webview/mod.rs:903`），下载随即被取消。M2 先实测，确认后再定做法，首选是在 Linux 上不用 wry 的下载接口，每个上下文只登记一次自己的处理函数。

`on_navigation` 底层的两个接口（WebKitGTK 的 `decide-policy`、WebView2 的 `NavigationStarting`）对服务器重定向也会触发，对所有框架生效；网页里目前没有 iframe，不受影响。扩展名允许列表与 `native/desktop/src/main.ts` 的 `OPENABLE_EXTENSIONS` 保持一致。

## 7. 通知

```
网页得到任务 id ─ trackGeneration(id) → Rust 登记（只属于当前服务器）
每 10 秒一轮，间隔固定：读一次 Cookie，并行查询全部任务
  GET /api/chat/generations/<id>，需要通知时再取 /api/topics/<id>，两步合计时限 8 秒
  进行中，且有新的审批 id → 通知一次“等待审批”，同一轮的多个合并
  completed → 通知“已完成”   failed / interrupted → 通知“失败”   stopped → 不通知
  已结束，或返回 401、403、404、410 → 移除登记
  其他错误（429、5xx、超时、断网）→ 下一轮再查
```

- 服务端和网页改动取自原型的 `e85eebe`（查询单个任务）和 `50bd337`（登记任务）。任务结束后接口不再返回助手 id，话题标题和跳转路径从 `/api/topics/<id>` 取。
- 不区分模型来源。自带密钥的直连对话由网页执行，但服务端同样有任务和最终状态，网页中断时记为 `interrupted`；原型也会登记它们。如果再让网页调用 `notify`，就会重复通知（R18）。
- 移除登记的四个状态码与网页放弃重连时相同（`src/components/chat/chat-pool.ts:531`）。
- 间隔 10 秒加查询 8 秒，最迟 18 秒发出通知，留在 20 秒以内。
- 网页继续其他设备发起的任务时也会登记：打开一个正在生成的话题，`ChatView` 会主动调用 `resumeGeneration()`（`src/components/chat/ChatView.tsx:828`）。这属于 R17 的“正在跟踪”，不需要区分设备。
- **退出账号**：不能只等 401。退出前发出的查询可能在退出后才成功返回，马上重新登录同一账号时也不会出现 401。网页在 `signOutAndReset()` 确认退出后（`src/lib/sign-out.ts`），以及 `AccountProvider` 发现账号变化时，调用 `clearTrackedGenerations()`；迟到的结果过不了发送前的核对。
- 登记时不判断前后台，只在发通知时判断：窗口可见、未最小化、有焦点，并且处于 `Strip` 状态才算在前台。所以“发完立刻关窗”不会漏。
- 切换服务器时清空登记。两步查询都完成、准备发通知时，再核对一次登记仍在。网页恢复正在进行的对话时会重新登记。

点击通知：

- **Linux**：`notify-rust` 的默认动作回调，`desktop-entry` 设为应用标识，系统才能显示正确的名称和图标。
- **Windows**：系统通知带 `<应用标识>:<话题地址>`，由安装程序注册的协议启动应用，单实例插件转给正在运行的窗口。任何网页都能发出这种链接，所以只接受当前服务器的 `/assistant/` 路径。
- **macOS**：`notify-rust` 开启 `preview-macos-un`，使用系统现行的 `UNUserNotificationCenter`，首次通知前请求授权，点击回调与 Linux 相同。退出应用后点击旧通知只会启动应用，不会跳转话题。

## 8. 托盘、快捷键和退出

- **单实例**：`tauri-plugin-single-instance`，再次启动时显示已有窗口并处理链接参数。
- **macOS**：托盘用现有的模板图标；关闭窗口只隐藏，`RunEvent::Reopen` 时重新显示；菜单栏沿用完整版的内容，其中“编辑”菜单不能省，否则网页里的复制和粘贴快捷键不可用。
- **全局快捷键**：Windows、macOS 和 X11 用 `tauri-plugin-global-shortcut`。Wayland 用 `ashpd`：先登记应用标识，再以快捷键文本作为编号绑定，换键时系统会重新询问。用户在系统确认框点取消时，把快捷键设为空，否则每次启动都会再问。桌面环境没有这个接口时，录制返回失败，网页按现有方式提示；启动时只记日志。默认快捷键与完整版相同，同时运行时先注册的生效。
- **窗口位置**：Wayland 不允许应用指定位置，只恢复大小和最大化状态，其他平台另外恢复位置。
- 网页录制器输出 Electron 格式（`src/lib/desktop-hotkey.ts`），Rust 负责转换成两种库的格式。可用按键是有限集合，写成一张表并加单元测试。
- **退出**：拦截 `ExitRequested`，删除当前临时对话（最多等 3 秒）再退出。更新安装前同样处理。收进托盘时不删除。

## 9. MCP 授权

与完整版的契约相同：`prepare()` 在 `127.0.0.1` 的随机端口开始监听，返回 `{ kind: "desktop", port }`；`open()` 打开系统浏览器，收到 `/mcp/oauth/return` 后校验 `requestId` 并返回 `ticket`，10 分钟超时。检查条件沿用 `native/desktop/src/mcp-oauth.ts`：只接受 GET，`Host`、路径和参数必须完全一致。

用标准库的 `TcpListener` 监听，请求头用依赖里已有的 `httparse` 解析，不手写解析，也不引入 HTTP 服务框架。

每次 `prepare()` 只属于当时的页面。取消、切换服务器、网页刷新或跳转、网页进程退出和应用退出时关闭监听并返回空结果，之后到达的回调没有接收者，不会交给新页面。收进托盘时保持。

## 10. 外壳自己的网络请求

- 统一使用一个 `reqwest` 客户端，更新插件本来就依赖它。TLS 用 `native-tls`：Windows 走 SChannel，macOS 走系统安全框架，Linux 走系统的 OpenSSL，直接使用系统证书，也不用打包加密库。
- 代理：Windows 和 macOS 由 `reqwest` 读取系统设置；Linux 用 `Proxy::custom` 调用 GIO 的 `ProxyResolver`，与 WebKitGTK 使用同一来源。更新插件通过 `configure_client` 使用同样的配置。
- **登录 Cookie**：任务查询、删除临时对话和下载附件共用一个函数，用 `cookies()` 取出当前 profile 的全部 Cookie，放进 `reqwest` 自带的 `cookie::Jar`，由它按请求地址匹配域名、`Path`、`Secure` 和有效期，得出这一次请求的 `Cookie` 头，不自己写匹配规则；放入前统一 IPv6 方括号的写法。只把算出的请求头加到这一次请求上，不把 Jar 交给客户端：Jar 不区分端口，重定向到同一主机的其他端口时会带上登录凭据，而单独加的请求头在主机、端口或协议变化时会被 `reqwest` 去掉（`reqwest-0.13.5/src/redirect.rs:239`）。不用 `cookies_for_url`：它在 macOS 上与 `url.domain()` 比较，服务器是 IP 地址时永远取不到（`wry-0.58.2/src/wkwebview/mod.rs:1315`）。三个平台走同一条路径，在 Windows 和 Linux 上实测也能覆盖它，匹配部分另加单元测试。读取会等待主线程，只能在后台线程调用。
- **时限**：`reqwest` 默认没有总时限，要逐项设置：地址检查 5 秒，任务查询 8 秒，删除临时对话 3 秒。附件下载只限制连接和两次读取之间的时间，不限制总时长。

## 11. 设置、存储和日志

- 网页 `PikaNativeDesktop.openLocalDataFolder`、`DesktopStorageUsage.localDataBytes` 和 `updaterCacheBytes` 改为可选。没有时，`DesktopSettingsSection` 不显示对应的行，合计也不计入。
- 清理网页缓存只清磁盘缓存，不删除 profile 目录。Linux 上缓存和 Cookie 就在同一个目录里（`wry-0.58.2/src/webkitgtk/web_context.rs`），删错会丢失登录：
  - Linux：保留本次打开过的每台服务器的 `WebsiteDataManager`，调用它的 `clear(DISK_CACHE)`；没打开过的只删 `WebKitCache` 子目录。
  - Windows：当前服务器用 `Profile2::ClearBrowsingData(DISK_CACHE)`；其他的只删 profile 目录里的缓存子目录，被占用的文件跳过。
  - macOS：按 UUID 取得 `WKWebsiteDataStore`，调用 `removeDataOfTypes`，不需要打开视图。
- 日志 `desktop.log`，沿用完整版的大小限制和轮换方式，不记录 Cookie、令牌和对话内容。
- Linux 内存：启动时、创建网页进程之前设置 JavaScriptCore 的堆增长选项（环境变量 `JSC_heapGrowthMaxIncrease` 或 `JSC_forceRAMSize`）。先测量再决定是否启用（R29）。

## 12. 打包、更新和发布

| 平台 | 安装包 | 要点 |
|---|---|---|
| Windows | NSIS，按用户安装 | 可选目录，卸载时可选删除数据；缺少 WebView2 时下载安装；注册通知用的协议 |
| Linux | deb、rpm，xz 压缩 | 在 Ubuntu 22.04 上构建；声明 WebKitGTK（2.42 或更新，wry 链接的接口从这一版才有）、GTK 3、托盘和 OpenSSL 依赖 |
| macOS | Apple 芯片和 Intel 各一个 dmg | 分别在 `macos-latest` 和 `macos-15-intel` 上构建；临时签名（`signingIdentity: "-"`），与完整版一样需要用户执行一次 `xattr`；最低系统版本 14.0 |

- **`.desktop` 文件**：真正的文件命名为 `<应用标识>.desktop`，通过 `files` 加入安装包，否则 Wayland 快捷键会被系统拒绝。Tauri 自动生成的 `Pika Chat Remote.desktop` 用模板写成 `Hidden=true`，等同于不存在。
- **macOS 的 `Info.plist`**：`NSAllowsArbitraryLoadsInWebContent` 允许网页视图打开 http 服务器；`NSLocalNetworkUsageDescription` 说明为什么访问局域网。系统会在首次访问局域网时询问，允许之前的那次地址检查会失败，重试即可。
- **更新**：`tauri-plugin-updater` 读取最新 Release 里的 `latest-remote.json`，键为 `windows-x86_64`、`linux-x86_64-deb`、`linux-x86_64-rpm`、`darwin-aarch64` 和 `darwin-x86_64`；macOS 的更新包是 `.app.tar.gz`，打包目标要写 `app,dmg`，只写 `dmg` 不会生成它。更新包下载到内存并验签（`Update::download` 直接返回内容，只有几 MB），用户确认后安装，选择以后再说就丢弃，不建立更新缓存。预发布版本不会成为 GitHub 的 “latest”，因此不会推送给用户。
- **签名**：公钥写入 `tauri.conf.json`；CI 使用 `TAURI_SIGNING_PRIVATE_KEY` 和 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。密钥由用户自己生成和保管，不经过对话。本地打包默认不生成更新文件，不需要密钥。
- **CI**：新增可复用的工作流 `.github/workflows/desktop-remote.yml`，包含三个平台的 clippy、测试和打包。macOS 任务另外启动一次打包好的应用，确认 10 秒内不退出。`ci.yml` 和 `release.yml` 都调用它，功能分支推送时也触发，用来产出 Windows 测试包；合并前去掉分支触发。
- **发布**：每台构建机在上传前把产物改名为 `pika-chat-remote-<版本>-<系统>-<架构>.<扩展名>`，与完整版的命名方式一致，签名文件随之改名（验签不看文件名）。改名不能推迟到合并之后：Tauri 给两个 macOS 架构生成同名的 `Pika Chat Remote.app.tar.gz`，而发布时用 `merge-multiple` 把 `desktop-*` 产物合并到一个目录，会互相覆盖。
- **合并和清单**：从 `create-release` 里拆出 `release-assets` 任务，等待全部客户端构建，合并产物，由 `release-assets.mjs` 检查重名并读取签名生成 `latest-remote.json`，再作为一个产物上传，其中不含签名文件。它没有标签条件，手动触发也会运行，可以在不发布的情况下检查结果。现在做不到：`build-and-push` 只在标签上运行（`release.yml:135`），依赖它的 `create-release` 手动触发时也会跳过。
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
- **不支持 Windows 和 macOS 的 PAC 代理脚本**：需要另写一套系统接口。固定代理不受影响，有实际需求再补。

## 15. 回滚

- 新应用独立安装、独立更新，不会改动完整版。发布后有严重问题时，从 Release 中撤下它的安装包和 `latest-remote.json`，已安装的用户停在原版本。
- 在 `release.yml` 里去掉对新工作流的调用，就恢复原来的发布流程。
- 服务端和网页改动都是新增或可选，保留也不影响现有客户端。
