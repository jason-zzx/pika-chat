# 技术设计

## 边界

- 分支 `spike/tauri-expo`，从当前开发分支 `dev-v1.4` 切出（代码与 v1.3.0 一致），不合并回去。
- 新目录 `native/spike-tauri/` 和 `native/spike-expo/`，各自带 `pnpm-workspace.yaml` 和锁文件，不加入 `native/pnpm-workspace.yaml`。根目录的 tsconfig 和 `.dockerignore` 已排除 `native`，lint 只检查 `src`。
- 应用标识使用 `io.github.jason-zzx.pika-chat.spike`（Android 为 `io.github.jasonzzx.pikachat.spike`），数据目录与正式版分开。

## 服务端和网页的最小改动

| # | 改动 | 用途 |
|---|---|---|
| S1 | 新增 `GET /api/chat/generations/[id]`，用现有 `findGenerationForActor` + `toGenerationSummary` 返回单个任务，进行中时附带 `pendingApprovalIds`（取法与列表接口相同）。终态记录保留至少 24 小时 | 区分成功、失败、停止 |
| S2 | `src/instrumentation.ts` 在本地模式下，设置 `LOCAL_STDIN_SHUTDOWN` 时，stdin 关闭即执行与 `parentPort` 相同的收尾，Electron 路径不变 | Node 正常退出，壳崩溃时不留残余进程 |
| S3 | `window.pikaNative` 增加可选的 `trackGeneration(generationId)`。`chat-pool` 每次得到任务 id 时调用（发送后的 `data-topic`、重新生成、接续进行中的任务），临时对话不调用。该方法存在时，`ChatPoolBridge` 不再自行发完成和审批通知 | 让壳准确知道该通知哪些任务，并避免重复通知 |
| S4 | `(app)/layout.tsx` 读取 `pika_embed` Cookie，`AppShell` 不渲染侧边栏，`InsetHeader` 不显示侧边栏按钮 | 移动端嵌入模式 |
| S5 | `window.pikaNative` 增加可选的选择器方法，`ModelPicker` 在其存在时调用它，返回选中的模型或 null | 网页调起原生弹窗 |

`window.pikaNative` 的新增成员全部可选，普通浏览器和现有客户端行为不变。

## 阶段一：Tauri

### 两种安装包

同一个 Rust 工程、同一份代码。`tauri.conf.json` 为仅远程版；`tauri.local.conf.json` 覆盖名称和标识，并把 `server/`（内含 `node`）加入资源。运行时根据资源是否存在决定是否显示“此电脑”，不使用编译开关。

`server/` 直接用现有 `native/desktop/scripts/build-server.mjs` 的产物，不改该脚本，另用随包的 Node 做一次 SQLite 加载检查。

### 窗口与会话

- 单窗口单 WebView。起始页是极简的服务器列表；连接时用该服务器的配置新建 WebView 窗口并关闭旧窗口，因为 profile 只能在创建时指定。
- 会话隔离：Windows 用 `profile_identifier`，Linux 用每台服务器独立的 `data_directory`。
- `initialization_script` 注入最小的 `window.pikaNative`，并检查页面 origin。
- 远程页面的 IPC 权限在连接时按该服务器 origin 动态添加，只开放原型用到的自定义命令，不开放文件或 shell 能力。

### 后台通知

1. 网页通过 S3 登记任务，与窗口是否可见无关，因此发送后立即最小化也不会漏掉。
2. Rust 异步读取该服务器的 Cookie，每 10 秒对已登记的任务查询 S1，直到终态。没有登记的任务就不轮询。
3. 到达终态时，如果窗口不可见或没有焦点：`completed` 发完成通知，`failed` 和 `interrupted` 发失败通知，`stopped` 不通知。
4. 已登记的任务出现新的 `pendingApprovalIds` 时，按同样的窗口条件发审批通知。
5. 切换服务器或退出登录时清空登记。页面刷新或崩溃不清空，任务仍在服务端运行。

不使用按账号查询的活跃任务列表：它包含其他设备的任务，返回内容里也没有临时对话标记。也不单靠现有的 `setGenerating`：它只有一个布尔值，无法指明任务，而且网络断开时会变为 false，此时服务端可能仍在生成（`chat-pool.ts` 的 `onError`）。

与现状的差异：现有网页的审批提醒按账号查询，可能提醒其他设备发起的任务；原型只提醒已登记的任务。

Cookie 读取必须在异步上下文中进行，Windows 上同步调用会死锁。

### 本地服务

- 启动随包的 Node，沿用 `local-server.ts` 的环境变量白名单、端口选择和健康检查。
- 免登录：Rust 调用登录接口，用 `set_cookie` 写入 WebView 后再打开页面。
- 退出：关闭 stdin，5 秒未退出再强制结束。
- 原型使用新生成的密钥，明文存放在原型自己的数据目录。

### 旧密钥解密

独立的小程序，只接收显式传入的测试目录。Windows 路径为 DPAPI 解出主密钥再解密；Linux 分明文后端和系统密钥环两条路径。加密格式以 Chromium 源码为准，实施时先核对。

## 阶段二：Expo

- Expo SDK 58、`@expo/ui`，使用开发构建，不用 Expo Go。
- 页面：服务器地址、登录（WebView 加载现有 `/sign-in`，两步验证无需另做）、话题列表、聊天（WebView）、设置列表、模型偏好。
- **自写原生 WebView 模块**：直接作为第一步，不先试默认方案。默认 Cookie 存储是进程级的且不区分端口，同一主机的两台服务器必然共用登录，现有代码注释已说明这一点（`PikaHostPlugin.kt` 的 `cookiesFor`）。模块负责按服务器设置 profile、在文档开始时注入脚本、收发消息，并提供读写该 profile Cookie 的方法，尽量移植现有 `RemoteBridge.kt`。
- **登录共用**：以 WebView profile 的 Cookie 为唯一来源。原生请求从模块读取 Cookie 并放入请求头，关闭 `expo/fetch` 自带的 Cookie 处理（它只连接默认 profile）；响应更新了会话 Cookie 时写回 profile。写操作带上与服务器一致的 `Origin`。
- **退出**：原生退出后清除该 profile 的 Cookie；WebView 跳到 `/sign-in` 时，原生页同步变为未登录。
- **原生设置页**：选“模型偏好”，因为它已有 GET 和 PATCH 接口（`/api/account/model-preferences`）。
- **原生弹窗**：网页发送选项和当前值，原生显示底部弹窗，用请求 id 把结果传回。

### 重点风险

| 风险 | 依据 | 处理 |
|---|---|---|
| 独立 profile 与原生请求能否共用登录 | `expo/fetch` 只连接默认 profile；能否关闭其 Cookie 处理并手动带 Cookie 尚未确认 | 首先验证；不行则由原生模块代发请求 |
| 自写 WebView 模块的范围不断扩大 | `react-native-webview` 14.0.1 不支持 profile 和文档开始脚本，PR #3950 已关闭未合并；不用它就要自己处理文件选择、键盘等 | 逐项记录，计入 AC14 的清单 |
| 键盘与系统栏 | 现有 Android 端为此有专门处理（`MainActivity.kt`） | 与现有客户端在同一设备上对比 |

## 取舍

- 不复用 `native/shell-ui`：它与 Electron、Capacitor 的宿主接口绑定，原型只需要几行列表。迁移时再接回。
- 不实现下载、MCP OAuth、主题同步、快捷键和自动更新。结论中列出每项在新框架中的已知支持情况。

## 回退

删除分支即可。没有数据库迁移，没有发布产物，正式版数据不受影响。
