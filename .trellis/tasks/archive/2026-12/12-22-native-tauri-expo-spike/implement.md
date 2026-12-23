# 执行计划

## 需要用户操作或授权的步骤

- G1 安装 Rust 工具链（用户目录）。Linux 构建依赖已由用户装好。
- G2 推送 `spike/tauri-expo` 分支以触发 CI 出 Windows 和 macOS 包。
- G3 在 Windows 设备上安装并按清单测试。
- G4 （已不需要）Linux 密钥环路径改在隔离的临时密钥环中验证。
- G5 在实体 Android 手机上复测键盘和返回。

## 阶段零：准备

- [x] 切出 `spike/tauri-expo` 分支。
- [x] 准备测试环境：两台测试服务器（同主机不同端口，不用 3000），一段含代码块、公式、Mermaid 的固定长对话。
- [x] 写一个 OpenAI 兼容的模拟模型脚本，按固定速率输出固定内容，支持正常结束、中途报错和持续 10 分钟以上三种模式。
- [x] 记录 Electron v1.3.0 的基线：体积、冷启动、内存、CPU、帧间隔。

## 阶段一：桌面端

- [x] 1.1 最小 Tauri 工程：连接远程、登录、对话，不改服务端。先在 Linux 上按 AC6 测渲染和流式输出，有严重问题立即记录并汇报。
- [x] 1.2 多服务器切换与会话隔离。
- [x] 1.3 完成 S1、S3 并补 S1 的集成测试，再做托盘、关闭到托盘和 Rust 后台通知。本机 GNOME 未启用托盘图标扩展，用再次启动应用唤回窗口。
- [x] 1.4 完成 S2，再做本地 + 远程版：随包 Node、免登录、正常退出。脚本循环启动和退出 10 次，检查残留进程和 `PRAGMA integrity_check`。
- [x] 1.5 独立工作流 `spike-tauri.yml`，仅由该分支推送触发，产出 Linux、Windows、macOS 两种包，只上传为工作流产物。（G2）三个平台的两种包都已构建成功。
- [x] 1.6 旧密钥解密。Linux 已完成：用 `XDG_CONFIG_HOME` 隔离数据目录，用独立 D-Bus 会话中的临时密钥环测试 `v11`，未使用用户的密钥环。Windows 由用户实测通过。
- [x] 1.7 Windows 实测清单，覆盖 AC1–AC6。（G3）首轮和复测均已完成，未测的子项列在结论中。
- [x] 1.8 写 `research/phase1-tauri.md`，向用户汇报结论。

## 阶段二：移动端

- [x] 2.1 最小 Expo 工程和自写 WebView 模块，只验证三件事：每台服务器独立 profile（同主机不同端口）、原生请求共用该 profile 的登录、脚本在页面执行前注入（冷启动 20 次）。不改网页。
- [x] 2.2 完成 S4，再做原生话题列表、进入聊天页、返回与键盘。
- [x] 2.3 模型偏好原生页。
- [x] 2.4 完成 S5，再做网页调起原生模型选择弹窗。
- [x] 2.5 填写原生代码清单（AC14）。
- [x] 2.6 Release APK：分别记录通用包和 arm64 包体积，开启与关闭 R8 各一次。
- [x] 2.7 模拟器测试后由用户在实体手机复测。（G5）模拟器和实体手机均已完成，清单见 `research/phase2-phone-checklist.md`。
- [x] 2.8 写 `research/phase2-expo.md`，向用户汇报结论。

## 检查命令

互不依赖的检查可同时运行：

```bash
pnpm lint
pnpm typecheck
pnpm test   # 可拆成 --project unit-node、unit-dom 和 integration --shard=1/4…4/4 并行，每份加 --maxWorkers=4
pnpm -C native -r typecheck
pnpm -C native -r test
cargo clippy --manifest-path native/spike-tauri/src-tauri/Cargo.toml -- -D warnings
pnpm -C native/spike-expo exec tsc --noEmit
```

每个阶段结束时，再按 `ci.yml` 构建一次现有 Android 客户端（`native/mobile` 构建、`cap sync android`、`./gradlew assembleDebug`），确认未受影响。

Android 构建使用 `JAVA_HOME=~/.local/jdks/jdk-21.0.13.1+2`；模拟器用 `pika-api36`，需带窗口启动。

## 回退点

- 1.1 或 2.1 出现无法绕过的问题时，停止该阶段，直接写结论，不继续后面的步骤。
- S1–S5 各自单独提交，便于迁移任务挑选或丢弃。
