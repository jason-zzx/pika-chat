# P5 实施计划：Expo 切替 Capacitor 与双架构发布

> 需求与验收：[prd.md](prd.md) · 技术设计：[design.md](design.md)
> 提交由用户决定，下面的「提交点」只是划分方式。

## 1. 有序清单

### 阶段 A · 正式身份与差异补齐（提交点 1，仍在 `native/mobile-expo/`）

- [x] `app.config.ts`：按 design §3 修改 `name`、`scheme`、`package`、`versionCode`、`blockedPermissions`；按 §2.3 开启压缩选项。
- [x] 导出 `assets/splash.png`，安装 `expo-splash-screen` 并按 design §4.2 配置，更新锁文件。
- [x] `src/global.d.ts`：按 design §2.4 去掉对 `@/lib/schemas/mcp` 的导入。
- [x] `connectToServer`：缺少 `pika_theme` 时按 design §4.1 写入，并合并 Cookie 读写。Cookie 字符串的拼接放在 `storage.ts` 的 `buildLocaleCookie` 旁边，并补一条单测。
- [x] `pnpm run prebuild --clean`，跑类型检查、单测、Kotlin 单测与 Debug 构建。

### 关卡 1 · 覆盖安装（不通过就不进入阶段 B）

- [x] 用正式密钥签名 Release 包，直接用要发布的 `arm64-v8a` 包：Android 16 模拟器镜像能转译 arm64。先构建再用 `apksigner` 签名，密码不经过 Gradle。密码从 `~/.pika-chat-keys/password.txt` 读入变量，不打印、不写入文件。
- [x] 按第 3 节第 1、2 项在模拟器上验收。

### 阶段 B · 替换目录与工作流（提交点 2）

- [x] 按 design §5 删除 Capacitor 工程、移动 Expo 工程，修改 `package.json` 和 `native/pnpm-workspace.yaml`，重新生成 `native/pnpm-lock.yaml`。
- [x] 更新过时注释：`scripts/generate-presets.mjs` 的路径，`McpOAuthRequest.kt` 中的 `.dev` 包名说明。
- [x] 按 design §2.2、§2.4 更新 `ci.yml` 与 `release.yml`。
- [x] 在干净副本中跑一遍 `android` 任务的命令：把工作区文件导出到仓库外（`git ls-files -co --exclude-standard -z | tar -c --null -T - --ignore-failed-read | tar -x -C <目录>`，含未提交和未跟踪的文件），只安装移动端依赖。不用 `git archive HEAD`，它只含已提交的内容。本机的根目录 `node_modules` 会掩盖缺失的依赖。
- [x] 重写 `native/mobile/README.md`：工具链、构建与运行、模拟器用 `-PreactNativeArchitectures=x86_64`、签名命令、`adb reverse` 与 Android 17 局域网测试说明。

### 阶段 C · shell-ui 清理（提交点 3）

- [x] 按 design §6 删除 Android 专用代码。
- [x] 跑 `native/` 的类型检查、单测、桌面构建与 `cargo` 检查。

### 阶段 D · 规格与 README（提交点 4）

- [x] 按 design §7 更新 `native-expo.md`、`native-shell.md`、`guides/index.md`、`README.md`、`README.zh-CN.md`。
- [x] `git grep -i capacitor` 与 `git grep mobile-expo` 只剩历史任务、更新日志、工作日志、旧数据格式说明。

### 阶段 E · 收尾验收

- [x] 在新目录构建两个正式签名 APK（签名用 `apksigner`，与关卡 1 相同；`release.yml` 的 `-P` 签名路径用一次性密钥在干净副本中验证），做第 3 节第 3 项的静态核对。
- [x] 完成第 3 节第 4、5 项。
- [x] 把 `arm64-v8a` APK 的目录路径告诉用户，由用户决定是否在手机上覆盖安装确认。
- [x] 在第 4 节写验收记录，勾选 `prd.md`；总任务 `prd.md` 的 AC5 在 GitHub Actions 通过后勾选；公网项（AC6）留在总任务。

## 2. 自动化验证

```bash
# Web
pnpm lint && pnpm typecheck && pnpm check:themes && pnpm test

# 桌面端与 shell-ui（先 build，Rust 代码会嵌入 dist）
pnpm -C native install --frozen-lockfile
pnpm -C native -r typecheck && pnpm -C native -r test
pnpm -C native/desktop build
cd native/desktop/src-tauri && cargo test -- --skip secrets:: && cargo test --features local

# Android（阶段 A 时目录为 native/mobile-expo）
pnpm -C native/mobile install --frozen-lockfile
pnpm -C native/mobile typecheck && pnpm -C native/mobile test
pnpm -C native/mobile run prebuild
cd native/mobile/android && ./gradlew :pika-webview:testDebugUnitTest assembleDebug -PreactNativeArchitectures=arm64-v8a
```

本机 Gradle 需要 JDK 21（`JAVA_HOME`），系统默认是 25。`cargo test --features local` 会用到密钥环，按 `isolated` 会话的约定运行，不碰真实的桌面数据。

## 3. 模拟器验收（一轮，保持简短）

测试服务端用当前分支的生产构建与独立数据库，端口避开 3000，经 `adb reverse` 访问。

1. **覆盖安装（AC1）**：安装 v1.3.0 APK，添加两个服务器（同主机不同端口），登录其中一个，外观改为非默认预设加深色；用 `adb install -r` 装新包。核对服务器列表、外观、登录状态、自动连接、强制停止后重开。
2. **差异（AC2）**：系统浅色、应用深色时，首次连接第二个服务器，登录页为深色；冷启动画面在 Android 16 与 Android 8–11 中各看一次（后者没有现成模拟器时只核对生成的主题资源，并如实记录）；`aapt2 dump badging` 对比权限。
3. **APK 静态核对（AC3）**：两个包的架构、包名、`versionCode`、体积、证书指纹。
4. **Release 主流程（AC3）**：用 `x86_64` Release 包走连接、发消息、模型与工具弹层、图片预览、后台通知图标，去掉存储权限后的附件选择（相册、拍照、文件）与图片、文件保存，以及 P4 功能（设置中心各页、助手编辑、记忆、知识库上传、ZIP 导入）。P4 功能此前只在 Debug 包上测过。
5. **P4 未测项（AC5）**：
   - 本机用容器启动 S3 兼容服务并开启 `S3_DIRECT_ACCESS`，上传中文文件名的知识库文档，核对文件内容；
   - 后台生成时进入嵌入设置页改配置，点通知离开，聊天页与导航页立即显示新数据；
   - 点聊天页的 MCP 重新授权链接，由嵌入容器打开，返回后聊天页仍在原话题。

## 4. 验收记录

2026-12-28，Android 16 模拟器（`pika-api36`），`arm64-v8a` Release 包，正式密钥签名。两个独立测试服务端（当前分支的生产构建），模型服务为本地模拟。

| 项目 | 结果 |
| --- | --- |
| 覆盖安装（AC1） | 通过。v1.3.0 添加两个服务器并登录其一，外观为深色 forest；`adb install -r` 后服务器列表、上次使用的服务器、外观、登录状态和通知权限都保留，自动连接成功，强制停止后重开仍在登录状态 |
| 首次连接的登录页（AC2） | 通过。系统浅色、应用深色 forest 时，第二个服务器的登录页为深色 forest |
| 启动画面（AC2） | 通过。系统浅色与深色各录屏一次，图标约 160 dp，没有模板网格图。Android 8–11 没有模拟器，只核对了生成的资源 |
| 权限（AC2） | 通过。与 v1.3.0 的清单一致 |
| Release 主流程（AC3） | 通过。发消息、模型与工具弹层、三种附件来源、图片预览与保存、导出 ZIP、生成中与完成通知、10 个设置页、技能 ZIP 导入、对话 ZIP 导入、助手编辑、记忆、知识库；没有崩溃 |
| 最终 APK（AC3） | 通过。`arm64-v8a` 17,274,035 字节，`armeabi-v7a` 16,274,663 字节；各只含一种架构，`versionCode` 10300，证书指纹与 v1.3.0 相同。没有 32 位设备，`armeabi-v7a` 包未实际运行 |
| S3 直传（AC5） | 通过。SeaweedFS + `S3_DIRECT_ACCESS=1`，文件 `测试 文档.md` 由客户端直接上传，下载内容与原文件一致 |
| 点通知离开嵌入设置页（AC5） | 通过。原生数据：在嵌入的服务商页删除一个模型后点通知离开，距上次请求 13.8 秒（缓存期 30 秒）重开原生「默认模型」页，立即重新请求且已删除的模型消失；不经过嵌入页的对照没有重新请求。聊天页：在嵌入页删除 MCP 服务器后切到后台，点完成通知返回，聊天页的提醒红点立即消失。应用在前台时按设计不发通知 |
| MCP 重新授权链接（AC5） | 通过。工具弹层与对话内失败卡片的链接都由嵌入容器打开，返回后仍在原话题 |
| GitHub Actions：CI（AC6） | 通过。在 `dev-v1.4` 的 `bd7c6ac` 上手动运行，12 个任务全部成功（运行 52286155225）。`Package remote (macos-latest)` 前 6 次没有分到 macOS 机器，第 7 次成功 |
| GitHub Actions：Release 试跑（AC6） | 通过。同一提交上手动运行（运行 52286160799）；推送镜像标签与创建 Release 两步已跳过，没有发布任何内容。下载 CI 构建的两个 APK 核对，架构、`versionCode`、对齐、权限与证书指纹都正确 |

之后的精简提交 `97481cc` 只在本机验证：Web 与 `native` 全量检查、桌面端构建、发布脚本的成功与失败路径、模拟器上的登录页。它没有改动 `native/mobile`，APK 未重新构建。

验收中发现并处理，均已在重新构建的 `arm64-v8a` Release 包上复测：

- 登录页内网页版的服务器切换按钮点了没有反应，又与右上角的原生按钮重复。`DesktopServerChip` 在 `data-embed="mobile"` 的页面不显示；桌面端与旧版 Android 应用不写这个 Cookie，不受影响。
- 外部的 `pikachat://` 链接会打开 expo-router 的 404 页，运行中和冷启动都能复现；现在所有外部链接都不触发导航。

发现但不在本任务范围：

- 代码块右上角的下载按钮在应用内没有反应，v1.3.0 也是如此（WebView 不处理 `blob:` 下载）。
- 桌面完整版在 Intel macOS 机器上制作 DMG 时，常因 `hdiutil: detach: timeout` 失败：对比的 4 次运行里 7 次制作失败 3 次，本次改动之前就有。工作流最多试 3 次，但每次都重新编译；3 次都失败会卡住发版。

## 5. 高风险点与回退

- **删除 `native/mobile`**：只在关卡 1 通过后进行，旧代码可从 git 历史恢复。
- **`release.yml`**：只有打 tag 才会发布。推送后可用 `workflow_dispatch` 在分支上试跑，它只构建不发布，但需要用户先同意推送。
- **`native/shell-ui`**：桌面端共用，改完必须跑桌面检查；单独提交，便于回退。
- **发布之后**不能退回旧版应用，原因见 design §3。
