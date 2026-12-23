# 执行计划：桌面端仅远程版

需求见 `prd.md`，做法见 `design.md`。从本地 `dev-v1.4` 新建分支 `feat/desktop-remote`。按里程碑推进，每个里程碑单独提交，检查全部通过后再进入下一个。

## M0 现有代码的准备

只做 M1 需要的部分。聊天、通知和设置的改动留到 M3、M4，先确认 Windows 的窗口方案可行。

- [ ] `shell-ui` 拆出 `host.local`，`localName` 改为可选；完整版提供这一组，Android 不提供；更新 `nav-stack.test.ts`
- [ ] 主题采样移到 `native/shell-ui/src/page-theme.ts`，`native/desktop` 改为引用
- [ ] `servers.ts` 的 `URL.parse` 改为 `URL.canParse` 加 `new URL`，补一个无效地址的测试

**关卡**：`native` 的检查和 Android 调试包构建通过；在 Linux 上运行完整版，欢迎页、服务器菜单和主题切换与改动前一致（R30）。

## M1 最小外壳和 Windows 确认

- [ ] 建立 `native/desktop-remote`：构建脚本、两个视图、三种外壳状态、三个平台各自的布局
- [ ] 添加服务器、连接、切换、服务器菜单、返回列表、主题同步，窗口拖动、缩放和最大化（R7、R10、R11、R13）
- [ ] 新增 `desktop-remote.yml`，功能分支推送时构建三个平台的测试包。macOS 从这时起就一起构建并启动一次，避免最后才发现编译不过或一打开就崩溃
- [ ] Linux 用隔离的 GNOME 会话在 Wayland 和 X11 上检查；另用 HTTPS 服务器确认两个网页接口都能用
- [ ] 给用户第一份 Windows 清单，只含下面的关卡和中文输入法

**关卡（决定后续做法）**，在 Windows 上确认：
1. 透明菜单能盖在服务器页上。不行就把菜单拆成独立视图，先定好标题栏、点外面关闭和焦点的处理再实现。
2. 拖动、双击最大化、四边四角缩放可用。只有缩放不行时，自己处理边缘命中；拖动也不行时停下，与用户重新讨论标题栏。
3. 打开服务器列表再返回，页面不重新加载、不白屏，键盘焦点回到网页。

## M2 服务器和网页能力

- [ ] 地址检查、版本提示、连接成功和失败的判断、快速切换、连接途中取消、首次启动和自动连接（R5、R8）
- [ ] 独立登录、修改地址、删除服务器和残留目录清理（R6、R9）
- [ ] 登录 Cookie 的读取和匹配，单元测试包含域名、IPv4、IPv6、`Secure` 和 `Path`
- [ ] 首帧背景、写入主题 Cookie、关闭浏览器痕迹（R10–R12）
- [ ] 应用内快捷键、返回和缩放（R15）
- [ ] 导航限制、打开附件、下载和导出、权限、拖放和粘贴、视频全屏（R19–R21）
- [ ] Linux 实测 A → B → A 后下载附件和导出文件；源码显示会失效，确认后再定做法（R20）
- [ ] 临时对话清理、网页和外壳界面的崩溃恢复（R23、R27）

**关卡**：Linux 上 AC3–AC6、AC10 和 AC14 的崩溃部分通过。

## M3 系统集成

- [ ] 单实例、托盘、关闭行为、窗口位置；macOS 的菜单栏和 Dock 行为（R13、R15）
- [ ] 全局快捷键：Windows、macOS 和 X11 用插件，Wayland 用系统接口；格式转换加单元测试（R14）
- [ ] 从原型分支取 `e85eebe`（查询单个任务状态）和 `50bd337`（登记任务），连同测试；退出账号和账号变化时清空登记（R17）
- [ ] 任务通知和点击跳转，含审批、失败和自带密钥的对话（R16–R18）
- [ ] MCP 授权（R22）

**关卡**：Linux 上 AC7–AC9 和 AC11 通过，其中包括一次隐藏超过 10 分钟的任务；完整版的完成通知和审批通知与改动前一致（R30）。

## M4 设置、存储和更新

- [ ] 桌面端设置、开发者模式、日志；网页设置里的“本地模式数据”和“更新安装包”改为可选（R24、R25）
- [ ] 存储统计和清理，清理后所有服务器仍保持登录（R25）
- [ ] 系统代理和证书（R28）
- [ ] 应用内更新，安装包只在内存中。用临时测试密钥和本机清单验证，不使用正式密钥（R26）

**关卡**：Linux 上 AC12、AC14 的代理部分通过；deb 和 rpm 能从低版本更新到高版本，改动过的更新包被拒绝。

## M5 打包和发布

- [ ] 图标、安装程序文字、`.desktop` 文件、系统库依赖、xz 压缩；macOS 的 `Info.plist`、临时签名和最低系统版本（R1–R4）
- [ ] `ci.yml` 和 `release.yml` 调用新工作流，产物上传前改名；拆出手动触发也能运行的 `release-assets` 任务，合并产物并生成 `latest-remote.json`，发布 Docker 镜像和 Release 前都等待它
- [ ] 用户在自己的终端生成正式签名密钥，存入 GitHub Secrets 并离线备份；公钥写入配置
- [ ] 去掉工作流的功能分支触发

**关卡**：五个安装包都不超过 6 MB；deb 在 Ubuntu 22.04 和 Debian 12、rpm 在当前 Fedora 的容器里都能安装，并在虚拟显示器上启动：窗口出现，10 秒内不退出；手动触发一次发布流程，确认产物合并后没有重名、签名和清单正确，而且没有发布任何东西。

## M6 验收和收尾

- [ ] 用正式构建、验证任务的固定对话和模拟模型测量帧间隔、冷启动、内存和 CPU；比较限制内存增长前后的数据，决定是否启用（R29）
- [ ] 给用户第二份 Windows 清单，覆盖 AC16、AC17 以外需要在 Windows 上确认的各项，包括自带密钥的对话（AC9）和性能（AC15）
- [ ] 中英文 README（含 macOS 的 `xattr` 步骤和最低版本）、`.trellis/spec/guides/native-shell.md`（R31）
- [ ] 逐条对照验收标准；macOS、Windows 10 和 NVIDIA 显卡的 Linux 如实记为“未实测”

## 检查

每个里程碑只运行受影响的部分，互不依赖的几组并行。M6 全部运行一次。

| 改动位置 | 检查 |
|---|---|
| 根目录 `src/` | `pnpm lint && pnpm typecheck && pnpm test` |
| `native/` 下的任何包 | `pnpm -C native -r typecheck && pnpm -C native -r test` |
| `native/shell-ui`、`native/desktop` | 另加 `pnpm -C native/desktop build`；改了 `shell-ui` 时再构建一次 Android 调试包 |
| `native/desktop-remote/src-tauri` | `cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test` |

Windows 和 macOS 专用代码由 CI 对应的任务做 clippy 和测试。

`.trellis/spec/guides/native-shell.md` 超过自动注入的大小上限，会被截断，改代码前要直接读原文。

测试只用新建的临时服务器和数据目录，不碰用户真实的客户端数据、密钥环和 3000 端口上的服务。

## 需要用户做的事

| 时间 | 事项 |
|---|---|
| M1 | 在 Windows 上测第一份清单 |
| M5 | 生成并备份签名密钥，写入 GitHub Secrets |
| M6 | 在 Windows 上测第二份清单 |

macOS 不需要用户测试。Windows 测试包由 GitHub Actions 构建，需要把功能分支推送到公开仓库。

## 风险较高的文件和回退

| 文件 | 风险 | 回退 |
|---|---|---|
| `src/components/chat/chat-pool.ts`、`ChatPoolBridge.tsx` | 影响所有客户端的完成通知 | 单独一个提交，可单独撤销 |
| `native/shell-ui/src/main.ts`、`nav-stack.ts` | 影响完整版和 Android 的启动流程 | 单独一个提交，可单独撤销 |
| `native/desktop/src/preload-remote.ts` | 影响完整版的主题同步 | 单独一个提交，可单独撤销 |
| `.github/workflows/release.yml` | 影响整个发布 | 去掉对新工作流的调用即可恢复 |

其余都在新目录 `native/desktop-remote/`，不影响现有客户端。
