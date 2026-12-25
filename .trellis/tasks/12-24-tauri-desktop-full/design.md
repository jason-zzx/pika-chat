# 技术设计：桌面端完整版（Tauri）

## 1. 一份代码，两个应用

在仅远程版的工程里增加本地模式，同一份代码打包出两个应用：

| | 仅远程版 | 完整版 |
|---|---|---|
| 配置 | `tauri.conf.json`，不变 | 再叠加 `tauri.local.conf.json` |
| 名称 | Pika Chat Remote | Pika Chat |
| 标识 | `io.github.jasonzzx.pikachat.remote` | `io.github.jasonzzx.pikachat` |
| 程序名和包名 | `pika-chat-remote` | `pika-chat` |
| 随包资源 | 无 | `pika-chat-server/`：服务端和 Node |
| 更新清单 | `latest-remote.json` | `latest-desktop.json` |

- **区分方式**：叠加的配置里写 `build.features: ["local"]`，名称、资源和代码开关由同一个文件决定，不会配错。`shell.rs` 用 `pub const LOCAL: bool = cfg!(feature = "local")` 读取，其余代码写普通的 `if LOCAL`，两种构建都会检查全部代码。
- **随它变化的内容**：`APP_NAME`、窗口标题、托盘编号、`i18n.rs` 里的应用名、托盘图标。外壳页标题和 `Info.plist` 的说明改成两个应用通用的文字。
- **网页脚本共用一份**：是否有本地模式由 Rust 告诉页面，见第 5 节。
- **标识不沿用 Electron 的**，原因见 `research/linux-macos-upgrade.md`。影响是 macOS 会重新询问通知权限，Wayland 会重新询问全局快捷键。

### 叠加配置

叠加时对象逐层合并，数组整个替换，`null` 删除一项。没写到的内容会沿用仅远程版的，所以 `tauri.local.conf.json` 还必须包含：

| 配置 | 内容 | 漏掉的后果 |
|---|---|---|
| `mainBinaryName` | `pika-chat` | 程序名与仅远程版相同 |
| `plugins.deep-link.desktop.schemes` | 完整版的标识 | Windows 上点通知没有反应，还会抢走仅远程版的注册 |
| `linux.deb.files`、`linux.rpm.files` | 完整版的 `.desktop`；仅远程版的那一项设为 `null` | 两个应用的包里有同一个文件，不能同时安装 |
| `linux.appimage.files` | 服务端，见第 6 节 | AppImage 里没有本地服务 |
| `bundle.icon`、安装界面图片、应用说明 | 完整版的 | 显示仅远程版的图标和说明 |

- 窗口标题由 `open_window` 用 `APP_NAME` 设置，不在叠加配置里重写 `app.windows` 数组。
- 叠加配置不分平台，所以链接协议也会写进 macOS 的 `Info.plist`。在 macOS 上打开这种链接只会启动应用，没有其他影响。
- `tauri.appimage.conf.json` 由两个应用共用，只放与应用无关的四项：`resources: null`、`deb.desktopTemplate: null`、`appimage.bundleMediaFramework: true` 和 `plugins.deep-link: null`，原因见第 6 节。

**未采用**：
- 运行时看资源是否存在（原型的做法）：缺文件时会悄悄变成仅远程版。
- 另建工程：要维护两份窗口代码。

## 2. 数据位置

直接使用 Electron 版的数据目录，不搬动文件：

| 平台 | 位置 |
|---|---|
| Windows | `%APPDATA%\Pika Chat` |
| Linux | `~/.config/Pika Chat` |
| macOS | `~/Library/Application Support/Pika Chat` |

```
Pika Chat/
  config.json
  local/pika-chat.db、files/、server.log、secrets.bin
```

调试构建改用 `Pika Chat Dev`，密钥条目也用这个名字，避免开发时碰到真实数据。网页引擎的数据、日志和下载缓存在以应用标识命名的目录，与仅远程版的做法相同。

`config.json` 的字段名与 Electron 版基本相同，`config.rs` 需要改四处：

- **容错**：现在任何一个字段无效都会让整份配置回到默认值，下次保存就会丢掉服务器列表。改为逐个字段检查，只丢弃无效的，与 Electron 版一致。
- **“此电脑”的编号**：内部是一个固定的 `Uuid`。新增 `ServerId`，把它对应到 `"local"`，只在与外壳页和 `config.json` 交换编号时使用：`lastServerId`、当前服务器、连接和切换命令、外壳页地址里的 `?connect=` 和 `?failed=`。服务器列表里的 `id` 和增删改命令仍是 `Uuid`，`"local"` 解析不了，不用另外检查。
- **新字段**：`localPort`（Electron 版已有）和 `localZoom`。
- **“此电脑”也能查到**：`Config::server` 遇到它时，用 `localPort` 和 `localZoom` 组成一项返回；仅远程版没有 `localPort`，自然查不到。打开视图、标题栏和菜单定位都通过这个函数，不用各自判断。缩放、托盘菜单和存储清理直接用服务器列表，要单独加上它。

Electron 的 `windowState` 不读取，窗口第一次用默认大小。

## 3. 本地服务（新文件 `local.rs`）

```
connect("local")
  → local::start()    已在运行就直接返回；否则打开日志 → 读密钥 → 选端口 → 启动 node server.js → 等 /api/health，最多 60 秒
  → open()            现有流程，服务器为 { id: LOCAL, name: "此电脑", url: http://127.0.0.1:<端口> }
  → local::sign_in()  没有有效会话时登录，把 Cookie 写入视图
  → navigate()        现有流程
```

- **启动**：环境变量白名单照搬 `native/desktop/src/local-server.ts`。Windows 上不显示控制台窗口。启动过程由一个异步锁保护，同时多次请求只启动一次。先用 `try_wait` 看进程还在不在：在就直接用，不碰日志；不在才重新启动。
- **启动失败**：健康检查失败或超时，先结束子进程再报错。Rust 不会自动结束它。迁移出错时 Next.js 不退出，而是对所有请求都返回 500，之后也不会恢复，所以收到 500 就算失败，不等到超时。
- **端口**：沿用上次的端口，变了网页存储就会丢。被占用时最多等 10 秒，因为应用刚退出就重新打开时，上一个服务可能还在收尾。仍被占用才换新的。
- **日志**：确定要启动后，第一步就清空并打开 `server.log`，这样读密钥失败时，错误页的“打开日志”也有文件可开。用追加方式写入，否则运行中清空日志后，文件开头会留下一段空字节。
- **服务端位置**：资源目录下的 `pika-chat-server`。`tauri dev` 时也在，因为 `tauri-build` 会把资源复制到 `target/debug`。AppImage 里是 `usr/share/pika-chat-server`，原因见第 6 节。
- **登录**：带上视图里的 Cookie 请求 `get-session`，判断会话是否有效。会话超过一天时，这个请求还会续期，所以返回的新 Cookie 也要写进视图。否则接着打开页面时，服务端只在数据库里续期，不发 Cookie，天天使用也会在七天后掉线重登。不用原型的 `cookies_for_url`，它在 macOS 上取不到 IP 地址的 Cookie。
- **关闭**：关闭子进程的 stdin，服务端收到后关闭 SQLite 并退出，5 秒后仍未退出就强制结束。应用崩溃时 stdin 也会关闭，走同一条路径。服务端的改动取自原型的 `bf7687c`（`LOCAL_STDIN_SHUTDOWN`），但在打开数据库和迁移之前就开始监听：启动失败的进程不会自己退出，监听晚了，应用结束后它会一直留着并占住端口（Linux 上已实测）。在 Windows 上，被占用的 `node.exe` 还会挡住更新。
- **接入点**：`window::shut_down` 在删除临时对话之后关闭本地服务，退出和安装更新都经过这里。正在启动时退出，或在 macOS 上从 Dock 退出，都不经过这里，进程结束后 stdin 关闭，服务端自行退出。更新失败时，现有代码会重启应用。
- **错误文字**：外壳页的错误页只读状态，不看 `connect` 返回的错误。所以不管哪一步失败，都由 `connection::lose` 存进状态，以第一个原因为准，开始连接时清空。已被新一次连接取代的不存。连接成功后又断开的，原因也存在这里。
- **不进仅远程版**：异步函数里的 `if LOCAL` 不足以让编译器去掉代码，因为被等待的部分仍是外层状态的一部分（实测多出 340 KB）。`local.rs` 里供外面等待的函数都返回装箱的 Future，这样仅远程版只多出 24 KB，其中没有本地服务的代码。
- **代理**：`http::client` 改为接收目标地址，本机地址不走代理。Linux 上网页也要处理：在 GNOME 以外的桌面上，WebKitGTK 会把发往 `127.0.0.1` 的请求也交给代理（Fedora 45 实测）。系统对本机地址返回代理时，给本地服务的视图改用自定义代理设置：代理不变，`127.0.0.1` 除外。实测本机请求改为直连，网页里的外部图片仍走代理。每次打开视图都重新设置，系统不再要求代理时改回默认，因为 Tauri 会把这份设置留到应用退出（已实测）。向系统询问代理要放在后台线程：自动配置脚本（PAC、WPAD）得先下载，它的服务器不应答时，窗口会一直卡住（已实测）。

### 登录失效

本地模式没有登录页，遇到 `/sign-in` 或 `/setup` 时：

- 已连接：显示外壳页 `?connect=local`（已经显示、还没开始连接的不重复），重新走上面的完整流程。旧视图不在这里关，交给 `connect`，它会等旧的关完再开新的。两者标签相同，同时存在会报错。
- 正在连接：按连接失败处理。
- 网页正被其他外壳页盖着，例如用户在看服务器列表：按断线处理，不切换页面。

登录一直无效时，第二次就会停在错误页，不会循环，也不用另外记录“正在重新登录”。只处理当前这次连接的视图，旧视图迟到的跳转忽略。

整页跳转和服务端重定向在 `on_navigation` 里拦下。网页内的路由跳转不经过那里，由注入脚本包装 `history.pushState` 和 `replaceState`，遇到这两个路径时改为整页跳转。只在本地服务的页面上启用。

## 4. 密钥（新文件 `secrets.rs`）

继续使用 `secrets.bin` 和 Electron 的格式，不做转换，已有文件不改写。格式见 `research/linux-macos-upgrade.md`。

| 平台 | 读取 | 首次创建 |
|---|---|---|
| Linux | `v10`、`v11` | 有密钥环写 `v11`，没有则写 `v10` |
| macOS | `v10` | `v10`，钥匙串条目名与 Electron 相同 |
| Windows | `v10`，需要 `Local State` | 直接用 DPAPI 加密，不再依赖 `Local State` |

规则：
1. 文件存在：必须读出来，否则报错。
2. 文件不存在，但数据库存在：报错。
3. 两者都不存在：生成新的，先写临时文件再改名，Linux 和 macOS 上权限为 0600。

Linux 上只看有没有密钥环，不像 Electron 那样还看是哪种桌面。两个差别：没有密钥环的 GNOME 也能用本地模式；在 Electron 不认识的桌面上，如果有密钥环，新建的 `v11` 旧版读不了，只影响退回旧版。

密钥环锁着时先请系统解锁再查找，否则有的密钥环（Fedora 45 的 `oo7`）什么也查不到，会误报没有条目，新建时还会多写一条。查找包括所有密钥环，找到的条目锁着时也请系统解锁：它可能在默认以外的密钥环里，而 KeePassXC 会把每个条目都报告为锁着，直到用户同意访问。

新依赖：`secret-service` 5.x（Linux）、`security-framework`（macOS）、`aes`、`cbc`、`pbkdf2`、`sha1`、`aes-gcm`、`base64`、`getrandom`。`secret-service` 6.x 和 `oo7` 都依赖 zbus 6，会与现有的 zbus 5 重复，所以不用。

## 5. 外壳页和网页接口

`native/shell-ui` 已支持本地模式，不用改。只有 Electron 版用到的 `?chrome=titlebar` 入口在第 7 步删除。

| 位置 | 改动 |
|---|---|
| `src/chrome/main.ts` | 完整版提供 `local.openLog` 和 `local.getError`。是否完整版由外壳视图的初始化脚本传入，因为接口在页面加载时就要建好 |
| `src/remote-bridge.ts`、`page.rs` | 传入两个标记。完整版：每台服务器的设置页都提供 `desktop.openLocalDataFolder`，与现在相同。本地服务：只在它的页面上拦截登录页跳转 |
| `shell.rs` | 菜单数据带上 `localName`，标题栏显示“此电脑” |
| `menus.rs` | 托盘的“切换服务器”第一项为“此电脑”，没有远程服务器时也可用 |
| `storage.rs` | 用量增加 `localDataBytes`，不含 `server.log`。仅远程版不返回这个字段，设置页据此隐藏这一行。“网页缓存”加上本地服务的视图，“日志和临时文件”加上 `server.log`，统计和清理都是 |
| `build.rs`、`capabilities/shell.json`、`page.rs` | 登记新命令 `local_error`、`open_local_log`、`page_open_local_data_folder` |

## 6. 安装包

新的 `native/desktop-remote/scripts/build-server.mjs` 从 Electron 版复制后修改，输出到 `src-tauri/pika-chat-server/`。它把构建用的 Node 和许可证一起放进去，并用这个 Node 检查 SQLite。许可证在 Windows 上与 `node.exe` 同目录，其他系统在上一级。Electron 仍在用的那份不改。

- **Linux**：deb 声明 `provides`、`conflicts`、`replaces`，rpm 声明 `obsoletes`，都指向 `pika-chat-desktop`。rpm 另加一个脚本 `linux/rpm-postremove.sh`，删除 `/usr/lib/Pika Chat` 里的空文件夹，因为包里只登记了文件。更新时它在新文件装好之后才运行，所以只能删空的。
- **macOS**：同名应用直接覆盖，与仅远程版一样使用临时签名。
- **Windows**：完整版的 `installerHooks` 是 `src-tauri/windows/hooks.nsh`，由前期验证的脚本改成：
  - 安装位置用 NSIS 自带的 `InstallDirRegKey` 沿用旧版的位置，不会再留下空目录。为所有用户安装的旧版除外，新版装到自己的默认位置。
  - 去掉 `--keep-shortcuts`，由新安装包重建快捷方式，因为程序名变了。
  - `PREINSTALL` 和 `PREUNINSTALL`：先结束应用，最多等本地服务退出 10 秒，再删除整个 `pika-chat-server`，以及旧更新器的下载目录 `%LOCALAPPDATA%\pika-chat-desktop-updater`。模板在这两个钩子之后才结束应用，所以钩子要自己先做一次。这个名字足够独特，自选安装目录时不会误删别人的文件夹。
  - `PREINSTALL` 接着卸载旧版。旧版还在运行时先询问，静默安装则直接结束它。旧卸载程序的退出码不可靠，所以看它自己的文件是否还在：按用户安装的最多试 5 次；为所有用户安装的每次都要管理员确认，只试一次。仍未卸载就中止安装，旧版保持原样。
  - `POSTINSTALL`：命令行带 `--updated`，即由 1.3.0 更新时（实际参数是 `--updated --force-run`），启动新版，因为旧更新器靠安装包做这件事。Tauri 自己的更新由模板启动，不能重复。
  - `POSTUNINSTALL`：勾选了删除数据，并且不是在更新，才删除 `%APPDATA%\Pika Chat`。

### AppImage

两个应用都提供。`pnpm dist` 和 `pnpm dist:remote` 都由 `scripts/dist.mjs` 打包：Linux 上其他安装包打好后，用同一个程序再运行一次 `tauri bundle --bundles appimage`，最后叠加 `tauri.appimage.conf.json`，不用重新编译。测试结果见 `research/appimage.md`。

| 问题 | 处理 |
|---|---|
| Tauri 使用 deb 的 `.desktop` 模板，我们的是隐藏的占位文件，打包失败 | 叠加配置把 `desktopTemplate` 设为 `null`，用 Tauri 默认的模板 |
| 默认的模板会登记链接协议，而 AppImage 不会安装 `.desktop`，登记了也没有用 | 叠加配置去掉 `plugins.deep-link` |
| 打包工具改写 `usr/lib` 里的程序文件，遇到 musl 版的库就失败 | `tauri.appimage.conf.json` 去掉 `resources`，由 `tauri.local.conf.json` 里的 `appimage.files` 把服务端放到 `usr/share` |
| 没有解码器时，一播放音频网页进程就崩溃 | 打开 `bundleMediaFramework`。打包用的容器不装 libav（D6） |
| X11 下语言不是中文时，不能用 ibus 和 fcitx5 | 打包用的容器安装 `ibus-gtk3` 和 `fcitx5-frontend-gtk3`，会自动带上 |
| 应用启动的系统程序会加载包里的库，浏览器因此打不开 | 清理环境变量，见下 |

**清理环境变量**：Linux 上由 `files.rs` 里的一个函数启动 `xdg-open`，代替 `open_url` 和 `open_path`，共四处：链接、附件、OAuth 登录和打开本地数据文件夹。它在后台等子进程结束，不留僵尸进程。其他系统上这个函数调用 `open_url`，它对路径同样有效。是否在 AppImage 里运行，看 Tauri 打包时写进程序的类型（`bundle_type`），不看 `APPIMAGE` 等变量，因为它们可能是从别的 AppImage 继承来的。在 AppImage 里运行时：

- 从冒号分隔的变量中去掉含 `/.mount_` 或 `/appimage_extracted_` 的部分，没有剩余就删除这个变量。这些变量里的空部分也去掉：用户没有设置时，AppRun 会在末尾留下一个冒号，而空的 `GST_PLUGIN_SYSTEM_PATH` 会让 GStreamer 找不到系统插件。不能只比较 `APPDIR`，因为重启后变量里还有上一次的挂载路径。
- 删除 `GTK_THEME`、`APPIMAGE`、`ARGV0` 和 `OWD`。留着 `APPIMAGE` 的话，被打开的 Electron 程序可能把我们的文件当成自己，更新时删掉它（electron-updater 的 `AppImageUpdater.js:81`）。
- 工作目录设为用户主目录。挂载仍会保留到被打开的程序结束，因为 AppImage 的启动程序让所有子进程继承它打开的挂载目录。

在文件管理器里显示文件走 D-Bus，不受影响。本地服务只接收白名单里的变量，也不受影响。

### 不提供便携 zip

Tauri 没有这种格式，要自己打包，还要另写更新提示，否则更新时会再装一份。通知点击依赖安装程序注册的链接协议，便携版点了打不开对话。数据本来就存在 `%APPDATA%`，安装程序也不需要管理员权限，便携的好处很少。

## 7. 更新和发布

- **应用内更新**：沿用仅远程版的实现和签名密钥，只换更新清单。macOS 从此也能在应用内更新。两份清单都增加 `linux-x86_64-appimage`，AppImage 更新时替换原文件，文件名不变。
- **1.3.0 的更新**：每个版本继续提供 `latest.yml`（Windows）和 `latest-linux.yml`（AppImage、deb、rpm）。各种安装方式的表现见三份调研。
- **文件名**：与 Electron 版相同，即 `pika-chat-<版本>-…`。
- **`release-assets.mjs`**：改名和合并两步都支持两个应用，现有的缺文件检查和签名核对对两者都适用。
- **工作流**：`desktop-remote.yml` 改名为 `desktop.yml`，每个系统分别构建两个应用，共 8 个并行任务。完整版的任务多一步 `pnpm build` 和 `build-server.mjs`，Linux 的任务多打一次 AppImage。
- **PR 不变慢**：被调用时有一个输入 `remote-only`，PR 和推送到 `main` 时只打包仅远程版，与现在相同；发布和手动运行才跑全部 8 个。两种构建的代码检查和测试每次都跑，都放在仅远程版的任务里。
- **Linux 改在 `ubuntu:22.04` 容器里构建**：GitHub 的 `ubuntu-22.04` 机器 2027-04-17 下线，3 月 23 日起会定期停用几小时（actions/runner-images#14254）。最低系统因此不变，容器里也只有我们列出的软件。容器以 root 运行，没有 `sudo`、curl、编译工具和 Rust，要自己安装，清单见 `desktop.yml`。也没有 `npm`，而 `pnpm/action-setup` 用它安装 pnpm，所以先单独装一次 Node。容器选项要加 `--init`：GitHub 的容器不回收孤儿进程，应用被强制结束后，Node 退出了也一直留在进程列表里，检查会误判。
- **`release.yml`**：直接把 Electron 任务换成新任务。两者产出的文件同名，并存时合并会报错。
- **GitHub 的 Mac 偶尔失败**：`hdiutil` 有时卸载不了正在制作的磁盘映像，所以 macOS 上打包失败会自动重试，最多三次。没有空闲的 Mac 时，任务排队 15 分钟后会被取消，用 `gh run rerun --failed` 只重跑这些任务。
- **以后可以删除的兼容代码**：v1.5 之后，1.3.0 的更新清单和 Windows 钩子里卸载 Electron 的部分可以删。读取 `Local State` 的代码不能删：密钥文件没有转换过，从 1.3.0 升级的 Windows 用户一直需要它。

## 8. 删除 Electron

新版通过全部检查后再做：

- 删除 `native/desktop`，然后把 `native/desktop-remote` 改名为 `native/desktop`。先移走仍在用的 `trayTemplate@2x.png`（`menus.rs` 直接引用它），再更新工作流、`pnpm-workspace.yaml` 和文档里的路径。
- 删除 `ci.yml` 的 `desktop-smoke`。
- 删除网页里只供它使用的代码：`updaterCache` 存储类别及其文案、`instrumentation.ts` 里的 `parentPort`。

用 1.3.0 连接新版服务器仍然正常，只是设置里少了“更新安装包缓存”一行。

## 9. 检查方式

- **Rust 测试**：密钥的读写和三条规则、旧配置的读取和容错、`ServerId` 的转换、本机地址不走代理、环境变量的清理。Windows 和 macOS 用系统真实的 DPAPI 和钥匙串。GitHub 的 macOS 机器上不用另建钥匙串，但只有完整版那次测试能用它：第二个程序读取第一个程序建的条目时，系统会弹窗询问，没人点就一直等。
- **`smoke-local.mjs`**：三个平台共用，检查 AC1 和 AC2。预先写好 `config.json`，让应用一启动就连接本地服务，再通过 `desktop.log`、端口、数据库和进程列表判断，不看界面。为此 `connection.rs` 在连接成功时多写一行日志，没登录的网页到不了这一步。日志是追加写入的，每次启动前先删掉。启动得到的可能只是外壳，Next.js 又会改掉自己的进程名，所以应用和 Node 都按程序文件的路径找。它会覆盖真实设置，没有 `CI` 变量时拒绝运行。
  1. 启动，等到已连接。
  2. 正常退出，没有残留的 Node。再启动，端口和 `sessions` 表的行数都不变。Windows 把关闭按钮设为退出后关闭窗口，走 `window::quit`；macOS 用 `NSRunningApplication.terminate()`，与从 Dock 退出相同；AppleScript 的 `quit` 要系统授权，GitHub 的机器上没有给我们的应用。Linux 跳过这一步，在本机检查。
  3. 强制结束，Node 自行退出，数据库完整性检查通过。再启动，端口不变，已连接。这时不检查行数，因为引擎可能还没把 Cookie 写进磁盘。

  Linux 用虚拟显示器运行，deb 和 AppImage 各一次。容器里没有 FUSE，启动 AppImage 要设 `APPIMAGE_EXTRACT_AND_RUN=1`，真实挂载在本机检查。
- **仅远程版的 AppImage**：同样在虚拟显示器里运行，用现有的 `smoke-server.mjs` 检查能否连上服务器。
- **`smoke-windows.ps1`**：继续只检查仅远程版，窗口代码是同一份。
- **本机**：隔离的 GNOME 会话，独立的 HOME 和密钥环，完成 AC3、AC4 和 AC11。AC11 用一个会自己上报结果的测试页面，不靠看截图。
- **容器和 Wine**：用正式安装包替换真实的 1.3.0，沿用这次调研的脚本和镜像。

## 10. 回退

- **发布前**：删除 Electron 是最后一步，之前的步骤都不改 Electron 工程。要停下时，撤销 `release.yml` 的改动，就能继续发布 Electron 版。
- **发布后**：发布更高版本的修复包，由应用内更新送达。数据留在原位置，密钥文件没有改写过，手动装回 1.3.0 也能读取，前提是旧版能接受升级后的数据库。Windows 上由新版首次创建的密钥除外，1.3.0 读不了。
