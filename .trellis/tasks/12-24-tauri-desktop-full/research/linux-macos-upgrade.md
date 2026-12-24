# Linux 和 macOS：从 Electron 版到 Tauri 版

2026-12-24。结论：**deb 和 rpm 能直接替换旧包，密钥可以沿用原来的格式。** Linux 已用真实的 1.3.0 安装包测过，macOS 只查了源码。

## 替换旧包（已测）

旧包名是 `pika-chat-desktop`，新包名由 Tauri 按产品名生成，是 `pika-chat`。Tauri 的打包配置可以直接声明替换关系，不需要脚本：

- deb：`provides`、`conflicts`、`replaces` 都写 `pika-chat-desktop`
- rpm：`obsoletes` 写 `pika-chat-desktop`

用 Tauri 的打包工具做了一个替身包（仅远程版的程序，改了名字），在干净的容器里替换真实的 1.3.0：

| 系统 | 方式 | 旧包 | 结果 |
|---|---|---|---|
| Fedora 45 | `dnf install --nogpgcheck -y`，即 1.3.0 更新器的命令 | 已卸载 | 成功 |
| Ubuntu 22.04 | `dpkg -i` 后 `apt-get install -f`，即 1.3.0 更新器的命令 | 已卸载 | 成功。`dpkg` 先因缺少 WebKitGTK 报错，第二条命令补上 |
| Ubuntu 22.04 | `apt-get install ./新包.deb` | 已卸载 | 成功 |

- **1.3.0 更新后不会自动打开新版**：它要重启的程序在 `/opt/Pika Chat`，已经被卸载。用户要自己打开一次。
- **AppImage**：由旧更新器直接替换文件并启动新版，见 `appimage.md`。
- **rpm 会留下空文件夹**：旧包在 `/opt/Pika Chat` 留下 616 个空文件夹，没有文件。Tauri 的 rpm 也不登记文件夹，卸载后 `/usr/lib/Pika Chat` 还在，要用 `postRemoveScript` 删除。deb 没有这个问题。
- **旧版正在运行时安装**：旧进程不会被结束。这时打开新版，两个本地服务会同时使用一个数据库。SQLite 能处理，但应当先退出旧版，写进更新日志。

## 应用标识不能带连字符

xdg-desktop-portal 1.22.2 的 `xdp_is_valid_app_id`（`src/xdp-utils.c:399`）和 ashpd 0.13.13 的 `is_valid_app_id` 都只允许最后一段含 `-`。Electron 版的 `io.github.jason-zzx.pika-chat` 会被拒绝，Wayland 上的全局快捷键因此失效。

改用 `io.github.jasonzzx.pikachat`，与 Android 版相同，也与仅远程版的 `io.github.jasonzzx.pikachat.remote` 一致。

## 旧密钥

`local/secrets.bin` 是 Chromium 的 OSCrypt 格式：3 字节版本号加密文。rc.3 和 1.3.0 相同。

| 平台 | 版本号 | 加密 | 主密钥 |
|---|---|---|---|
| Linux，没有密钥环 | `v10` | AES-128-CBC | 固定口令 `peanuts` |
| Linux，有密钥环 | `v11` | AES-128-CBC | 密钥环条目，属性 `application=Pika Chat` |
| macOS | `v10` | AES-128-CBC | 钥匙串条目，服务 `Pika Chat Safe Storage`，账户 `Pika Chat` |
| Windows | `v10` | AES-256-GCM | `Local State` 里的 `os_crypt.encrypted_key`，由 DPAPI 保护 |

- AES-128-CBC 的密钥是 `PBKDF2-SHA1(口令, "saltysalt", 次数, 16)`，Linux 1 次，macOS 1003 次，初始向量是 16 个空格。
- Linux 两种格式和 Windows 在原型阶段已经不靠 Electron 解出来过。
- macOS 的条目名取自 Electron 45.8.2 的 `electron_browser_main_parts.cc`，没有实测。
- macOS 应用没有开发者证书，每次更新后系统可能要求输入一次登录密码，才允许读取钥匙串。Electron 版也是这样。

## macOS 的替换

新旧应用同名，拖进“应用程序”时系统会提示替换。README 已有的 `xattr -dr com.apple.quarantine` 会处理包内所有文件，随包的 Node 也包括在内。1.3.0 在 macOS 上只提示新版本并打开下载页，不需要更新文件。
