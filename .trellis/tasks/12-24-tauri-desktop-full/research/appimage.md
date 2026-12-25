# AppImage：在 Tauri 上能不能用

2026-12-24。结论：**两个应用都能提供，要处理五个问题。** 用现有的仅远程版代码在 Ubuntu 22.04 容器里打包，完整版用替身包（仅远程版的程序，加上真实的服务端和官方 Node 24.24）。在本机 Fedora 45 的隔离会话和 Arch 容器里运行，没有碰真实数据。

## 五个问题

1. **打包失败：图标缺失。** Tauri 2.13.1 打 AppImage 时使用 deb 的 `desktopTemplate`。我们的 `linux/generated.desktop` 是隐藏的占位文件，没有 `Icon`。把它设为 `null` 后成功。
2. **打包失败：`libc.musl-x86_64.so.1`。** `linuxdeploy` 会处理 `usr/lib` 里的每个程序文件，改写库路径并去掉调试信息，服务端也在其中。用 `appimage.files` 放到 `/usr/share/pika-chat-server` 后，文件与原来逐字节相同，本地服务约 1 秒启动，注册、数据库和图片处理正常。
3. **播放音频时网页进程崩溃。** 默认不带 GStreamer 插件，日志是 `GStreamer element autoaudiosink not found`。要打开 `bundleMediaFramework`。
4. **系统程序无法启动。** 启动脚本设置了 `LD_LIBRARY_PATH`、`PYTHONHOME`、`GTK_PATH`、`QT_PLUGIN_PATH` 等 23 个指向包内的变量，应用启动的程序会继承。用这些变量运行时，`gio`、Firefox、Python 和文件管理器全部报错退出，所以点链接没有反应。Tauri 重启应用时也原样传递，变量里会留下上一次的挂载路径。
5. **X11 下部分用户不能输入中文。** 包里没有 ibus 和 fcitx 的 GTK 模块。Wayland 不受影响，X11 上语言为中文时也能用，语言为英文时只能输入字母。打包的机器装上 `ibus-gtk3` 和 `fcitx5-frontend-gtk3` 后，四种组合都正常。

`tauri bundle` 失败后会留下 `bundle/appimage_deb`，下次打包会把里面的旧文件也带上。重试前要删除整个 `bundle` 目录。

## 解码器和体积

| 解码器 | 仅远程版 | 完整版 | wav、mp3、ogg、webm | m4a、mp4 |
|---|---|---|---|---|
| 不带 | 85 MB | 156 MB | 崩溃 | 崩溃 |
| 基础（base、good） | 94 MB | 165 MB | 能播 | 显示错误，不崩溃 |
| 再加 libav | 139 MB | 未测 | 能播 | 能播 |
| 再加 bad | 151 MB | 未测 | 能播 | 能播 |

- Electron 1.3.0 的 AppImage 是 160 MB。
- `libwebkit2gtk-4.1` 依赖 base 和 good，打包的机器一定有。libav 要另外安装。
- Ubuntu 22.04 的 libavcodec 以 GPL 2 或更新版本发布，包含 x264 和 x265。

## 运行环境

- **Arch**：没有安装 WebKitGTK 和 libfuse2，直接运行成功，画面和音视频正常。只需要 `fusermount3`，桌面系统一般都有。
- **Fedora 45**：Wayland 和 X11 都没有白屏，WebGL 可用，登录和主界面正常。
- **强制结束应用**：包内的服务进程仍能读取包里的文件，正常收尾后才卸载。
- **全局快捷键**：X11 可用。Wayland 返回 `An app id is required`，只写一条日志，不弹窗。

## 在 GitHub 的容器里

GitHub 用 Docker 的默认限制运行 `container: ubuntu:22.04`。本机用相同的系统调用规则和权限，以现有的仅远程版测过：

| | 结果 |
|---|---|
| 打包 AppImage | 不需要 FUSE，Tauri 调用 `linuxdeploy` 时自己会设 `APPIMAGE_EXTRACT_AND_RUN` |
| 启动 AppImage | 没有 `/dev/fuse` 时报错退出。设 `APPIMAGE_EXTRACT_AND_RUN=1` 后正常加载网页，强制结束后马上再启动也正常。这时启动得到的进程是外壳，应用是它的子进程 |
| WebKit 沙箱 | Tauri 没有启用，不需要 userns。deb 和 AppImage 都能加载网页 |
| 强制结束应用 | GitHub 的 1 号进程是 `tail`，不回收孤儿进程，退出的进程会变成僵尸。容器选项加 `--init` 后正常 |

- **要装的软件**：以 `desktop.yml` 里的清单为准，加上用 rustup 安装的 Rust。逐个去掉测过：没有 `file` 或 `patchelf` 时打包失败；没有 `librsvg2-dev` 时，包里少了 SVG 图标用的库；`desktop-file-utils`、`rpm` 和 `xdg-utils` 不需要。`pkg-config`、`xz-utils` 和 `xauth` 会作为依赖装上。
- **推荐的软件包**：加 `--no-install-recommends`，得到的 GStreamer 插件与上表“基础”那一版相同。不加会多出 `gstreamer1.0-gl` 和 `gstreamer1.0-x`，没有测过。

## 更新

- **应用内更新**：更新清单里的键是 `linux-x86_64-appimage`。插件直接替换正在运行的那个文件，文件名不变，没有写权限时报错。只看了源码。
- **从 1.3.0 更新**：旧更新器从 `latest-linux.yml` 找 AppImage，下载后删除旧文件，用新文件名放在同一目录并启动。没有差分数据时下载完整文件。只看了源码。
