# 技术设计：Expo 移动端样式打磨与全量内嵌页视觉同步

> 任务目录：`12-28-mobile-style-polish`
> 需求与验收：[prd.md](prd.md) · 实施计划：[implement.md](implement.md) · 既有规范：[native-expo.md](../../spec/guides/native-expo.md) / [theming.md](../../spec/frontend/theming.md)

---

## 1. 架构边界与变更范围

本次改动坚持零新增第三方 npm / Gradle 依赖，同时将 Kotlin 改动压缩到最小（因 Expo App 内顶栏与底栏统一为 `surface`，**`PikaWebView.kt` 与 `PikaWebViewModule.kt` 无需改动**，Kotlin 侧仅在 `PikaSwipeDeck.kt` 增加侧滑压暗 Scrim + `invalidate()`）：

```
native/mobile/
├── scripts/
│   ├── generate-presets.mjs                # 校准 7 套预设 surfaceContainerLow(--card) / 暗色 primaryContainer / errorContainer / onErrorContainer
│   └── generate-presets.test.mjs           # 校验所有预设明暗对比度（选中文字/分组眉标 ≥ 4.5:1）与暗色容器色差
├── modules/pika-webview/android/src/main/java/io/github/jasonzzx/pikawebview/
│   └── PikaSwipeDeck.kt                    # drawChild 驱动下层 Hub 渐进压暗 scrim（0.26 -> 0）并在 applyProgress 调用 invalidate()
└── src/
    ├── theme/
    │   ├── tokens.ts                       # [新增] 圆角、间距、统一卡片描边规则、顶栏高度 60、内容最大宽 640、动效时长
    │   ├── dynamic-tokens.ts               # 同步动态取色 --card / --popover 纯净表面映射与色值混合辅助
    │   ├── dynamic-tokens.test.ts          # 更新单测
    │   └── PikaThemeProvider.tsx           # 扩展 PikaColorTokens（errorContainer / onErrorContainer / sheetBg / activeWash / activeWashOpaque / rippleColor / cardBorder）
    ├── components/
    │   ├── Icons.tsx                       # 统一全量手写 SVG strokeWidth = 1.85，补充 MoreVertIcon / ChatBubbleIcon
    │   ├── PressableRipple.tsx             # [新增] 封装 Android 原生 android_ripple（有界 / borderless）
    │   ├── GradientFade.tsx                # [新增] 基于已有 react-native-svg LinearGradient 的轻量渐隐条/遮罩
    │   ├── FormField.tsx                   # [新增] 统一表单输入框（主色聚焦高亮、错误态、密码可见切换）
    │   ├── ModalDialog.tsx                 # [新增] 统一 28dp 干净 M3 输入/表单弹窗壳（对齐 Compose AlertDialog）
    │   ├── M3Switch.tsx                    # [新增] RN 侧 M3 药丸开关（供 ToolsSheet RNHostView 列表复用，替代旧版 RNSwitch）
    │   ├── EmptyStateView.tsx              # [新增] 统一图标徽章 + 标题 + 副文案 + 可选 CTA 空态
    │   ├── SkeletonPulse.tsx               # [新增] RN Animated(useNativeDriver: true) 呼吸脉冲骨架条
    │   ├── OverlayStackHost.tsx            # [新增] 稳定 ID 栈管理 + 进出场转场（新页推入 + 旧页左移微缩 + 遮罩，Reduce Motion 降级）+ 按 ID 隔离返回拦截
    │   ├── ScreenTopBar.tsx                # minHeight: 60 + insets.top、17px/12.5px 对齐 InsetHeader、有标题时 35% 淡底线，不传标题则无底线
    │   ├── PillButton.tsx                  # 增加 tonal / text 变体与 Ripple，收口全局手写按钮
    │   └── ListState.tsx                   # 接入 EmptyStateView 与脉冲加载态
    ├── lib/
    │   ├── topic-groups.ts                 # [新增] 纯函数：将最近话题按本地日历分「今天 / 昨天 / 更早」+ 单测
    │   └── topic-groups.test.ts            # [新增] Vitest 单测
    ├── i18n/index.ts                       # 补充时间分组标题（今天/昨天/更早）、分享溢出菜单、无障碍操作等双语文案
    ├── app/index.tsx                       # auth/chat 两处 topInsetColor 改 colors.surface；overlayStack 与 serverOverlayStack 改稳定 id + 条目自带独立 ref + OverlayStackHost
    └── features/
        ├── hub/WorkspaceHub.tsx + HubSheets.tsx
        ├── sheets/sheet-layout.tsx + ListSheet.tsx + ToolsSheet.tsx + ImagePreviewOverlay.tsx
        ├── settings/SettingsRootScreen.tsx + SettingsGeneralScreen.tsx + SettingsSharesScreen.tsx + SettingsModelsScreen.tsx + SettingsAccountScreen.tsx + SettingsAboutScreen.tsx
        ├── assistants/AllAssistantsScreen.tsx + AssistantEditorScreen.tsx + AssistantMemoryScreen.tsx + AssistantKnowledgeScreen.tsx
        ├── servers/ServerScreens.tsx
        ├── search/GlobalSearchScreen.tsx
        └── embed/EmbedSettingsOverlay.tsx

src/（Web 端改动严格限定在 html[data-embed="mobile"] / embedded，桌面端与普通手机浏览器/PWA 零变化）
├── app/
│   ├── (auth)/layout.tsx                   # 根容器加 data-slot="auth-container"
│   └── globals.css                         # 扩展 html[data-embed="mobile"] 规则覆盖 auth / embed / chat / dialog / share
├── components/
│   ├── layout/InsetHeader.tsx              # embedded 模式改 bg-background border-border/35，保持 min-h-15 (60px)，标题 17px / 副标题 12.5px
│   ├── chat/
│   │   ├── Composer.tsx                    # 加 data-slot="chat-composer" / "composer-toolbar"（整行容器），在推理强度原生分支加 data-active（ModelPicker 保持 iconOnly）
│   │   ├── SearchModePicker.tsx            # 移动端触发按钮加 data-active={active || undefined}
│   │   ├── MessageList.tsx                 # 仅在 embedded && messages.length === 0 静态分支渲染助手徽章欢迎态（桌面/浏览器零变更）
│   │   └── SearchHitNav.tsx                # 加 data-slot="search-hit-nav"
│   ├── share/ShareSelectionBar.tsx         # 加 data-slot="share-selection-bar"
│   └── settings/extensions/ExtensionsScreen.tsx  # 加 data-slot="extensions-tabs"
```

---

## 2. 色彩、对比度与弹窗 Token 契约

### 2.1 根因与校准规则（`generate-presets.mjs` & `PikaThemeProvider.tsx`）

1. **亮色卡片与背景区分**：`surfaceContainerLow` 改为 `--card`（纯净抬升面）。由于部分亮色预设中 `--card` 与 `--background` 的 RGB 欧氏距离在 `7.1–10.8` 之间（如 `graphite` 7.1、`ocean` 8.5、`teal` 8.8），**必须配合全量卡片统一 `1dp` 细描边**（`cardBorder`：亮色 `outlineVariant` 70% 透明混合，暗色 45% 透明混合，`borderWidth: 1` 与 Web `1px` 在各 DPR 下完全一致）才能保证清晰立体感与双端一致。
2. **暗色 `primaryContainer` 区分度**：不再直接复用暗色 `--sidebar-accent`（在 `graphite.dark` 中与 `surfaceContainerHigh` 仅差 Δ6），改为在 `generate-presets.mjs` 中基于 `--primary` 的 OKLCH 坐标派生清晰暗色容器（`L ≈ 0.30, C = min(C_p, 0.09)`，保底距 `surfaceContainerHigh` 明显区分，并配高对比亮前景色 `onPrimaryContainer` ≥ 7:1）。
3. **语义错误容器**：`generate-presets.mjs` 为 7 套预设生成 `errorContainer` / `onErrorContainer`（动态取色 `default` 直接读取 Android `MaterialColors.errorContainer` / `onErrorContainer`），全部错误横幅与覆盖警告均使用该对 Token。
4. **WCAG AA 对比度硬规则**：
   - **选中行全部文字**：`activeWash`（10% 亮色 / 13% 暗色 `primary` 混合底）上的**所有文字（标题、右侧「生成中 / 草稿」状态文案、相对时间、模型上下文长度）统一使用 `colors.onSurface`**（标题 `fontWeight: "600"`；7 套亮色实测对比度 `11.14–14.34`，而 `primary` 文字在 `teal`/`rose`/`ocean` 仅 3.95–4.11，`onSurfaceVariant` 时间文字在 `graphite` 仅 4.27，均不合规）。`colors.primary` 仅用于图标与指示器（尾部 `✓`、生成中 `ActivityIndicator`、活跃图标）。
   - **分组眉标文字**：**禁止给 `onSurfaceVariant` 叠加低透明度**（`0.78` 透明度下全量亮色预设对比度跌至 `3.25–3.51`）；直接使用不透明 `colors.onSurfaceVariant`（实测 `5.02–5.65`，全部合规），字号 `12px` `fontWeight: "600"`。

### 2.2 弹窗与 BottomSheet 彻底去三层叠色
- `PikaThemeProvider.tsx` 派生：
  - `sheetBg`：亮色使用 `surfaceContainerLowest`（纯净近白），暗色使用 `surfaceContainerLow`（干净中性抬升深灰）；
  - `activeWash`：10%（亮）/ 13%（暗）`primary` 半透明混合色（供 RN 行使用）；
  - `activeWashOpaque`：将 `activeWash` 预混合到 `sheetBg` 上的 6 位 `#rrggbb`（专供 Compose `ListItem` `containerColor`）；
  - `cardBorder`：亮色 `outlineVariant` 70% / 暗色 45% 描边色（与 Web 内嵌页保持完全一致）；
  - `topBarBorder`：`outlineVariant` 35% 顶栏底线色（与 Web `border-border/35` 一致）；
  - `rippleColor`：14% `onSurface`（或 `primary`）水波纹色。
- [sheet-layout.tsx](../../../native/mobile/src/features/sheets/sheet-layout.tsx) 的 Compose `ModalBottomSheet` 显式传 `containerColor={colors.sheetBg}` 与 `contentColor={colors.onSurface}`。
- 所有 Sheet 内的 Compose `<ListItem>` 显式传 `colors={{ containerColor: colors.sheetBg, ... }}`（未选中）或 `colors={{ containerColor: colors.activeWashOpaque, contentColor: colors.onSurface, supportingContentColor: colors.onSurface, leadingContentColor: colors.primary, trailingContentColor: colors.primary }}`（选中），根治 Compose `ListItem` 默认 `surface` 白/黑底条与 Sheet 割裂，并保证 `ServerSwitcherSheet` 等含副标题选中项在所有预设下满足 ≥ 4.5:1 对比度。
- `ConfirmDialog` 的 Compose `AlertDialog` 显式传 `colors={{ containerColor: colors.sheetBg, titleContentColor: colors.onSurface, textContentColor: colors.onSurfaceVariant }}`。

### 2.3 动态取色 WebView CSS 同步（`dynamic-tokens.ts`）
`buildDynamicCss` 扩展入参包含 `surfaceContainerLowest`（`MaterialColors` 必有字段，无需兜底），将 `--card` 与 `--popover` 在亮色映射为 `surfaceContainerLowest`、暗色映射为 `surfaceContainerLow`，确保动态取色下的 Web 内嵌卡片与弹窗同样干净抬升。

---

## 3. 无界顶栏、小白条统一与 Kotlin 侧滑 Scrim

### 3.1 小白条统一：零 `PikaWebView.kt` 改动
- 当 Expo App（`data-embed="mobile"`）采用无界 `surface` 顶栏时，聊天页与认证页的顶部状态栏、页面内容与底部小白条全部同为 `colors.surface`。
- 因此 [index.tsx](../../../native/mobile/src/app/index.tsx#L1321)（`auth`）与 [index.tsx](../../../native/mobile/src/app/index.tsx#L1477)（`chat`）只需将 `topInsetColor={colors.surfaceContainer}` 改为 `topInsetColor={colors.surface}`；`PikaWebView.kt` 现有的 `setBackgroundColor(topInsetColor)` 会把上下左右安全区全刷为 `colors.surface`，**无需修改 `PikaWebView.kt` 与 `PikaWebViewModule.kt`**。
- 移动浏览器与 PWA 不带 `data-embed="mobile"`，继续保留 `82783ee` 的 `max-md:bg-sidebar` 顶栏染色；验收时同步更新 `theming.md` 与 `native-expo.md` 记录该分界。

### 3.2 `PikaSwipeDeck.kt`：跟手重绘的压暗景深 Scrim
- 在 `PikaSwipeDeck` 中新增 `private val scrimPaint = Paint().apply { color = Color.BLACK }`：
  - 在 `applyProgress(p: Float)` 中更新 `hub.translationX`、`chat.translationX` 与 `chat.elevation` 后直接调用 `invalidate()`（`applyProgress` 仅在拖动、动画帧、布局与状态变更时触发，静止时零重绘），确保 `drawChild` 随手指跟手刷新遮罩透明度；
  - 重写 `drawChild(canvas, child, drawingTime)`：在 `super.drawChild` 返回后，若 `child === getChildAt(0)` 且 `progress in 0.001f..0.999f`，绘制 `alpha = ((1f - progress) * 0.26f * 255).toInt()` 的黑色半透明遮罩覆盖整个容器区域。

---

## 4. 二级页转场、稳定 ID 与安全返回拦截（`OverlayStackHost.tsx`）

针对退出动画可能误清共享 `backGuardRef` 与 `kind-index` key 冲突的隐患，采用严格隔离设计：

1. **稳定单调 ID 与栈式 `serverOverlayStack`**：
   - `AppShell` 中 `overlayStack` 存储 `WorkspaceOverlayEntry = { id: number; overlay: WorkspaceOverlay; backGuardRef: MutableRefObject<(() => boolean) | null>; embedBackRef: MutableRefObject<(() => boolean) | null> }`（`id = ++overlaySeqRef.current`），React `key` 永远使用 `String(entry.id)`，杜绝同 `kind` 快速切换冲突。
   - `serverOverlay` 由单值 + `returnToList` 标志重构为同类栈 `serverOverlayStack: ServerOverlayEntry[]`（例如 `[list]` → 推入 `form` 变成 `[list, form]` → 返回弹出 `form` 回到 `[list]`，直接从快捷开关打开添加服则为 `[form]`），消除 `returnToList` 并确保从表单退回列表时正确播放**退出动画**而非反向推入。
2. **条目自带独立可变 Ref（零 Map、零代理、各子页零改动）**：
   - 每个 `WorkspaceOverlayEntry` 在 push 创建时自带 `{ current: null }` 的 `backGuardRef` 与 `embedBackRef` 直接传给页面；页面内部照常执行 `backGuardRef.current = ...` 与确认放弃时的 `backGuardRef.current = null`，完全兼容现有 `AssistantEditorScreen` / `SettingsAccountScreen` / `AssistantKnowledgeScreen` / `EmbedSettingsOverlay`。
   - 返回键与顶栏返回**只读取当前活跃栈顶条目**的 `entry.backGuardRef.current` / `entry.embedBackRef.current`。退出动画中的旧层已不在活跃栈顶，180ms 后卸载清理的也只是自己的 ref，绝不会干扰新页。
3. **转场曲线与下层视差**：
   - 新层进入：`translateX: 48dp -> 0`、`opacity: 0 -> 1`（`240ms`，`Easing.bezier(0.2, 0, 0, 1)`）；
   - 下层同步响应：`translateX: 0 -> -16dp`、`scale: 1 -> 0.98`，并在下层之上叠加压暗遮罩 `opacity: 0 -> 0.22`；
   - 顶层退出：保留即将退出的条目 `180ms`（`pointerEvents="none"`），执行反向 `translateX: 0 -> 48dp` + `opacity: 1 -> 0`（与进入相同的 `Easing.bezier(0.2, 0, 0, 1)`）后卸载，同时下层恢复 `translateX: 0`、`scale: 1`、遮罩归 `0`；
   - `dismissOverlays(true)`（切服 / 401 退登 / 通知直跳）立即清空所有活跃与退出中的条目，不延迟卸载，严格满足 `native-expo.md` 的 unmount-before-clear 时序；
   - 检测到 `AccessibilityInfo.isReduceMotionEnabled()` 为 `true` 时，全部退化为 `100ms` 纯透明度淡入淡出（无位移与缩放）。

---

## 5. 原生界面统一规范与高频页细则

### 5.1 统一规范（`tokens.ts` + 基础原语）
- **顶栏基准高度统一 `60dp`**：`WorkspaceHub` 顶栏、`ScreenTopBar` 均采用 `minHeight: 60 + insets.top`（纵向 padding 弹性撑开，适配大字体），标题 `17px fontWeight: "600"`、副标题 `12.5px`，与 Web `InsetHeader`（`min-h-15` = `60px`）像素级对齐。
- **顶栏底线两条规则**：
  - 带 `title` 的 `ScreenTopBar`（全部普通二级页）与聊天页 `InsetHeader`（`embedded`）：统一 `1dp` / `1px` 线宽 + `35%` 极轻底线（`colors.topBarBorder` / `border-border/35`）；
  - 不传 `title` 的 `ScreenTopBar`（`SettingsRootScreen`）与 `WorkspaceHub` 顶栏：无底线（`borderBottomWidth: 0`）。
- **全量卡片统一 `1dp` 描边**：在 `tokens.ts` 提供共享卡片样式（`borderRadius: 18`, `backgroundColor: colors.surfaceContainerLow`, `borderWidth: 1`, `borderColor: colors.cardBorder`），所有设置页、助手页、记忆/知识库、搜索结果卡、服务器列表/表单卡一律复用，与 Web 内嵌页 `1px` + 同透明度描边严格统一。
- **宽屏与大字体**：滚动页内容区统一套 `maxWidth: 640, width: "100%", alignSelf: "center"`；顶栏、助手栏、底栏胶囊全部用 `minHeight` 而非写死 `height`。
- **控件收口**：
  - `PressableRipple.tsx`：全量可点击元素接 `android_ripple`（圆形按钮 `borderless: true`）；
  - `FormField.tsx`：聚焦态 `1.5px colors.primary` 边框，错误态 `colors.error` 边框；
  - `ModalDialog.tsx`：28dp 圆角 + `colors.sheetBg` + 主色胶囊确认按钮 + Ripple 取消按钮，替换 `RenameTopicDialog` 与 `AssistantMemoryScreen` 手绘 `<Modal>`；
  - `M3Switch.tsx`：替换 `ToolsSheet` 中旧版 Holo `RNSwitch`，必须设置 `accessibilityRole="switch"` 与 `accessibilityState={{ checked: value, disabled }}` 保障 TalkBack 完整播报开关状态；
  - `Icons.tsx`：全部手写 SVG 统一 `strokeWidth = 1.85`。

### 5.2 高频页具体改造
- **`WorkspaceHub`**：
  - 顶部栏：`minHeight: 60 + insets.top`，无底线，`colors.surface`；
  - 助手栏：**保持 `minHeight: 52`**（确保 `38dp` 胶囊 + `hitSlop: { top: 5, bottom: 5 }` 达 `48dp` 触控区），右侧 `+` / 网格按钮左侧叠加 `24dp` `GradientFade`（透明 → `colors.surface`）；
  - 话题列表：去掉 20dp 分组卡片，使用 `groupTopicsByTime(topics, now)`（[topic-groups.ts](../../../native/mobile/src/lib/topic-groups.ts)）将最近话题分为「今天 / 昨天 / 更早」三段（空段不渲染），眉标采用不透明 `colors.onSurfaceVariant` `12px 600`；行内移除 `...` 按钮，保留长按触发 `TopicActionSheet`，并补全 `accessibilityActions`（favorite / rename / delete）与 `onAccessibilityAction`；选中行使用左右缩进 `10dp`、`borderRadius: 14`、`colors.activeWash` 底色，行内**全部文字**（标题 `600`、右侧「生成中 / 草稿」状态与相对时间）统一用 `colors.onSurface`（`ActivityIndicator` 等图标仍用 `colors.primary`）；
  - 底部悬浮区：底部 `GradientFade` 贯通到 `insets.bottom`（`colors.surface`），左侧悬浮胶囊（`minHeight: 52`, `paddingVertical: 6`, `backgroundColor: colors.surfaceContainer`, `1px` 淡描边）承载账号/设置，右侧主色 FAB **保留 `fabExpanded` 滚动自动收起/展开**，移除 `fabDraftDot` 与草稿徽章；
  - 骨架屏改 `SkeletonPulse` 无框脉冲行，空态改 `EmptyStateView`。
- **`SettingsRootScreen`**：不传 `title` 的 `ScreenTopBar`（无底线）+ 顶部 `26px` 大标题「设置」+ 统一描边纯净卡片 + `30×30dp` 图标微容器 + 统一右侧 `ChevronRightIcon`。
- **`SettingsSharesScreen`**：每张分享卡收敛为标题/元信息 + 右上角 `⋮` 溢出菜单（打开干净 `BottomSheet` 放「打开 / 切换可见性 / 撤销」），底部仅留状态徽章 + 「复制」「分享」双主按钮。
- **`SettingsGeneralScreen`**：4×2 主题色卡网格严格等高（「动态」小角标内嵌进预览画布左下角），选中边框固定 `borderWidth: 2`（未选中用透明/外细框，零位移），预览图升级为迷你顶栏 + 双气泡；语言单选接入 Ripple + `CheckIcon`。
- **`AllAssistantsScreen`**：移除顶部 `+` 与底部全宽栏，右下角放置与 `WorkspaceHub` 一致的 FAB。
- **`ListSheet`（模型选择器）**：使用 `sheetBg` 单层画布，厂商之间用极淡发丝线与不透明 `onSurfaceVariant` 眉标分隔，选中行用 `activeWash` + `onSurface` 文字（标题 `600`、上下文长度小字同用 `onSurface`）+ 尾部 `primary` `✓`。
- **`ToolsSheet`**：`SubStatus` 加载中改 `SkeletonPulse`，技能与 MCP 开关改 `M3Switch`，Compose `ListItem` 显式传 `containerColor: colors.sheetBg`。
- **`ServerScreens`**：复用 `ScreenTopBar` / `FormField` / `PillButton`；`ServerListScreen` 行内编辑/删除收进单个 `⋮` 触发的 `BottomSheet`；错误卡片改用 `errorContainer` / `onErrorContainer`。
- **`ImagePreviewOverlay`**：顶/底栏改 `GradientFade` + `Animated.Value`（`useNativeDriver: true`）`200ms` 淡入淡出与轻位移。

---

## 6. WebView 内嵌页同步设计（Chat 外围 + 4 Auth 页 + 5 Embed 设置页）

所有 Web 端改造严格收口在 `html[data-embed="mobile"]` 或 `useInstanceMode().embedded` 下，**桌面浏览器、普通手机浏览器、PWA 与桌面壳零变更**：

1. **聊天页外围（零触碰 `MessageList` 滚动/流式逻辑）**：
   - [InsetHeader.tsx](../../../src/components/layout/InsetHeader.tsx)：`embedded` 分支改 `min-h-15 bg-background border-b border-border/35`，标题 `text-[17px]`、副标题 `text-[12.5px]`，与原生 `ScreenTopBar` 完全一致；非 `embedded` 分支（含 `max-md:bg-sidebar`）原封不动。
   - [Composer.tsx](../../../src/components/chat/Composer.tsx) 与 [SearchModePicker.tsx](../../../src/components/chat/SearchModePicker.tsx)：
     - `<form>` 加 `data-slot="chat-composer"`，底部整行工具栏容器（同时包裹左侧工具和右侧 `ImageParamsPicker`/`ChatMap`/发送与停止键）加 `data-slot="composer-toolbar"`；`ModelPicker` 继续保持 `iconOnly`；
     - 不修改 `components/ui/button.tsx`、`ComposerSelectTrigger.tsx`、`ImageParamsPicker.tsx`；仅在移动端实际存在激活态的 **2 处**按钮透传 `data-active={active || undefined}`（`SearchModePicker.tsx` 移动端触发器、`Composer.tsx` 中 `ReasoningEffortSelect` 的 `if (mobile)` 分支）；
     - CSS 拆成两条规则保证开关前后形状完全一致且保留发送/停止实心键：
       - `[data-slot="composer-toolbar"] .group\/button:not(.bg-primary)` 统一施加 `border-radius: 9999px; border-color: transparent;`（工具按钮开/关均保持无框圆形，不变成带框方块）；
       - `[data-slot="composer-toolbar"] .group\/button:not([data-active="true"], .bg-primary)` 仅对非激活按钮设 `background-color: transparent;`，激活按钮保留 `TOGGLE_ACTIVE_CLASS` 的主色轻染底；
     - 在 `globals.css` `html[data-embed="mobile"]` 下，输入框卡片改 `border-radius: 1.5rem`、`background-color: var(--card)`、`border-color: color-mix(in oklab, var(--border) 70%, transparent)`、微阴影 `box-shadow: 0 1px 4px rgb(0 0 0 / 0.04)`（暗色 `rgb(0 0 0 / 0.18)`），并显式补齐 `:focus-within` 规则（`border-color: var(--ring)` + `box-shadow: 0 0 0 2px color-mix(in oklab, var(--ring) 22%, transparent), 0 1px 4px ...`，总向下扩散 ≤ 4px，完全落在 `12px` 底边距内，绝不被小白条边界裁切）。
   - [MessageList.tsx](../../../src/components/chat/MessageList.tsx)：仅在 `if (messages.length === 0)` 静态空分支里，当 `useInstanceMode().embedded` 为 `true` 时渲染居中助手徽章（`assistantIcon`）+ 助手名（`assistantName`）+ `t("empty")`；非 `embedded` 保持原有单行 `<p>{t("empty")}</p>` 零变化。
   - [ShareSelectionBar.tsx](../../../src/components/share/ShareSelectionBar.tsx)（`data-slot="share-selection-bar"`）与 [SearchHitNav.tsx](../../../src/components/chat/SearchHitNav.tsx)（`data-slot="search-hit-nav"`）：在 `html[data-embed="mobile"]` 下补齐圆角胶囊按钮、大号开关与圆药丸浮条样式。
2. **4 个 Auth 内嵌页（`/sign-in`、`/sign-up`、`/setup`、`/two-factor`）**：
   - [src/app/(auth)/layout.tsx](../../../src/app/(auth)/layout.tsx) 根容器加 `data-slot="auth-container"`。
   - `globals.css` `html[data-embed="mobile"]` 控件作用域扩展为 `:is([data-slot="page-container"], [data-slot="auth-container"], [data-slot="share-selection-bar"], [data-slot="dialog-content"], [data-slot="alert-dialog-content"])`，补充认证页 `padding-top: 3.5rem` 留白（避开原生右上角「切换服务器」药丸）及 `#twoFactorCode` 居中大号等宽字距输入。
3. **5 个 Embed 设置页（`providers` + `[configId]`、`extensions`、`search`、`files`、`users`）与 Web 弹窗**：
   - 删除 `globals.css` 末尾的 `html[data-embed="mobile"][data-theme]:not(.dark) { --card: var(--sidebar); }`，为 `[data-slot="settings-card"]` 与 `[data-slot="provider-list"]` 统一加 `1px solid color-mix(in oklab, var(--border) 70%, transparent)`（暗色 `45%`）轻描边，与原生设置卡片一致；
   - Web `[data-slot="dialog-content"]` / `[data-slot="alert-dialog-content"]` 统一为 `border-radius: 1.75rem`（28px）+ `background-color: var(--popover)` 干净抬升面；
   - `ExtensionsScreen.tsx` 顶部 Tab 栏加 `data-slot="extensions-tabs"`，在移动端呈现圆角分段胶囊样式。

---

## 7. 风险、兼容性与回滚策略

- **零协议破坏**：不改动任何服务端 API、数据库 Schema、Cookie 协议或 `PikaNative` JS-Kotlin 桥接签名；`MOBILE_API_VERSION` 保持 `1`。
- **零非移动端回归**：桌面浏览器、普通手机浏览器/PWA（保留 `82783ee` 顶栏色带）与桌面壳完全不受影响。
- **性能与并发安全**：`OverlayStackHost` 用稳定 ID 与条目自带独立 ref 彻底消除退出动画竞态；`PikaSwipeDeck` 在 `applyProgress` 中调用 `invalidate()` 驱动跟手重绘；所有 RN 动画使用 `useNativeDriver: true`。
- **回滚点**：按 `implement.md` 阶段 A–E 分步验证，每阶段保持可独立编译测试；Kotlin 侧仅涉 `PikaSwipeDeck.kt` 一处绘制增强，随时可独立回滚。
