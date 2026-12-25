# 执行计划

按顺序做，每一步单独提交。标 ★ 的是停下来检查的关卡。路径在第 7 步之前仍是 `native/desktop-remote`。

## 1. 服务端和打包脚本

- [x] 从 `spike/tauri-expo` 取 `bf7687c`：stdin 关闭时正常退出
- [x] 新建 `native/desktop-remote/scripts/build-server.mjs`，从 Electron 版复制后修改：带上 Node 和许可证，用这个 Node 检查 SQLite，输出目录加入 `.gitignore`

## 2. 两个应用

- [x] 特性 `local`、`LOCAL` 常量、应用名、窗口标题、文案
- [x] `tauri.local.conf.json`，逐项对照 `design.md` 第 1 节的表，以及 Linux 的 `.desktop` 文件
- [x] 完整版的图标和安装界面图片：从 `native/desktop/assets` 复制，原件留给 Electron
- [x] `package.json`：`start`、`dist` 构建完整版，`start:remote`、`dist:remote` 构建仅远程版
- [x] 完整版的数据目录，调试构建用 `Pika Chat Dev`

★ 两个应用都能启动，也能同时安装（deb 和 rpm 都试）。仅远程版的包内文件列表、标识和数据位置与改动前相同。

## 3. 本地模式

- [x] 配置逐字段容错，用 rc.3 和 1.3.0 的配置写测试
- [x] `ServerId`、`localPort`、`localZoom`，`Config::server` 能返回“此电脑”
- [x] `secrets.rs` 及测试
- [x] `local.rs`：日志、等待端口、启动、健康检查、关闭
- [x] 接入 `connect` 和 `shut_down`：保存错误文字，连接成功时写日志，处理登录失效
- [x] 本机地址不走代理，包括 WebKitGTK 的视图

★ 本机隔离环境：用真实的 rc.3 和 1.3.0 生成数据，换成新版后检查（AC4）。

## 4. 界面

- [x] 外壳页的 `local` 接口、服务器菜单、标题栏、托盘、缩放
- [x] 设置里的本地数据大小和打开文件夹，清理时包括本地服务的视图和 `server.log`

★ 本机完成 AC3。

## 5. AppImage（两个应用）

- [x] `tauri.appimage.conf.json`，`pnpm dist` 在 Linux 上多打一次包
- [x] 打开链接、附件、OAuth 登录和本地数据文件夹时清理环境变量，附测试
- [x] 完整版从 `usr/share` 启动本地服务

★ 本机完成 AC11，在 Ubuntu 22.04 容器里打包。

## 6. 其他安装包和发布

- [x] deb 和 rpm 的替换声明，rpm 的清理脚本
- [x] Windows 安装钩子：`src-tauri/windows/hooks.nsh`，由前期验证的脚本修改而来
- [x] `release-assets.mjs`：两个应用、AppImage、1.3.0 的更新清单
- [x] `desktop.yml`：两个应用、给 PR 用的输入、Linux 的 `ubuntu:22.04` 容器和两个输入法包
- [x] `release.yml`：用新任务替换 Electron 任务
- [x] `smoke-local.mjs`，仅远程版 AppImage 的启动检查

★ 本机：容器里替换 1.3.0，1.3.0 的 AppImage 用自带的更新器换成新版，应用内更新，签名不对的包被拒绝。
★ **推送前先征得同意**。推送后跑三个平台的自动检查和发布流程试跑，再用产出的 Windows 安装包在 Wine 里测四个场景，并确认两个应用各自注册了通知链接。

## 7. 删除 Electron

- [x] 移走 `trayTemplate@2x.png`，删除 `native/desktop`，目录改名，更新工作流、`pnpm-workspace.yaml` 和文档里的路径
  - 一起改的还有：`.gitignore` 的三行、`pnpm-workspace.yaml` 的 `electron-winstaller`、重新生成的 `native/pnpm-lock.yaml`、包名 `pika-chat-desktop-remote`。
  - `files.rs`、`i18n.rs`、`local.rs`、`oauth.rs` 的注释引用了 Electron 版的文件，删除后改成直接说明原因。
  - 旧目录里还有 git 忽略的文件，不移走就不能改名。`dist`、`node_modules`、`server` 是构建产物。`release/` 是 11 月 18 日在本机打的 0.4.2 包，用户同意后删除。Rust 的 `target` 也删掉重建：Tauri 把绝对路径写进了缓存，搬到新目录会报错。
- [x] 删除 `ci.yml` 的 `desktop-smoke`。`native` 任务里的 `pnpm -C native/desktop build` 改名后仍然有效，不用改
- [x] 删除网页里的 `updaterCache`（包括两种语言的文案和测试）和 `parentPort`。网页注释里指客户端的 “Electron” 一并改掉，快捷键格式的名称除外。`parentPort` 去掉后，`src/instrumentation.ts` 的 `shutdown` 只剩一处使用，直接写进 stdin 的监听

## 8. 收尾

- [x] `native-shell.md`、`local-mode.md`、中英文 README、中英文更新日志（草稿，决定发布时再提交）。更新日志写明先退出旧版再安装，D4、D5、D6 的变化，以及 macOS 不再有系统分享菜单。还要写明 1.0.0 的候选版收不到正式版的更新，需要手动安装。`local-mode.md` 的启动顺序里，stdin 监听排在迁移之前。README 的对比表、快捷键和代理两条说明现在两个应用都适用，开发命令和技术栈里的 Electron 也要改
- [x] 全量检查
- [x] 停掉模拟模型服务，删除测试用的容器镜像 `pika-jammy-build`、`pika-wine-*`、`pika-arch-test`、`archlinux`、`fedora:45`、`ubuntu:22.04`

发布前由用户完成：离线备份更新签名的私钥和密码；本机换成新版前备份 `~/.config/Pika Chat`。

## 检查命令

互不依赖的几组并行运行。

```bash
pnpm lint; pnpm typecheck; pnpm test
pnpm -C native -r typecheck; pnpm -C native -r test
cd native/desktop-remote/src-tauri && cargo fmt --check
cargo clippy --all-targets -- -D warnings && cargo test
cargo clippy --all-targets --features local -- -D warnings && cargo test --features local
```

## 容易出错的地方

- 不读写 `~/.config/Pika Chat` 和用户的密钥环，那里是真实数据。发布构建也会用到它们，所以只在隔离环境里运行。Linux 的单元测试不连接密钥环。
- `Shell` 的锁不能跨 `await`，也不能在持锁时读 Cookie。
- 打开同一台服务器的视图之前，先等 `views::profile_released`，本地服务也一样。
- 随包的 Node 必须是官方版，发行版打包的可能依赖系统库。本机用 nvm 装的就是官方版。
- `release-assets.mjs` 改名时，`Pika Chat` 也是 `Pika Chat Remote` 的开头，匹配完整版要排除后者。
- AppImage 打包失败后，先删除整个 `bundle` 目录再重试，否则会带上上次的残留文件。
