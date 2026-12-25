# Windows 升级路径：从 Electron 1.3.0 到 Tauri

2026-12-24。结论：**路径可行，安装这一段已在 Wine 中用两边真实的安装包测过，还没有在真实 Windows 上测。**

## 旧版如何更新

1.3.0 用 electron-updater 6.8.11 读取最新 Release 里的 `latest.yml`，下载其中的 exe，核对 sha512 后运行。

- **能装 Tauri 的安装包**：旧版没有代码签名，`app-update.yml` 里没有 `publisherName`，所以不检查发布者（`NsisUpdater.js` 的 `verifySignature`）。只要 `latest.yml` 里的文件名、大小和 sha512 正确即可。
- **没有 blockmap 也行**：差量下载失败后改为完整下载（`AppUpdater.js` 的 `differentialDownloadInstaller`）。
- **启动参数是 `--updated --force-run`**：`quitAndInstall()` 默认不静默（`native/desktop/src/updater.ts`）。Tauri 安装包不认识这两个参数，会当成首次安装，显示完整向导。
- 运行安装包之前，旧版已停止本地服务。
- 便携 zip 和 macOS 不会自动更新，只提示去下载页。

`latest.yml` 要继续随每个版本发布，晚升级的人也靠它。什么时候可以停见 `design.md` 第 7 节。

## 两种安装包的差别

| | Electron（1.3.0） | Tauri 默认 |
|---|---|---|
| 位置 | `%LOCALAPPDATA%\Programs\Pika Chat`，可自选，也可为所有用户安装 | `%LOCALAPPDATA%\Pika Chat` |
| 主程序 | `Pika Chat.exe` | 由 `mainBinaryName` 决定 |
| 卸载程序 | `Uninstall Pika Chat.exe` | `uninstall.exe` |
| 注册表 | `Software\11a56c5e-402d-5523-ad26-670d9ae5e02e`，及 `…\Uninstall\` 下的同名项 | `…\Uninstall\Pika Chat` |
| 数据 | `%APPDATA%\Pika Chat` | `%APPDATA%\<identifier>` |

不做处理的话，两个版本会同时留在电脑上。

## 处理方式

`src-tauri/windows/hooks.nsh` 是 Tauri 的 `installerHooks`，不需要改安装模板。具体做法见 `design.md` 第 6 节，要点：

1. 安装位置沿用旧版的位置，向导的目录页也显示它。
2. 有 `--updated` 时跳过所有页面，与以前的更新一样只显示进度，装好后启动新版。
3. 安装前静默运行旧卸载程序，带上 `--updated` 就不会删除数据。
4. 三个平台的主程序统一叫 `pika-chat`，所以快捷方式由新安装包重建，固定在任务栏的图标要重新固定。

为所有用户安装的旧版在 `Program Files`，新版按用户安装，不能沿用位置。

### Wine 实测

Debian trixie 的 Wine 10，真实的 1.3.0 安装包，以及 `tauri bundle` 生成的真实新安装包。主程序是模拟的，会用随包的官方 Windows Node 启动一个小服务。另有一轮换成完整的服务端文件夹：升级、运行中更新、运行中卸载都通过，服务能正常启动。

| 场景 | 结果 |
|---|---|
| 静默安装、由旧版更新、自选目录 `C:\My Apps\Pika Chat` | 旧程序、注册表和快捷方式已清，数据保留，沿用位置 |
| 为所有用户安装 | 同上，新版改在 `%LOCALAPPDATA%\Pika Chat` |
| 由旧版更新后 | 新版只启动一次 |
| 新版和服务运行时：Tauri 更新、静默安装、卸载 | 两者都结束，没有残留文件 |
| 旧版的程序运行时安装（用模拟程序代替 1.3.0） | 向导中先询问，取消则旧版不变；其他方式直接结束它 |
| 旧版的文件一直被占用 | 中止安装，1.3.0 完整保留 |
| 卸载 | 只有勾选删除数据才删 `%APPDATA%\Pika Chat`，更新时从不删除；程序目录里用户自己的文件保留 |
| 向导 | 欢迎、目录、安装、完成，顺序正确 |
| 装回 1.3.0，再装新版 | 数据保留。装回时新版不会被卸载，见下 |

Wine 有两处不同，测试时做了替换：

- 自带的 `powershell.exe` 是假的，会让旧安装程序误以为应用在运行，所以删除了它。旧卸载程序因此发现不了运行中的 1.3.0。
- “重启管理器”（`rstrtmgr.dll`）找不到占用文件的进程，所以换成了自己写的替代品。真实的那个没有测到。

**装回 1.3.0**：1.3.0 的安装包不认识新版，要先手动卸载新版。否则两个版本并存，以后再升级时，新版沿用 1.3.0 的位置。如果原来的新版在别的目录，它会留在磁盘上，而且没有卸载入口。

### Tauri 安装包自身的问题

更新时只覆盖文件，卸载时只删除当前版本列出的文件（安装模板 `installer.nsi`）。Next.js 每次构建的文件名都不同，所以上一版的服务端文件会一直留在磁盘上，要由钩子在安装前和卸载时删除整个服务端文件夹。

钩子运行时，模板还没有结束正在运行的应用。应用结束后，本地服务要过一会儿才退出并释放文件，所以钩子要先结束应用，再等文件可以删除。

## 数据

- **对话、附件**：在 `%APPDATA%\Pika Chat\local`。建议原地使用，不搬动：没有复制大文件的风险，装回 1.3.0 也还能找到。
- **密钥**：`secrets.bin` 用 `Local State` 里的密钥加密，后者由 DPAPI 保护。前期验证中，用户在自己的 Windows 上已成功解出 3 个密钥。
- **远程服务器的登录**：旧版没有启用 Cookie 加密（`Pika Chat.exe` 的 fuse 第 2 位为 0），Cookie 明文存在 `Partitions\server-<id>\Network\Cookies`。随包的 Node 24 自带 `node:sqlite`，可以读出后写入 WebView2。未实测，且没有外部用户，决定不做，需要重新登录。
- **服务器列表和设置**：`config.json`，字段与仅远程版基本相同。
- **会丢的**：localStorage 里未发送的草稿（本来 14 天过期）、搜索开关和侧边栏分组的展开状态。它们存在 LevelDB 里，不值得为此增加依赖。

## 没有验证的

用户决定不在真实 Windows 上测试升级（2026-12-24）。因此下面几项没有实测：

1. 从正在运行的 1.3.0 点“重启并安装”，一直到新版打开。
2. 应用和本地服务仍在运行时手动安装。
3. 为所有用户安装的旧版，卸载时的管理员权限。
4. 开始菜单和任务栏的固定项，以及装回 1.3.0。
