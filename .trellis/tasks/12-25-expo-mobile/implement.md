# 总任务执行与集成规划

> 对应总任务：`12-25-expo-mobile`
> 执行原则：本总任务不直接作为实现目标（不直接对总任务执行 `task.py start`），而是严格按 **P1 → P2 → P3 → P4 → P5** 顺次规划、启动、验收并归档各子任务（零循环依赖）；全部子任务完成后，由总任务完成跨阶段真机集成验收并归档。

---

## 1. 子任务执行顺序与依赖门禁

```
[总任务规划审批通过]
        │
        ▼
  P1: 12-25-expo-mobile-foundation          (CNG 基座 + 自研模块 + health.mobileApi + Web 嵌入/偏好 GET)
        │
        ▼
  P2: 12-25-expo-mobile-core-nav-chat       (服务器门禁 + 全屏导航 + 搜索 + 方案 C 弹层 + 单图预览)
        │
        ▼
  P3: 12-25-expo-mobile-capabilities        (保活通知 + LAN 权限 + 临时对话清理 + 下载/打开 + 分享保存 + MCP OAuth)
        │
        ▼
  P4: 12-25-expo-mobile-settings-assistants (设置中心 + 助手 + 原生记忆/知识库 + 嵌入页与三端同步)
        │
        ▼
  P5: 12-25-expo-mobile-cutover             (替换 Capacitor + 独立工作区 + arm64/armv7 双包 + CI/Release + 文档)
        │
        ▼
  [总任务跨阶段真机总验收 & 归档]
```

> 说明：P1 开工前确认 npm 上 Expo SDK 59 是否已进入 `latest` 稳定版，否则锁定已验证的 SDK 58。

---

## 2. 阶段级里程碑与验证门禁

| 里程碑 | 完成标志 |
| --- | --- |
| **M1（P1 结束）** | Expo CNG 并行工程（开发包名 `io.github.jasonzzx.pikachat.dev`，`pnpm-workspace.yaml` 配 `nodeLinker: hoisted`，`pnpm run prebuild` 生成十六进制预设表与 `android/` 且均不提交）可编译 Debug 包；自研 Kotlin 模块通过多端口 Profile 隔离、三角色安全注入与过滤、崩溃重建/外链/加载失败、`SharedPreferences("pika")` 读写、附件 `onShowFileChooser` 与 4 条件网页确认式侧滑真机验证；`health.mobileApi: 1`、`GET /api/account/preferences`、Web `data-embed="mobile"` 兼容层、网页侧 `/settings/*` 拦截与 `NavigationProvider` 分区返回合入，Web/桌面/Capacitor 回归全绿 |
| **M2（P2 结束）** | `mobileApi` 能力门禁与 5 秒连接超时生效；服务器管理（切服不清 Profile，冷启动/重试不覆写 `connected_since`，删服/改 origin 先关 `ChatPage` 再清 Profile）、登录与三路会话失效同步、全屏导航页（含「等待确认 > 生成中 > 草稿 > 相对时间」态、前台刷新、可见且有活跃任务时 15s 轮询及聊天→原生刷新）、双向跟手侧滑（`-20%` 视差，失败/未就绪放行，打开导航页原生收键盘）、全局搜索（含同话题命中切换）、快速冷启动恢复（并发 health + get-session，30 分钟内原话题 > 上次助手 > 首页草稿）、分层返回栈（IME → Compose `BackHandler` → 页面栈）、基础临时 `embed` 设置容器（`60dp` 顶栏+返回+承载 `/settings/*`）全部跑通；11 厂商矢量图标、方案 C 全部输入框弹层（含 `onClose`、重载/崩溃自动关弹层与 `AnimatedVisibility` + `animateContentSize` 下钻动画）与单图预览（缩放/复制/编辑此图）验收通过 |
| **M3（P3 结束）** | `notify` + `setGenerating` + `GenerationKeepAliveService` 通知保活（应用在前台时不发系统通知，冷/热点击防丢失与防重放）、WebView 门禁与 API 37 LAN 权限接入服务器管理（Release 包实测）、切服/删服/退登临时对话清理、统一应用内带登录附件与知识库原文打开/下载（API 36/37 LAN 与公网直下并入 MediaStore）、`saveFile`/`shareFile`/`shareLink`（接通 P2 图片预览的保存相册与系统分享）、MCP OAuth（通过 P2 基础 `embed` 容器打开 `/settings/extensions` 实测）全部回归通过 |
| **M4（P4 结束）** | 原生设置中心 + 5 个原生二级页、助手编辑、**原生助手记忆（来源直跳聊天）与知识库（代理上传 & S3 POST 表单直传 + 复用 P3 打开原文）**、5 个嵌入 WebView 设置页（含服务商详情页内返回）视觉消痕走查与关闭后的三端 `invalidate` 缓存同步全部通过 |
| **M5（P5 结束）** | 替换 `native/mobile`、移除 Capacitor 并将 `mobile` 移出 `native/pnpm-workspace.yaml`、包名切回 `io.github.jasonzzx.pikachat`；旧 Capacitor 签名 APK 覆盖安装无损沿用 `SharedPreferences("pika")`；R8 + 资源压缩 + `useLegacyPackaging` 产出 **`arm64-v8a` 与 `armeabi-v7a` 双架构签名 APK**；CI/Release 工作流、`native-shell.md` 与双语 README 更新完毕 |

---

## 3. 全局验证命令清单

### Web 与服务端回归（P1、P2、P4、P5 必跑）
```bash
pnpm lint
pnpm typecheck
pnpm check:themes
pnpm test
```

### 桌面端回归（触碰 `src/global.d.ts` 或共享 `pikaNative` 逻辑时必跑）
```bash
pnpm --dir native/shell-ui test
pnpm --dir native/desktop typecheck
pnpm --dir native/desktop build
```

### 移动端构建与校验（P1–P5 按阶段执行）
```bash
# P1–P4 并行目录（P5 后切换为 native/mobile）
pnpm --dir native/mobile-expo typecheck
pnpm --dir native/mobile-expo test
# 统一通过 prebuild 脚本（先将 theme-tokens.css oklch 转十六进制生成预设，再执行 expo prebuild）
pnpm --dir native/mobile-expo run prebuild --clean
cd native/mobile-expo/android && ./gradlew assembleDebug
cd native/mobile-expo/android && ./gradlew assembleRelease
```

### 真机 / 模拟器跨阶段总验收矩阵
1. **能力门禁与冷启动优先级**：缺失 `mobileApi` 的旧服务端被阻断；通知启动 > 30 分钟内强杀重开恢复原话题 > 超时新对话；切服保持登录不退出，删服清 Profile。
2. **手势与返回栈**：网页确认式右滑在宽代码块/表格与流式输出下不误触；助手栏横滑不误触回聊天；模型搜索弹键盘时 Back 先收键盘；工具下钻时 Back 先退主视图；设置内服务商详情与注册/2FA 页内返回正常；顶层页面链走 `细分设置 → 设置页 → 导航页 → 聊天页（先关浮层）→ 退出桌面`。
3. **三端双向同步与完整功能**：聊天新建话题/生成标题后导航页刷新；嵌入服务商/MCP/搜索修改后聊天页缓存刷新且不覆写临时对话/生成态、切后台遇待审批不抛错；聊天点 MCP 重新授权链接由原生打开；图片预览缩放/复制/编辑此图/保存/分享正常；原生记忆来源跳消息、知识库普通与 S3 POST 直传上传及原文打开正常。
4. **系统能力与双架构发布**：API 36/37 LAN 权限与应用内直下保存（Release 包验证）；MCP OAuth 外部浏览器授权/取消/晚返回；后台保活与通知冷/热点击防丢失/防重放；旧 Capacitor APK 覆盖安装与 `arm64-v8a` + `armeabi-v7a` 双签名包验证。

---

## 4. 风险文件清单

- `src/global.d.ts`（影响 Web 与 Tauri 桌面端类型契约）
- `src/server/services/health.service.ts`、`src/app/api/account/preferences/route.ts`（后端能力号与偏好读取接口）
- `src/app/layout.tsx`、`src/app/(app)/layout.tsx`、`src/app/(app)/settings/layout.tsx`、`src/components/providers/NavigationProvider.tsx`（影响全站 SSR、水合与返回栈）
- `src/components/chat/Composer.tsx`、`ModelPicker.tsx`、`SearchModePicker.tsx`、`ImageParamsPicker.tsx`、`ChatMapDialog.tsx`、`ExtensionToolCall.tsx`、`src/components/common/ImagePreviewDialog.tsx`（仅在 `window.pikaNative?.mobile` 存在时走原生分支）
- `native/pnpm-workspace.yaml`、`.github/workflows/ci.yml`、`.github/workflows/release.yml`、`.trellis/spec/guides/native-shell.md`（P5 切替发布与规格更新）

---

## 5. 总验收记录（2026-12-28）

AC1–AC6 全部通过。AC1–AC4 先对照各子任务的验收记录逐条核对，只补测没有记录的内容。补测环境：Android 17 模拟器（`pika-api37qpr2`）、系统语言中文、正式签名的 `arm64-v8a` Release 包、当前分支的生产构建服务端，模型与 MCP 授权服务为本地模拟。

| 验收项 | 结论 | 依据 |
| --- | --- | --- |
| AC1 | 通过 | P1、P2 的手势、门禁与冷启动验收，P4 的返回链；本次补测 Android 17 上进程被杀后点通知冷启动直达原话题 |
| AC2 | 通过 | P2 的弹层与图片预览、P4 的记忆与外观走查、P5 的 S3 直传；本次发现并修复运行期间更换系统配色后的混色，见下 |
| AC3 | 通过 | P1 的端口隔离与页内返回，P2 的切服、删话题与导航页同步，P5 的点通知离开嵌入页后刷新、MCP 重新授权链接 |
| AC4 | 通过 | P3 在 API 36 的全流程与 API 37 的局域网权限、下载；本次在 Android 17 补测见下 |
| AC5 | 通过 | P5 的验收记录与 GitHub Actions 结果；预发布版 v1.4.0-rc.1 的发布流程（运行 52326462199）全部成功，已发布的两个 APK 证书指纹与 v1.3.0 相同 |
| AC6 | 通过 | 用户确认：公网服务器更新到 `1.4.0-rc.1` 镜像后，连接、登录与回复正常，附件内容完整，Android 17 上拒绝局域网权限后不受影响、也不弹权限请求 |

**本次在 Android 17 补测通过**：通知权限申请；后台保活启动与结束后自动停止；后台完成通知，前台回复不发通知；MCP 授权的取消与批准；中文文件名附件用系统应用打开且内容正确；临时对话切后台保留、强制停止后重开即从服务端删除；手动检查更新；以上流程经过的页面、通知与授权提示均为中文。没有崩溃。

**发现并修复**：`default` 主题下，应用运行期间更换系统配色（如换壁纸），原生页与网页仍是旧颜色，新打开的原生弹层却用新颜色，重启后才恢复。`PikaThemeProvider` 只在渲染时读取系统配色，而 Compose `Host` 只在创建时各自读取。现在切回前台时重新读取一次，并把同一份颜色传给所有 `Host`。用重新构建的 `arm64-v8a` Release 包复测：不重启应用，通用设置页、导航页、聊天页与工具弹层一起变色；系统浅色、应用深色时颜色一致。两个架构的 APK 都已重新构建并核对证书。

**仍未测**：10 分钟 OAuth 超时；Android 17 上授权晚返回（API 36 已测）；导航页的「等待确认」状态（P2 时按用户决定跳过）；`.local` 与 IPv6 地址；`armeabi-v7a` 包实际运行；Android 8–11 启动画面；厂商省电策略等只能在实体机上确认的项目。
