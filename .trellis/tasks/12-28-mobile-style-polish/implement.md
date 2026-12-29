# 实施计划：Expo 移动端样式打磨与全量内嵌页视觉同步

> 任务目录：`12-28-mobile-style-polish`
> 需求与验收：[prd.md](prd.md) · 技术设计：[design.md](design.md)

---

## 1. 有序实施清单

### 阶段 A · Token 校准、对比度单测与 `PikaSwipeDeck` 景深（检查点 1）
- [x] 更新 [native/mobile/scripts/generate-presets.mjs](../../../native/mobile/scripts/generate-presets.mjs)：
  - 亮色 `surfaceContainerLow` 改为 `--card`（纯净抬升面）；
  - 暗色 `primaryContainer` / `onPrimaryContainer` 基于 `--primary` OKLCH 参数派生清晰容器色；
  - 全量新增 `errorContainer` / `onErrorContainer`；
  - 重新运行 `pnpm -C native/mobile run generate:themes` 并更新 [generate-presets.test.mjs](../../../native/mobile/scripts/generate-presets.test.mjs)（校验全部 7 套预设明暗新 token、暗色选中区分度，以及 `onSurface` 叠 10% `primary` 洗底[涵盖选中行标题/状态/时间/上下文]与不透明 `onSurfaceVariant` 均满足 WCAG AA ≥ 4.5:1）。
- [x] 更新 [native/mobile/src/theme/dynamic-tokens.ts](../../../native/mobile/src/theme/dynamic-tokens.ts)、[dynamic-tokens.test.ts](../../../native/mobile/src/theme/dynamic-tokens.test.ts) 与 [PikaThemeProvider.tsx](../../../native/mobile/src/theme/PikaThemeProvider.tsx)：
  - 扩展 `PikaColorTokens`：`errorContainer` / `onErrorContainer` / `sheetBg` / `activeWash` / `activeWashOpaque` / `cardBorder`（亮 70% / 暗 45%）/ `topBarBorder`（35%）/ `rippleColor`；
  - `buildDynamicCss` 扩展入参接收必有字段 `surfaceContainerLowest`，同步动态取色的 `--card` / `--popover` 纯净表面映射（无 `#ffffff` 兜底）。
- [x] 新增 [native/mobile/src/theme/tokens.ts](../../../native/mobile/src/theme/tokens.ts)（圆角、间距、顶栏高度 `60`、统一 `1dp` 卡片描边规则、内容最大宽 `640`、动效时长常量）。
- [x] 更新 [PikaSwipeDeck.kt](../../../native/mobile/modules/pika-webview/android/src/main/java/io/github/jasonzzx/pikawebview/PikaSwipeDeck.kt)：
  - 在 `drawChild` 为下层 Hub 增加随滑动进度联动的压暗 Scrim（`0.26 -> 0`），并在 `applyProgress` 中直接调用 `invalidate()` 确保遮罩跟手重绘。
  - *（注：因 Expo App 统一采用 `surface` 无界顶栏，`PikaWebView.kt` 与 `PikaWebViewModule.kt` 无需改动。）*

### 阶段 B · 原生共享组件、图标统一与安全转场基础设施（检查点 2）
- [x] 统一 [native/mobile/src/components/Icons.tsx](../../../native/mobile/src/components/Icons.tsx) 全部手写 SVG `strokeWidth = 1.85`，补充 `MoreVertIcon`、`ChatBubbleIcon` 等图标。
- [x] 新增共享原生基础组件：
  - `src/components/PressableRipple.tsx`（Android `android_ripple` + borderless 变体）；
  - `src/components/GradientFade.tsx`（基于 `react-native-svg` `LinearGradient`）；
  - `src/components/FormField.tsx`（主色聚焦高亮 + 错误态 + 密码切换）；
  - `src/components/ModalDialog.tsx`（统一 28dp `sheetBg` 干净弹窗壳）；
  - `src/components/M3Switch.tsx`（RN 侧 M3 药丸开关，含 `accessibilityRole="switch"` 与 `accessibilityState={{ checked, disabled }}`）；
  - `src/components/EmptyStateView.tsx` 与 `src/components/SkeletonPulse.tsx`；
  - `src/components/OverlayStackHost.tsx`（稳定递增 `id` 作 key、新页推入 + 下层左移微缩 + 压暗遮罩、Reduce Motion 降级、退出动画期间禁用点击、`dismissOverlays(true)` 瞬时清空；每个条目自带独立可变 `backGuardRef` 与 `embedBackRef`，返回仅读活跃栈顶条目）。
- [x] 升级共享组件：
  - `ScreenTopBar.tsx`：**`minHeight: 60 + insets.top`**（与 Hub 和 Web `InsetHeader` 严格对齐且兼容大字体）、`17px / 12.5px`、有 `title` 时为 `1dp` + `35%` `topBarBorder` 淡底线、不传 `title` 时无底线、Ripple 返回键；
  - `PillButton.tsx`：补齐 `tonal` / `text` 变体与 Ripple；
  - `ListState.tsx`：接入 `EmptyStateView` 与脉冲加载态。
- [x] 升级 [sheet-layout.tsx](../../../native/mobile/src/features/sheets/sheet-layout.tsx)：`BottomSheet` 统一传 `containerColor={colors.sheetBg}` 与 `contentColor={colors.onSurface}`。

### 阶段 C · `WorkspaceHub` 重构与全部原生高频页 / Sheet 精修（检查点 3）
- [x] 新增纯函数 [native/mobile/src/lib/topic-groups.ts](../../../native/mobile/src/lib/topic-groups.ts) + `topic-groups.test.ts`（按本地日历分「今天 / 昨天 / 更早」），在 [src/i18n/index.ts](../../../native/mobile/src/i18n/index.ts) 补齐双语文案。
- [x] 重构 [WorkspaceHub.tsx](../../../native/mobile/src/features/hub/WorkspaceHub.tsx) 与 [HubSheets.tsx](../../../native/mobile/src/features/hub/HubSheets.tsx)：
  - 顶部栏保持 **`minHeight: 60 + insets.top`**（无底线，`colors.surface`）；
  - 助手栏保持 **`minHeight: 52`**（完整保留 ≥ `48dp` 触控热区），右侧叠加 `GradientFade` 渐隐；
  - 话题列表去大卡片改为无框流式 + 收藏/今天/昨天/更早分段（眉标不透明 `onSurfaceVariant` `12px 600`）+ 内缩圆角 `activeWash` 选中态（行内**标题、状态与时间全部用 `onSurface`**，仅图标/spinner 用 `primary`）；**移除每行 `...` 图标**，保留长按并补全 `accessibilityActions`；
  - 底部 `GradientFade` 渐隐 + 悬浮胶囊底栏（**`minHeight: 48` + 纵向内边距**，不写死 `height`）+ 右侧唯一主色 FAB（**保留现有 `fabExpanded` 滚动收起/展开**，移除 `fabDraftDot` 与草稿徽章）；
  - 脉冲骨架屏 + `EmptyStateView` 空态 + 收藏折叠箭头平滑旋转；
  - `HubSheets` 全部 Compose `ListItem` 显式传 `containerColor: colors.sheetBg` / `activeWashOpaque`（`onSurface` 文字 + `primary` 图标），`ConfirmDialog` 传 `sheetBg`，`RenameTopicDialog` 改用 `ModalDialog`。
- [x] 精修其余原生 Sheet 与预览浮层：
  - `ListSheet.tsx`：`sheetBg` 单层画布、厂商发丝线分组、`activeWash` + `onSurface` 全部文字（标题 `600`、上下文小字同用 `onSurface`）+ 尾部 `primary` `✓`、Ripple；
  - `ToolsSheet.tsx`：`SubStatus` 改 `SkeletonPulse`、`RNSwitch` 改 `M3Switch`、Compose `ListItem` 显式传 `sheetBg`；
  - `AttachmentMenuSheet.tsx`：Compose `ListItem` 传 `sheetBg`；
  - `ImagePreviewOverlay.tsx`：顶/底栏改 `GradientFade` + `Animated` 显隐过渡。
- [x] 精修全部原生设置页、助手页、服务器页与搜索页（**全量卡片统一套用 `borderWidth: 1` + `cardBorder` 描边**、接入 Ripple、大字体 `minHeight` 与宽屏 `maxWidth: 640` 居中）：
  - `SettingsRootScreen.tsx`（不传 `title` 的无底线顶栏 + `26px` 大标题 + 统一描边纯净卡片 + 图标微容器 + 右侧箭头）；
  - `SettingsGeneralScreen.tsx`（等高 4×2 迷你界面预览色卡、「动态」内嵌角标、固定双层边框零位移、Ripple 单选）；
  - `SettingsSharesScreen.tsx`（收敛 5 按钮为 复制/分享 + 右上角 `⋮` 溢出 BottomSheet）；
  - `SettingsModelsScreen.tsx` / `SettingsAccountScreen.tsx` / `SettingsAboutScreen.tsx`（统一描边纯净卡、`FormField`、`errorContainer`、宽屏居中）；
  - `AllAssistantsScreen.tsx`（移除重复顶栏 `+` 与底部栏，改用 FAB）；
  - `AssistantEditorScreen.tsx` / `AssistantMemoryScreen.tsx` / `AssistantKnowledgeScreen.tsx`（统一描边卡片、`FormField`、`ModalDialog`、`errorContainer`、折叠参数过渡）；
  - `ServerScreens.tsx`（复用 `ScreenTopBar` / `FormField` / `PillButton`、`ServerListScreen` 行内编辑/删除收进溢出菜单、`errorContainer` 警告框）；
  - `GlobalSearchScreen.tsx`（统一描边卡片 + Ripple + `EmptyStateView` + 宽屏居中）。
- [x] 接入 [native/mobile/src/app/index.tsx](../../../native/mobile/src/app/index.tsx)：
  - `auth`（L1321）与 `chat`（L1477）两处 `PikaWebView` 传 `topInsetColor={colors.surface}`；
  - `overlayStack` 升级为带稳定 `id` 与独立 `backGuardRef`/`embedBackRef` 的条目栈，并将 `serverOverlay` 改为同类 `serverOverlayStack`（移除 `returnToList`），统一接入 `OverlayStackHost`。

### 阶段 D · 聊天页外围与全量 WebView 内嵌页视觉同步（检查点 4）
- [x] 聊天页外围（**零触碰 `MessageList` 滚动/流式逻辑，桌面与普通浏览器零变更**）：
  - [InsetHeader.tsx](../../../src/components/layout/InsetHeader.tsx)：`embedded` 模式改 `bg-background border-b border-border/35`，保持 `min-h-15`（`60px`），标题 `17px` / 副标题 `12.5px`；非 `embedded` 分支不变；
  - [Composer.tsx](../../../src/components/chat/Composer.tsx) 与 [SearchModePicker.tsx](../../../src/components/chat/SearchModePicker.tsx)：`<form>` 加 `data-slot="chat-composer"`，底部整行工具栏容器加 `data-slot="composer-toolbar"`，仅在 `SearchModePicker` 移动端触发器与 `Composer.tsx` 推理强度 `if (mobile)` 分支加 `data-active={active || undefined}`（不改 `components/ui/button.tsx`、`ComposerSelectTrigger.tsx`、`ImageParamsPicker.tsx`；`ModelPicker` 保持 `iconOnly`）；
  - [MessageList.tsx](../../../src/components/chat/MessageList.tsx)：仅在 `embedded && messages.length === 0` 静态分支展示居中助手徽章 + 助手名 + 空态文案（非 `embedded` 保持原样）；
  - [ShareSelectionBar.tsx](../../../src/components/share/ShareSelectionBar.tsx) 加 `data-slot="share-selection-bar"`，[SearchHitNav.tsx](../../../src/components/chat/SearchHitNav.tsx) 加 `data-slot="search-hit-nav"`。
- [x] 全量认证与嵌入设置页标记：
  - [src/app/(auth)/layout.tsx](../../../src/app/(auth)/layout.tsx) 加 `data-slot="auth-container"`；
  - [ExtensionsScreen.tsx](../../../src/components/settings/extensions/ExtensionsScreen.tsx) Tab 栏加 `data-slot="extensions-tabs"`。
- [x] 更新 [src/app/globals.css](../../../src/app/globals.css) `html[data-embed="mobile"]` 区块：
  - 扩展 M3 控件作用域覆盖 `[data-slot="auth-container"]` 与 `[data-slot="share-selection-bar"]`，补齐认证页 `padding-top: 3.5rem` 留白与 `#twoFactorCode` 等宽大号居中样式；
  - 聊天输入框 `24px` 胶囊 + 紧贴微阴影 `0 1px 4px` + **显式 `:focus-within` 聚焦边框与 2px 轻环**（总向下扩散 ≤ 4px，绝不触碰小白条）；工具栏分两条规则——`.group\/button:not(.bg-primary)` 统一无框圆形、`:not([data-active="true"], .bg-primary)` 透明底（开/关同为圆形且保留发送/停止实心键）；`SearchHitNav` 圆药丸；
  - 删除 `html[data-embed="mobile"][data-theme]:not(.dark) { --card: var(--sidebar); }`，为 `[data-slot="settings-card"]` 与 `[data-slot="provider-list"]` 统一加 `1px solid color-mix(in oklab, var(--border) 70%, transparent)`（暗色 `45%`）轻描边，与原生 `1dp` + `70%/45%` 严格一致；升级 `[data-slot="extensions-tabs"]` 分段胶囊；
  - 统一 `[data-slot="dialog-content"]` / `[data-slot="alert-dialog-content"]` 为 28dp 圆角 + `var(--popover)` 干净抬升底色。

### 阶段 E · 自动化校验、规范同步与精简真机/模拟器走查（检查点 5）
- [x] 执行全套自动校验命令并清零所有报错/警告。
- [x] 同步更新 [.trellis/spec/frontend/theming.md](../../spec/frontend/theming.md)（补充 `data-embed="mobile"` 走无界 `surface` 顶栏、与普通移动浏览器/PWA `max-md:bg-sidebar` 的区分）与 [.trellis/spec/guides/native-expo.md](../../spec/guides/native-expo.md)（记录新 Token/弹窗/转场/顶栏契约）。
- [x] 按精简样本矩阵完成模拟器/真机走查并记录结果。

---

## 2. 验证命令

```bash
# 1. 根项目（Web / Embed / 主题校验）
pnpm check:themes
pnpm lint
pnpm typecheck
pnpm test

# 2. Expo 移动端（主题生成 + TS + Vitest）
pnpm -C native/mobile run generate:themes
pnpm -C native/mobile run typecheck
pnpm -C native/mobile run test

# 3. Android Kotlin 单测 + Debug APK 构建
pnpm -C native/mobile run prebuild
cd native/mobile/android && ./gradlew :pika-webview:testDebugUnitTest assembleDebug -PreactNativeArchitectures=arm64-v8a
```

---

## 3. 精简人工视觉与交互验收门禁

- [x] **代表主题抽样（3 组，覆盖全部边界）**：依次检查 **`default`（Material You 动态亮/暗）**、**`graphite` 暗色**、**`teal` 亮色**：
  - 选中行（话题 / 模型 / 助手胶囊）与分组眉标清晰易读，亮色卡片描边立体不糊；
  - 全部原生与 Web 弹窗/BottomSheet 为干净单一抬升底色（无三层叠色）。
- [x] **顶栏对齐、小白条与阴影裁切**：核对「话题页 ↔ 聊天页 ↔ 设置页 ↔ 登录页」顶部状态栏、底部小白条均为统一 `surface` 无色带跳变，三处顶栏高度严格对齐 `60dp`；聊天输入框常态与 `:focus-within` 聚焦态均无阴影裁切假线，模型按钮保持仅图标。
- [x] **动效、Ripple 与返回拦截**：测试二级页推入/返回（含下层左移微缩 + 遮罩）、Reduce Motion 降级、快速切换下未保存表单返回拦截不失效、Ripple 水波纹、`PikaSwipeDeck` 跟手压暗 Scrim、大图预览渐变显隐、收藏与高级参数展开、话题长按操作。
- [x] **全量内嵌页快速走查**：打开 `/sign-in`、`/sign-up`、`/setup`、`/two-factor`、`/settings/providers`（含详情）、`/settings/extensions`（Skills/MCP）、`/settings/search`、`/settings/files`、`/settings/users`、聊天 `ShareSelectionBar` 与 `SearchHitNav`。
- [x] **大字体、横屏与桌面端回归**：Android 系统字体 ≥ 1.3× 核对顶栏/助手栏/悬浮底栏无裁切；横屏/宽屏核对内容居中限宽；桌面浏览器与手机浏览器模式核对聊天页空态与 `max-md:bg-sidebar` 零回归。

### 走查记录（2026-12-29，1.4.0-rc.1）

- **自动校验**：第 2 节全部命令通过（根项目 2629 项、`native/mobile` 47 项、Kotlin 5 项），release 与 debug APK 均可构建。
- **模拟器（Android 16）**：3 组代表主题、弹窗、顶栏与小白条、输入框聚焦、二级页转场与返回拦截、侧滑遮罩、1.3× 字体、横屏、`/sign-in`、`/sign-up`（含报错、键盘弹出与实际注册）、`/setup`、`/settings/providers`。
- **用户走查**：`/two-factor`、其余内嵌设置页、其余原生页面、`ShareSelectionBar` 与 `SearchHitNav`、Reduce Motion；桌面与手机浏览器为简单查看。
- **走查中修复**：二级页清空后下层位移未复位（内容左移）、弹窗容器参与布局（输入框上移）、横屏话题列表未限宽 640dp。
- **与方案的差异（保留现状）**：
  - 少数沿用网页原有 token 的颜色略低于 4.5:1（主色文字：teal 亮 4.47、violet 亮 4.49；主按钮文字：teal 亮 4.49；错误色文字：paper 亮 4.43、rose 亮 4.38）；选中行与分组眉标均达标。
  - 暗色 `primaryContainer` 为 `L 0.34`，亮色 Ripple 为 10%。
  - 圆角与间距仍有部分字面量未收进 `tokens.ts`（R8）；`Files` 分类筛选只套用了通用胶囊样式，没有单独调整（R7）。

---

## 4. 回滚点

- 阶段 A–D 每阶段结束保持干净可编译且单测全绿。
- Kotlin 改动仅限 `PikaSwipeDeck.kt` 一处 `drawChild` Scrim + `invalidate()`，不涉及持久化、Cookie 协议或权限清单，随时可单文件回退。
- Web 端改动限定在 `html[data-embed="mobile"]` / `embedded` 作用域与只读 `data-slot` / `data-active` 标记，不影响非移动端用户。
