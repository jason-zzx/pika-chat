# Expo 移动端样式打磨与全量内嵌页视觉同步

## Goal

在已完成 Expo Android 迁移的基础上，系统提升移动端（原生界面 + WebView 内嵌界面）的视觉层次、交互质感与整体一致性：校准明暗 8 套主题与弹窗配色、重构话题主工作区为无框流式布局、统一无界顶栏与底部手势小白条、补齐原生转场动效与 Android Ripple 反馈、统一零散控件，并同步打磨聊天页外围与全部 WebView 内嵌页（含此前遗漏的 4 个认证页与 5 个设置页），同时不触碰聊天消息列表核心渲染与滚动逻辑，不改变桌面端与普通手机浏览器/PWA 视觉。

## Requirements

### R1 · 色彩阶梯、主题预设与弹窗配色净化
- 修复 7 套命名预设（`paper` / `graphite` / `ocean` / `forest` / `rose` / `violet` / `teal`）与动态取色（`default`）的色彩层次与无障碍对比度：
  - 暗色模式下选中态容器（`primaryContainer`）与未选中容器（`surfaceContainerHigh`）保持清晰视觉区分（解决 `graphite.dark` 等主题选中胶囊几乎隐形的问题）。
  - 亮色模式下分组卡片（`surfaceContainerLow`）采用纯净抬升面（`--card`），全量原生卡片与 Web 内嵌卡片统一配以清晰细描边，在所有亮色预设下与页面背景（`surface`）拉开清晰层次。
  - 补齐 `errorContainer` / `onErrorContainer` 语义错误容器，用于全部错误提示条与覆盖警告，替代在普通灰底上直接叠红字的做法。
  - **WCAG AA 对比度硬约束（≥ 4.5:1）**：
    - 选中行（话题行、模型选择行、Sheet 单选行）内的**全部文字**（包括标题、右侧「生成中 / 草稿」状态文案、相对时间与上下文长度小字）必须统一使用高对比 `onSurface`（标题 `600` 字重）；`primary` 仅用于勾选图标 `✓`、状态图标/加载指示器，禁止在 `10% primary` 浅底上渲染 `primary` 或 `onSurfaceVariant` 文本（否则在 `teal`/`rose`/`ocean`/`graphite` 亮色下会跌破 4.5:1）。
    - 所有列表与设置分组眉标必须使用 100% 不透明的 `onSurfaceVariant`（禁止叠加额外低透明度导致对比度跌破 4.5:1）。
- 彻底重构所有原生 BottomSheet 与 Dialog（以及 Web 内嵌 Dialog / AlertDialog）的配色：
  - 弹窗底层统一为纯净抬升面（亮色纯白/微暖白、暗色干净中性深灰），不再使用 `--sidebar` 等高染色背景做弹窗底。
  - 弹窗选项直接铺在弹窗画布上，消除「染色底 + 白/黑选项条 + 深主题色选中块」的三层叠色观感。
  - 弹窗内选中项改为克制的低饱和主色轻染（约 10% 亮色 / 13% 暗色）+ `onSurface` 加粗文字 + 尾部主色勾选图标 `✓`。

### R2 · 话题主工作区（`WorkspaceHub`）去卡片化与现代布局
- 去掉外层 20dp 分组圆角卡片，改为无框流式列表，让话题直接落在干净的 `surface` 画布上。
- 按「收藏 / 今天 / 昨天 / 更早」时间轴自然分段（收藏仍支持折叠与展开，箭头平滑旋转）；选中话题采用带左右留白的内缩圆角轻染高亮（`onSurface` 加粗标题）。
- **移除每行右侧常驻 `...` 图标**：通过长按打开话题操作菜单，并为话题行补全无障碍操作（`accessibilityActions`：收藏 / 重命名 / 删除）保障 TalkBack 完整可达。
- 顶部助手横向胶囊栏保持 ≥ `52dp` 容器高度（确保 `38dp` 胶囊 + `hitSlop` 完整满足 ≥ `48dp` 触控热区规范），右侧增加平滑渐隐遮罩替代生硬竖线截断。
- 底部去掉硬切三明治横条，升级为底部柔和渐隐 + 紧凑悬浮胶囊底栏（账号 / 设置，使用 `minHeight: 52` 兼容大字体）+ 右侧唯一高纯度主色 FAB（新对话，**保留现有滚动自动收起/展开行为**）。
- **明确不做**：FAB 上不叠加草稿圆点或「草稿」文字微标（保持干净克制）。
- 骨架屏升级为柔和呼吸脉冲动画；空状态升级为带轻量图标徽章与引导文案的空态视图。

### R3 · 无界顶栏、底部手势小白条统一与预设辨识度
- **移动端 App（`data-embed="mobile"`）采用无界同画布顶栏**：
  - 聊天页顶栏、认证页顶部、原生设置顶栏与话题页顶栏均统一以 `surface` 为底色（**手机浏览器与 PWA 不带 `data-embed="mobile"`，继续保留提交 `82783ee` 的 `max-md:bg-sidebar` 顶栏染色，零回归**）。
  - 顶栏底线严格收口为两条规则：二级页与聊天页顶栏使用极轻 `35%` 发丝底线；大标题根页（`WorkspaceHub`、`SettingsRootScreen`）无底线。
  - 话题页、聊天页、认证页与所有设置页的顶部状态栏和底部手势小白条底色全部统一为 `surface`，彻底根治聊天页底部小白条露出顶栏色带的断层问题，左右侧滑切换时顶部/底部均无色带跳变。
  - 亮色预设的主题辨识度通过消息气泡（`--bubble`）、助手选中胶囊（`primaryContainer`）、Hub 悬浮底栏胶囊（`surfaceContainer` 轻染）、主按钮（`primary`）、聊天图标着色（`text-icon`）与外观色卡网格保留；实施后同步更新 `theming.md` 与 `native-expo.md` 记录这一移动端 App 约定。

### R4 · 转场动效、Android 原生触控反馈与手势景深
- 为二级页覆盖层栈（搜索、设置及子页、全部助手、助手编辑、记忆/知识库、嵌入设置页、服务器管理页）补齐平滑进出场转场动画：
  - 新页从右侧推入淡入，下层页面同步轻微左移微缩并叠加渐进压暗遮罩；退出时平滑反向收回，且退出动画期间不破坏新页的返回拦截（如未保存确认、2FA 备用码确认）。
  - 严格遵守系统「减少动态效果（Reduce Motion）」设置（退化为纯短时淡入淡出）。
- 全量原生可点击列表行、胶囊与图标按钮从 iOS 式 `opacity` 反馈升级为 Android 原生 Ripple 水波纹反馈（圆按钮使用无界涟漪，卡片/列表行使用裁剪边界涟漪）。
- `PikaSwipeDeck` 左右侧滑切换聊天页与话题页时，为下层话题页增加跟手重绘的渐进压暗景深遮罩（Dim Scrim）。
- `ImagePreviewOverlay` 顶栏与底栏改用柔和线性渐变遮罩替代硬边半透明色块，并补充点击显隐的淡入/淡出与轻位移过渡。
- 折叠区块（收藏分组、助手高级参数）补充平滑展开/收起与箭头旋转过渡；`ToolsSheet` 子页加载中以规范骨架加载态替代纯省略号 `"…"`。

### R5 · 原生控件体系统一与高频页精修
- 统一原生基础控件：
  - 将 RN 手绘弹窗（重命名话题、编辑记忆）统一对齐 M3 28dp 干净弹窗圆角、标题排版、输入框与按钮按压态。
  - 统一开关与单选控件外观（替换 `ToolsSheet` 中旧版 Android Holo 风格的 `RNSwitch`，统一 `SettingsGeneralScreen` 语言单选视觉）。
  - 抽离统一表单输入框组件，为全部表单输入框补齐获焦态主色边框高亮与错误态样式。
  - 统一 `PillButton` 与 `ScreenTopBar`，清理 `ServerScreens` 等处重复手写的私有 `TopBar` 与零散按钮样式。
  - 统一全部原生分组卡片与 Web 内嵌卡片的描边规格（统一 `1dp` / `1px` 线宽，亮色 `70%` / 暗色 `45%` 同透明度），不再只在个别页面加描边，也消除原生与网页线宽不一致。
- 高频原生页面精修：
  - `SettingsRootScreen`：无底线通透顶栏 + 页首大标题排版 + 纯净带轻描边分组卡片 + 图标微容器 + 统一右侧导航箭头 `>`。
  - `SettingsSharesScreen`：将每张分享卡片底部的 5 个折行描边按钮收敛为主操作（复制 / 分享）+ 右上角 `⋮` 溢出菜单（打开 / 切换可见性 / 撤销）。
  - `SettingsGeneralScreen`：4×2 主题色卡网格严格等高（「动态」徽章内嵌进预览画布内部）、消除选中边框宽度跳变引起的位移、升级迷你界面缩略图预览。
  - `AllAssistantsScreen`：移除顶栏 `+` 与底部全宽「新建助手」栏的重复入口，统一采用与 `WorkspaceHub` 一致的 FAB。
  - `ListSheet`（模型选择器）：单层干净弹窗底 + 极轻发丝线厂商分组 + 轻染选中态（`onSurface` 加粗文字）+ 尾部主色 `✓`。
  - `ServerListScreen`：行内编辑/删除收进单个溢出菜单避免误触，并统一使用 `ScreenTopBar`。

### R6 · 聊天页外围高级感打磨（不动消息列表逻辑，仅移动端生效）
- **严格约束**：不修改聊天消息列表（`MessageList`）的流式渲染、滚动吸底、虚拟/分批展示、消息操作与 Markdown 渲染逻辑；所有聊天页视觉改动仅作用于移动端 `data-embed="mobile"`，桌面端与普通浏览器零改动。
- 优化聊天页外围 4 处：
  - `InsetHeader`：`embedded` 模式下改通透 `surface` 底 + `35%` 极轻底线，高度 `60px`（`min-h-15`）、标题 `17px`、副标题 `12.5px`，与原生 `ScreenTopBar` 像素级对齐。
  - `Composer`：移动端容器升级为 `24px` 柔和悬浮胶囊，工具栏非激活按钮去框改为圆形透明图标（激活态保留 10% 主色轻染），发送键保持唯一主色实心圆，且**保留聚焦态（`:focus-within`）边框与紧贴轻环**。
    - **模型按钮约束**：选中模型仍保持 `iconOnly`（仅显示图标，不显示模型名称文本）。
    - **阴影裁切约束**：输入框常态与聚焦态阴影均须紧贴轮廓且向下扩散极小（总扩散 ≤ 5px，完全落在 `12px` 底部内边距内），绝不触碰或被底部小白条安全区边界裁切产生假分层。
  - 空白新对话态（仅 `embedded` 且 `messages.length === 0` 的静态空分支）：展示居中助手徽章、助手名称与引导副文案，不涉及滚动状态机，不影响桌面/浏览器端。
  - 辅助浮层同步：`ShareSelectionBar` 按钮与开关纳入移动端圆角胶囊风格，`SearchHitNav` 调整为圆润悬浮药丸。

### R7 · 全量 WebView 内嵌页同步（补齐 4 个漏改认证页 + 同步 5 个设置页）
- **补齐此前漏改的 4 个 Auth 内嵌页**（`/sign-in`、`/sign-up`、`/setup`、`/two-factor`）：
  - 统一纳入 `html[data-embed="mobile"]` M3 控件样式：48dp 圆角输入框、全宽胶囊主按钮、统一错误提示样式、合理顶部留白（避免与原生右上角「切换服务器」药丸碰撞），以及 `/two-factor` 居中大号等宽字距验证码输入。
- **同步更新全部 5 个 Embed 设置页及详情子页**（`/settings/providers`、`/settings/providers/[configId]`、`/settings/extensions`、`search`、`files`、`users`）：
  - 移除亮色预设下将卡片强行染成 `--sidebar` 的旧覆写，恢复纯净抬升卡片 + 统一轻描边，与原生设置页保持一致。
  - 优化 `ExtensionsScreen`（Skills / MCP）顶部 Tab 栏与 `Files` 分类筛选胶囊的移动端手感。
  - 同步 Web 侧 `Dialog` / `AlertDialog` 为干净抬升底色 + 28dp 圆角 + 克制按钮层级。

### R8 · 接缝一致性、Design Tokens 与自适应
- **顶栏高度严格统一**：原生 `WorkspaceHub` 顶栏、原生 `ScreenTopBar` 与 Web `InsetHeader` 三者统一为 `60dp` 基准高度（均用 `minHeight` 兼容大字体），消除切换跳动。
- 统一 [Icons.tsx](../../../native/mobile/src/components/Icons.tsx) 全部手写 SVG 图标的线宽（统一为 `1.85`）。
- 抽离轻量移动端 Design Tokens 文件集中管理圆角、间距、卡片描边与内容最大宽度，消除分散魔数。
- 系统大字体适配：原生顶栏、助手栏、悬浮底栏胶囊与二级页底栏均改用 `minHeight` 与弹性内边距，避免 `fontScale > 1.2` 时文字裁切。
- 宽屏/横屏/平板适配：设置页、表单页与列表页内容区施加合理最大宽度居中约束，避免超宽拉伸。

## Constraints & Non-Goals

- **严禁破坏非移动端平台**：所有 Web 端样式调整必须严格限定在 `html[data-embed="mobile"]` / `embedded` 作用域下，不得影响桌面浏览器、普通手机浏览器/PWA（保留 `82783ee` 的 `max-md:bg-sidebar`）、Tauri 桌面端或破坏 `pnpm check:themes`。
- **严禁触碰消息区核心逻辑**：不修改 `MessageList` 的 pin/reserve 滚动机、消息 memo/key 策略、`MessageItem`、`Markdown` 插件体系。
- **严禁引入不必要的第三方原生依赖**：复用已有 `react-native-svg`、RN `Animated`、`@expo/ui/jetpack-compose` 与现有 Kotlin 模块。
- **外部浏览器打开的 `/s/[id]` 分享落地页**：不在 `data-embed="mobile"` 范围内，本次不改。

## Acceptance Criteria

- [x] 7 套命名预设与 `default` 动态取色在亮/暗模式下通过单测校验：暗色 `primaryContainer` 与 `surfaceContainerHigh` 区分清晰、全部选中行文字（含状态/时间/上下文小字）与分组眉标达到 WCAG AA ≥ 4.5:1、全量卡片具备一致 `1dp` 描边层次、错误容器使用 `errorContainer` / `onErrorContainer`；`generate-presets.test.mjs`、`dynamic-tokens.test.ts` 与 `pnpm check:themes` 通过。
- [x] 所有原生 BottomSheet / Dialog 与 Web 内嵌 Dialog 均呈现纯净单一抬升底色（无「染色底 + 白/黑条 + 深色块」三层叠色），选中项为低饱和轻染 + `onSurface` 加粗文字 + 主色 `✓`。
- [x] `WorkspaceHub` 为无框流式话题列表（含收藏与今天/昨天/更早分组、移除行内 `...` 并补齐 `accessibilityActions`、内缩选中态、`minHeight: 52` 渐隐助手栏、`minHeight: 52` 悬浮底栏 + 保留滚动收起/展开的干净主色 FAB 无草稿微标、脉冲骨架屏与引导空态）。
- [x] 聊天页、话题页、设置页与登录页顶部状态栏与底部小白条均无缝融合 `surface`，无色带断层，且三处顶栏基准高度严格对齐 `60dp`；聊天输入框常态与 `:focus-within` 聚焦态阴影均不被小白条边界裁切。
- [x] 聊天页消息列表核心逻辑零改动且桌面/普通浏览器端零变化；移动端顶栏通透对齐、空对话态有助手欢迎视图、输入框为柔和胶囊 + 无框工具图标（模型按钮保持 `iconOnly`、激活态通过 `data-active` 精准区分）、`ShareSelectionBar` 与 `SearchHitNav` 风格统一。
- [x] 二级页进出场均有平滑转场（含下层左移微缩 + 遮罩、遵循 Reduce Motion），且快速推入/退出不破坏返回拦截与 React key；全量原生交互具备 Android Ripple，`PikaSwipeDeck` 侧滑遮罩跟手重绘，`ImagePreviewOverlay` 具备渐变遮罩与显隐过渡。
- [x] 4 个 Auth 内嵌页（`/sign-in`、`/sign-up`、`/setup`、`/two-factor`）与 5 个 Settings 内嵌页（`providers`、`extensions`、`search`、`files`、`users`）均与原生页面视觉统一，无双顶栏或桌面小号表单割裂感。
- [x] 原生控件与高频页完成统一与精修，大字体（≥1.3×）与横屏/宽屏下无裁切与异常拉伸。
- [x] 根项目 `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm check:themes`、`native/mobile` `pnpm typecheck` / `pnpm test`、Kotlin JUnit 与 Android Debug 构建通过；按精简抽样矩阵（`default` 动态亮/暗、`graphite` 暗色、`teal` 亮色）完成真机/模拟器验收并同步更新 `theming.md` 与 `native-expo.md`。
