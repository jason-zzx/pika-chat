# P5 · Expo 移动端切替 Capacitor、分包发布与文档收尾

> 所属总任务：[12-25-expo-mobile](../12-25-expo-mobile/prd.md)
> 前置依赖：P4（[12-25-expo-mobile-settings-assistants](../archive/2026-12/12-25-expo-mobile-settings-assistants/prd.md)）

## Goal

完成正式切替：用验收通过的 Expo CNG 工程替换 `native/mobile` 并彻底清理 Capacitor（将 `mobile` 移出 `native/pnpm-workspace.yaml` 保持独立），验证同包名签名覆盖安装无损沿用旧 `SharedPreferences("pika")` 数据，落地 R8 + 资源压缩 + **`arm64-v8a` 与 `armeabi-v7a` 双架构分包**及 CI/Release 工作流，并同步更新规格与双语文档。

## Requirements

1. **同包名覆盖安装兼容（零迁移代码）**：
   - 正式包名切回 `io.github.jasonzzx.pikachat`，`versionName` 读取根 `package.json`，`versionCode` 严格沿用 `major*10000 + minor*100 + patch`（高于旧版），沿用现有 PKCS12 签名配置（`ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` / alias `pika-chat`）。
   - 直接沿用原有 `SharedPreferences("pika")` 键名，实测覆盖安装老版本 Capacitor APK 后服务器列表与外观偏好无损保留，并能自动连上原服务器（旧版把 `connected_since` 存为 Long，P3 已让 `PikaPrefs.get` 兼容）。
   - **切替前确认的旧版行为差异**：
     - 旧版首次打开某服务器时会写入 `pika_theme` Cookie，让登录页沿用应用外观；Expo 版未写，需确认登录页外观是否可接受；
     - 旧版允许第三方 Cookie（`setAcceptThirdPartyCookies(true)`），Expo 版未设置，需确认没有功能依赖它；
     - 下载位置由 `Download/` 改为 `Pictures/Pika Chat`（图片）与 `Download/Pika Chat`（其余）；
     - `.dev` 开发包与正式包同时安装时，MCP OAuth 回调可能唤起错误的应用，验收前先卸载开发包。
   - **能力号升级检查**：若 P1 合入后、P5 正式切替前曾发布过包含部分移动改动的服务端版本，在 P5 切替时将服务端 `health.mobileApi` 与客户端最低要求一同加 1（如 `1 → 2`），阻断功能不全的中间版本服务端。
2. **目录替换、独立工作区与清理**：
   - 删除旧 Capacitor 工程，将 `native/mobile-expo/` 迁至 `native/mobile/`（保持 `android/` 不提交 git，由 CNG `expo prebuild` 生成）。
   - **将 `mobile` 移出 `native/pnpm-workspace.yaml`**，在 `native/mobile/` 保持独立 `pnpm-workspace.yaml`（内置 `nodeLinker: hoisted`，不建 `.npmrc`）与锁文件，避免干扰 Tauri 桌面工作区。
   - 清理 `native/shell-ui/` 中仅服务于 Capacitor Android 的死代码/注释（确保 Tauri 桌面端零回归）。
3. **Release 双架构分包与体积优化**：
   - Android Release 构建开启 R8 代码压缩、资源压缩与原生库压缩（`useLegacyPackaging`），按 ABI 分包同时产出并签名发布 **`arm64-v8a` 与 `armeabi-v7a` 两个 APK**（如 `Pika-Chat-<version>-arm64-v8a.apk` 与 `Pika-Chat-<version>-armeabi-v7a.apk`，不发 ~39–95 MB 通用包），保证 64 位主力机型体积精简且 32 位存量手机可平滑升级。
4. **CI 与 Release 工作流切换**：
   - 更新 `.github/workflows/ci.yml` 的 `android` 任务（Expo TS `typecheck`/`test` + `pnpm run prebuild -- --clean` + Gradle `assembleDebug`）。
   - 更新 `.github/workflows/release.yml` 的 `build-android` 与 `create-release` 任务（先执行 `pnpm run prebuild -- --clean` 确保生成十六进制预设表），产出并附带签名后的 `arm64-v8a` 与 `armeabi-v7a` 双架构 APK 资产。
5. **规格与文档同步**：
   - 重写 `.trellis/spec/guides/native-shell.md` 的 Android 章节，准确记录 Expo CNG、独立工作区、`@expo/ui`、自研 Kotlin WebView 模块（全角色注入与原生按角色过滤）、`window.pikaNative.mobile`、`pika_embed=mobile`、`health.mobileApi` 能力门禁与双架构发布。
   - 更新 `native/mobile/README.md`、根目录 `README.md` 与 `README.zh-CN.md`。

## Out of Scope

- 发版打 tag 或主动修改 `CHANGELOG.md`（留待正式发版时处理）

## Acceptance Criteria

- [ ] 旧 Capacitor 依赖与目录彻底清除，`native/mobile` 已移出 `native/pnpm-workspace.yaml` 且根目录与 `native/desktop` 构建与测试全部绿灯（`pnpm lint`、`pnpm typecheck`、`pnpm check:themes`、`pnpm test`、`pnpm -C native/desktop test`）。
- [ ] 从旧版 Capacitor 签名 APK 覆盖安装新版 Expo 签名 APK 成功：已保存的服务器列表与外观设置无损保留，重启不丢数据。
- [ ] 新版服务端发布后，用公网服务端完成连接与附件下载（由 P3 移入）；Android 17 上未授予局域网权限时也不受影响。
- [ ] 补测 P4 未测项（由 P4 移入）：在启用 S3 直传的服务端上传知识库文档；在嵌入设置页改动配置后点通知离开，聊天页与原生数据即时刷新；聊天页的 MCP 重新授权链接由嵌入容器打开，不带走聊天页。
- [ ] Release 构建同时产出签名校验通过的 `arm64-v8a` 与 `armeabi-v7a` 分架构 APK（开启 R8 + 资源压缩 + 原生库压缩），体积符合预期。
- [ ] `.github/workflows/ci.yml` 与 `.github/workflows/release.yml` 校验通过，`native-shell.md` 与双语 README 已准确反映最终架构。
