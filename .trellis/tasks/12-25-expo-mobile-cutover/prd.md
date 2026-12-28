# P5 · Expo 移动端切替 Capacitor、分包发布与文档收尾

> 所属总任务：[12-25-expo-mobile](../12-25-expo-mobile/prd.md)
> 前置依赖：P4（[12-25-expo-mobile-settings-assistants](../archive/2026-12/12-25-expo-mobile-settings-assistants/prd.md)），已完成
> 技术设计：[design.md](design.md) · 实施计划：[implement.md](implement.md)

## Goal

用验收通过的 Expo 工程正式取代 Capacitor 版 Android 应用：已安装旧版的用户直接覆盖安装即可继续使用，服务器列表、外观和登录状态都保留；发布流程改为产出两个分架构签名 APK；仓库中不再有 Capacitor 代码和过时文档。

## 已核实的现状

- 已发布的 v1.3.0 APK：包名 `io.github.jasonzzx.pikachat`，`versionCode` 10300，约 3.7 MB，只有 4 项权限。它已按服务器 origin 使用 WebView Profile（与 Expo 版同名），所以登录状态也能随覆盖安装保留。
- Expo 工程目前的包名是 `.dev`，`versionCode` 固定为 1，Release 包用调试密钥签名，含 4 种架构共约 42 MB。R8 由 Expo 模板默认开启，资源压缩未开启。P3 用 Release 包实测过，P4 只测了 Debug 包，它的功能还没有经过 R8。
- `mobileApi` 不在任何已发布版本中（`v1.3.0` 的健康检查没有该字段）。
- 第三方 Cookie：`src/` 中没有 iframe，也没有社交登录，没有功能依赖它。

## Requirements

### R1 · 正式身份与覆盖安装（零迁移代码）

- 应用名改为 `Pika Chat`，包名改为 `io.github.jasonzzx.pikachat`；`versionName` 取自根 `package.json`，`versionCode` 沿用 `major*10000 + minor*100 + patch`。不再保留 `.dev` 变体。
- 沿用现有 PKCS12 签名（alias `pika-chat`，密钥密码与库密码相同）和现有两个仓库密钥 `ANDROID_KEYSTORE_BASE64`、`ANDROID_KEYSTORE_PASSWORD`。
- 直接沿用 `SharedPreferences("pika")` 与各 origin 的 Profile，不写迁移代码。
- 服务端 `mobileApi` 与客户端最低要求都保持 1。若本任务完成前先发布了含 `mobileApi` 的服务端版本，则两端一同加 1。

### R2 · 补齐切替前的差异

- **登录页外观**：首次连接某服务器且其 Profile 中没有 `pika_theme` Cookie 时，按应用当前外观写入，与旧版一致。
- **启动画面**：现在是 Expo 模板的网格占位图，改为应用图标加浅色、深色两种背景。
- **权限**：去掉 Expo 模板带入、应用用不到的 4 项权限（悬浮窗、震动、读写外部存储），Release 包的权限与 v1.3.0 一致。
- **不移植**：第三方 Cookie 设置。
- **保留新行为**：下载保存到 `Pictures/Pika Chat`（图片）与 `Download/Pika Chat`（其余），旧版下载附件时直接放在 `Download/`。

### R3 · 替换目录并清理

- 删除 Capacitor 工程，`native/mobile-expo/` 移到 `native/mobile/`；`android/` 仍由 `expo prebuild` 生成，不提交。
- `mobile` 移出 `native/pnpm-workspace.yaml`，保持自己的 `pnpm-workspace.yaml` 与锁文件。
- 删除 `native/shell-ui/` 中只服务于 Capacitor Android 的代码、文案和样式；桌面端行为不变。
- 新服务端继续兼容已安装的旧 Capacitor 客户端：不改动 `src/` 中对 `window.pikaNative` 可选方法的处理。

### R4 · Release 双架构分包

- 同时产出 `Pika-Chat-<version>-arm64-v8a.apk` 与 `Pika-Chat-<version>-armeabi-v7a.apk`，不发通用包和 x86 包。
- 开启 R8、资源压缩与原生库压缩。
- 签名不对的 APK 不能进入发布：发布流程核对证书指纹与 v1.3.0 相同。

### R5 · CI 与 Release 工作流

- `ci.yml` 的 `android` 任务：安装依赖、类型检查、单测、prebuild、Kotlin 单测与 Debug 构建。
- `release.yml` 的 `build-android` 任务：prebuild 后构建两个签名 APK，核对签名并上传。`release-assets` 与 `create-release` 会照单收下所有 APK，无需改动。

### R6 · 规格与文档

- [native-expo.md](../../spec/guides/native-expo.md) 成为 Android 端唯一的规格：改为正式路径与包名，并补充构建、签名、分包与发布契约。
- [native-shell.md](../../spec/guides/native-shell.md) 删除 Capacitor 章节，只留指向 `native-expo.md` 的说明；其余章节中引用旧 Kotlin 文件的内容改为现状。
- 更新 `native/mobile/README.md`、根目录 `README.md` 与 `README.zh-CN.md`（两个 APK 如何选择、所需的服务端版本、技术栈）。

## Out of Scope

- 发版、打 tag、修改版本号和 `CHANGELOG*.md`（等用户决定发版）
- 应用内下载并安装更新（继续打开 GitHub Releases 页面）
- 聊天页、原生页面的新功能与视觉调整

## Acceptance Criteria

- [x] **AC1 · 覆盖安装**：在模拟器上装 GitHub 发布的 v1.3.0 APK，添加两个服务器、改外观并登录，再覆盖安装正式密钥签名的新 APK：安装成功，服务器列表、外观与登录状态保留，自动连上原服务器，强制停止后重开不丢数据。
- [x] **AC2 · 差异补齐**：应用设为深色而系统为浅色时，首次连接的服务器登录页为深色；冷启动不出现网格占位图；Release 包的权限列表与 v1.3.0 相同。
- [x] **AC3 · 分包**：两个 Release APK 各只含一种架构，`versionCode` 正确，证书指纹与 v1.3.0 相同，arm64 包不超过 20 MB。Release 包（R8 加资源压缩）走通主流程：连接、聊天、原生弹层、图标、通知图标、图片预览、设置中心、知识库上传与 ZIP 导入。
- [x] **AC4 · 清理**：仓库中除历史任务、更新日志、解释旧数据格式的注释和规格说明外没有 Capacitor 引用；Web 的 `pnpm lint`、`pnpm typecheck`、`pnpm check:themes`、`pnpm test`，以及 `pnpm -C native -r typecheck`、`pnpm -C native -r test`、`pnpm -C native/desktop build` 和桌面端 `cargo test` 全部通过。
- [x] **AC5 · 补测 P4 未测项**：在启用 S3 直传的服务端上传知识库文档；在嵌入设置页改动配置后点通知离开，聊天页与原生数据即时刷新；聊天页的 MCP 重新授权链接由嵌入容器打开，不带走聊天页。
- [x] **AC6 · 工作流**：`ci.yml` 与 `release.yml` 的 Android 步骤已在本机按原命令跑通，其中 `ci.yml` 的步骤在不含根目录依赖的干净副本中运行。推送后 GitHub Actions 的结果另行确认。
- [x] **AC7 · 文档**：`native-expo.md`、`native-shell.md`、三份 README 与最终实现一致。

**转到总任务，不阻塞本任务归档**：新版服务端发布后，用公网服务端完成连接与附件下载，Android 17 上未授予局域网权限时也不受影响。已发布的服务端都没有 `mobileApi`，发版前无法验证。
