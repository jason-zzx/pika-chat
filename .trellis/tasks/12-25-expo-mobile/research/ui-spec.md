# Pika Chat Android（Expo）UI 设计规范

> 任务归属：`12-25-expo-mobile`（总任务规划产物）
> 目标平台：Android（Expo SDK 58 + React Native 0.88 + `@expo/ui` Jetpack Compose + 自研 Kotlin WebView 模块）
> 配套参考原型：[ui-prototype.html](./ui-prototype.html)（前期视觉与主布局交互参考；具体契约与细节以本文档为准）

---

## 1. 设计核心与视觉定位

### 1.1 设计基调
- **视觉语言**：**现代 Material 3 柔和分层（Tonal Surfaces）**。顺应 Android 15/16 与 `@expo/ui` Jetpack Compose 原生特性，通过细腻的表面明度梯度（`surface` → `surfaceContainerLow` → `surfaceContainer` → `surfaceContainerHigh`）建立清晰的信息层次，尽量少用 1px 硬边框，采用温润圆角与舒展留白。
- **品牌锚点**：延续 Pika Chat 标志性森林鼠尾草绿（`#35564A`）与暖奶白（`#F6E4C8`）的克制、沉静气质（[icon.svg](../../../../src/app/icon.svg)），不堆叠花哨渐变或过度装饰动效。
- **标志性体验（Signature Moment）**：**零接缝全屏工作区侧滑**。主屏为常驻 WebView 聊天页（按「通知直达 > 30 分钟内原话题 > 新对话」进入）；点击左上角按钮或在聊天正文非屏幕边缘处右滑，平滑拉开占满全屏的原生工作区（Workspace Hub）。原生页与聊天页共用同一套色调体系，滑动切换时不卸载 WebView、不闪屏、无色差断层。

### 1.2 核心 UX 铁律
1. **单源真值**：聊天页主体（消息渲染、Markdown/代码/公式/工具卡片、输入框核心编辑、斜杠 `/` 补全）留在常驻 WebView；所有原生弹层由 Web 下发结构化数据驱动，不把业务能力规则复制两份。
2. **工具栏交互一致（方案 C）**：聊天输入框底部的全部工具栏弹窗（模型、附件、工具总面板、推理强度、生图参数、对话大纲）以及图片查看器，**100% 走原生 Material 3 Bottom Sheet / 全屏预览器**，同一排按钮绝不混出 WebView 小浮层；输入框内不再显示助手选择器（由全屏导航页顶部助手栏统一切换），模型按钮仅显示图标（与 Web `Composer.tsx` `iconOnly` 保持一致）。
3. **图标纪律**：所有导航、操作、状态、设置项必须使用一致风格的矢量图标（Material Symbols Rounded / Lucide 等 24dp、1.75–2dp 线宽）；**严禁使用 Emoji 充当结构图标**（Emoji 仅作为用户自定义的「助手头像」数据内容出现）。
4. **触控与安全区底线**：Android 所有可点击控件热区 ≥ `48×48dp`（图标视觉 `20–24dp`，用内边距撑满）；全应用 Edge-to-Edge，所有固定顶栏/底栏/FAB/Sheet 均正确处理 `statusBars`、`navigationBars` 与 `ime` 安全区。

---

## 2. 色彩与 7+1 主题系统契约

Pika Chat 共有 `default` + 7 套命名主题（`paper` 暖纸、`graphite` 石墨、`ocean` 深海、`forest` 森林、`rose` 玫瑰、`violet` 紫罗兰、`teal` 湖青，见 [theme-tokens.css](../../../../src/app/theme-tokens.css) 与 [theme.ts](../../../../src/lib/theme.ts)）。

### 2.1 两种取色模式

| 当前主题预设 | 原生界面（`@expo/ui` `Host`） | 聊天页 WebView |
|---|---|---|
| **`default`（默认）** | Android 12+ 自动启用系统 **Material You 动态取色**（Android 11 及以下回退中性默认色板） | 壳通过 `useMaterialColors()` 读取系统动态色板，经 bridge 注入网页 `:root` / `.dark` CSS 变量覆盖，使聊天页完整融入柔和动态色 |
| **其余 7 套预设** | 关闭系统动态色，使用 `prebuild` 脚本从 [theme-tokens.css](../../../../src/app/theme-tokens.css) 将 `oklch` 转换为十六进制生成的原生预设色板写入 `Host` 的 `colorOverrides`（gitignored，未知预设回退 `default`） | 沿用现有 `<html data-theme="<preset>">` 的 [theme-tokens.css](../../../../src/app/theme-tokens.css) 原生定义 |

### 2.2 `default` 主题：Android Material You → WebView CSS 变量映射表

为保证浅色/深色与任意壁纸色相下的 WCAG 对比度（正文 ≥ 4.5:1、次要元素 ≥ 3:1），**所有前景色严格使用 M3 成对的 `on*` 角色**，不自行计算亮度：

| WebView CSS 变量 | Android M3 ColorScheme 角色 | 视觉用途 |
|---|---|---|
| `--background` | `surface` | 聊天消息流主画布 |
| `--foreground` | `onSurface` | 主正文、标题 |
| `--card` / `--popover` | `surfaceContainerLow` | 卡片、工具调用块、引用块底色 |
| `--card-foreground` / `--popover-foreground` | `onSurface` | 卡片内正文 |
| `--sidebar` | `surfaceContainer` | 嵌入态聊天顶栏（`InsetHeader`）与状态栏融合带 |
| `--sidebar-foreground` | `onSurface` | 顶栏标题与图标 |
| `--sidebar-accent` | `secondaryContainer` | 顶栏按钮按压态 / 临时对话激活态 |
| `--sidebar-accent-foreground` | `onSecondaryContainer` | 激活态图标与文字 |
| `--sidebar-border` | `outlineVariant`（可加 55% 透明度） | 顶栏与画布微弱分隔 |
| `--bubble` | `surfaceContainerHigh` | 用户发送的消息气泡底色 |
| `--secondary` / `--muted` / `--accent` | `surfaceContainerHigh` | 输入框容器底色、次级按钮、代码块头 |
| `--secondary-foreground` / `--accent-foreground` | `onSurfaceVariant` / `onSurface` | 次级标签、按钮文字 |
| `--muted-foreground` | `onSurfaceVariant` | 时间戳、副标题、占位符（对比度 ≥ 4.5:1） |
| `--primary` | `primary` | 发送按钮、高亮选中、链接强调 |
| `--primary-foreground` | `onPrimary` | 发送按钮图标、主按钮文字 |
| `--border` / `--input` | `outlineVariant` | 输入框微描边、表格线 |
| `--ring` | `primary` | 聚焦态描边 |
| `--destructive` | `error` | 错误提示、删除操作 |

> 说明：切出 `default` 切到任意 7 套预设时，壳立即清除注入的动态变量覆盖，交回 `theme-tokens.css` 的 `[data-theme='…']` 声明；系统栏（状态栏 & 导航栏）图标深浅色按当前 resolved `light`/`dark` 同步。

### 2.3 7 套预设主题：WebView Token → 原生 M3 `Host` `colorOverrides` 映射表

| `@expo/ui` M3 角色 | 来源 Token（来自 `theme-tokens.css` / 页面上报） |
|---|---|
| `background` / `surface` | `--background` |
| `surfaceContainerLowest` | `--card` |
| `surfaceContainerLow` | `--sidebar`（浅色） / `--card`（深色） |
| `surfaceContainer` | `--sidebar` |
| `surfaceContainerHigh` | `--secondary` / `--bubble` |
| `surfaceContainerHighest` | `--sidebar-accent` |
| `primary` | `--primary` |
| `onPrimary` | `--primary-foreground` |
| `primaryContainer` | `--sidebar-accent`（含预设色相的高对比容器） |
| `onPrimaryContainer` | `--sidebar-accent-foreground` |
| `secondaryContainer` | `--accent` |
| `onSecondaryContainer` | `--accent-foreground` |
| `onSurface` | `--foreground` |
| `onSurfaceVariant` | `--muted-foreground` |
| `outline` | `--input` |
| `outlineVariant` | `--border` |
| `error` | `--destructive` |

---

## 3. 排版、间距、圆角与动效规范

### 3.1 字体与字阶（Android 系统无衬线 + 等宽）
- **字体族**：正文采用系统默认 `Roboto / Noto Sans SC`，版本号、模型 ID、代码片段与时间数字启用等宽或 `tabular-nums`。
- **字阶（M3 对应）**：
  - `Title Large`：`20sp / 28sp / 600`（一级页面标题：设置、搜索空态主标题）
  - `Title Medium`：`17sp / 24sp / 600`（顶栏主标题、Bottom Sheet 标题、分组卡片主标）
  - `Title Small`：`14sp / 20sp / 600`（助手胶囊文字、分组小标题如「收藏」「最近话题」）
  - `Body Large`：`16sp / 24sp / 400`（话题行标题、设置行主标题、搜索输入框）
  - `Body Medium`：`14sp / 20sp / 400`（设置项说明、搜索片段、服务器地址）
  - `Label Medium`：`12sp / 16sp / 500`（聊天顶栏副标题、话题时间、能力徽章、角色标签）

### 3.2 间距与圆角（4 / 8dp 节奏）
- 页面左右安全边距：`16dp`
- 分组卡片间距：`12dp`（卡片内列表行左右 `16dp`，上下最小行高 `56dp`）
- 列表项内图标与文字间距：`12dp`
- 圆角体系：
  - 分组设置卡片 / 话题分组容器：`20dp`（单行独立卡片 `16dp`）
  - 助手胶囊 / 搜索框 / 服务器切换胶囊：`999dp`（全圆角）
  - Bottom Sheet 顶部圆角：`28dp`（带顶部 `32×4dp` 居中 Drag Handle）
  - 新对话 FAB：`16dp`（Extended FAB 高度 `56dp`）
  - 主题色卡预览项：`16dp`

### 3.3 动效与手势规范
- **聊天页 ↔ 全屏原生导航页（双向跟手侧滑）**：
  - 交互跟手拖拽 + M3 Emphasized 缓动（入场 `280ms cubic-bezier(0.2, 0, 0, 1)`，退出 `220ms`）。
  - 聊天页向右滑出时带有极克制的视差位移（导航页从 **`-20%` 滑至 `0%`**，聊天页从 `0%` 滑至 `100%` 并带柔和阴影边界），减少眩晕感。
  - **聊天页 → 导航页（右滑网页确认式防误触）**：起始 X > `32dp`（避开系统返回手势区）；原生默认不拦截本次水平手势，由网页注入的被动捕获 `touchstart` 监听确认同时满足 4 项条件后才发信号允许原生接管：① 无可向左横滚祖先（`overflow-x: auto|scroll` 且 `scrollWidth > clientWidth + 1` 且 `scrollLeft > 0`）、② 无 `touch-action: none/pan-x` 交互画布（如 Mermaid 拖拽图）、③ 无页面浮层/分享多选态（直接读注入脚本本地缓存的最近一次 `navigation.setCanGoBack` 布尔值）、④ 无激活文本选区（防长按选字后横向拖选误触）。
  - **导航页 → 聊天页（左滑跟手返回）**：在导航页主体区域（话题列表/顶栏/底栏）向左拖动时，实时跟手把聊天页从右侧拉回覆盖屏幕；触摸落在顶部横向滚动的「助手胶囊栏」时优先交给助手栏横向滚动，不误触发返回聊天。
  - 开启系统「移除动画 / 减弱动态效果」时，侧滑与 Sheet 切换退化为快速淡入淡出（`120ms`）。
- **Bottom Sheet 内部下钻动画（复合工具面板 / 二级子视图）**：
  - 凡在同一个 Bottom Sheet 内进行层级切换（如 `工具主面板 ↔ 联网搜索 / 技能 / MCP 列表 ↔ 单个 MCP 服务器工具`），实现**方向性横向滑动 + 淡入淡出 + 高度平滑变形**：
    - 进入子级（forward）：新视图从 `+24% → 0%` 滑入并 `0 → 1` 淡入，旧视图向 `0% → -16%` 滑出并淡出（`220ms` M3 Emphasized）；
    - 返回上级（back）：反向 `-24% → 0%` 滑入、旧视图向 `+16%` 滑出（`200ms`）；
    - 实现方案锁定为 **`@expo/ui` 的 `AnimatedVisibility` + `animateContentSize`**（弹层内容为 Compose 组件，`react-native-reanimated` 无法直接驱动）；
    - 开启系统「减弱动态效果」时仅做 `120ms` 淡入淡出。
- **Android 系统返回键优先级（严格顺序，遵循系统 IME 与独立窗口机制）**：
  1. **收起软键盘**（Android IME 始终最先拦截，如模型搜索框聚焦时第一次返回先收键盘）；
  2. **原生弹层 / 图片预览**：Compose `ModalBottomSheet` 位于独立窗口，内部下钻返回由 `@expo/ui` Compose `BackHandler` 退回主视图，主视图由原生 dismiss 关闭；全屏图片预览器直接关闭；
  3. 若在全屏原生二级页（**细分设置**、添加/编辑服务器、助手编辑/记忆/知识库、嵌入 WebView 设置页）→ 若嵌入页内存在子路由（如服务商详情）或认证子页（注册/2FA），先走页内返回上一级，否则关闭二级页返回上一原生页；
  4. 若在全屏原生一级子页（**设置页**、全局搜索页、服务器管理页）→ 返回**全屏原生导航页**；
  5. 若在**全屏原生导航页** → 滑回**聊天页**；
  6. 若在**聊天页**且网页通过 `navigation.setCanGoBack(true)` 上报存在页内浮层（如斜杠菜单、分享多选态）→ 调 `onBack` 关闭浮层；
  7. 若在**聊天页**且无任何浮层 → **交回系统退出回到桌面**。
  > 核心页面链：**`细分设置 → 设置页 → 导航页 → 聊天页 → 退出回到桌面`**（未连接服务器或服务端缺少 `mobileApi` 拦截页时，根状态直接退回桌面）。

---

## 4. 逐屏 UI 规格

### 4.1 主屏：聊天页（常驻 WebView · 嵌入模式）
- **冷启动落点优先级**：点击通知携带的 `(serverId, path)` > 距离上次退到后台 **≤ 30 分钟**且存在最后活跃的非临时话题（已删话题由服务端自动重定向到新对话）> 当前/上次助手的新对话草稿 `/assistant/<assistantId>`（[ChatView.tsx](../../../../src/components/chat/ChatView.tsx#L530-L531) 天然不显示 `AssistantPicker`）。
- **顶栏对齐规格（方案 A — WebView 绘制 `InsetHeader` 对齐原生 M3）**：
  - 高度固定 **`60dp`**（叠加顶部 `env(safe-area-inset-top)`，背景与顶部安全区统一涂 `var(--sidebar)`，无硬线条断层）。
  - 左侧按钮：`48×48dp` 热区，菜单图标（3 横线 / 工作区图标），点击调用 `pikaNative.mobile.openHub()` 滑出全屏原生导航页。
  - 中间标题区：主标题 `17px / 600` 单行截断（新对话显示「新话题」或临时对话标题，已有话题显示话题标题），副标题 `12px` 显示当前模型与服务商（`${modelId} · ${configName}`，沿用 `ChatView.tsx:538`）。
  - 右侧操作区：保持现有「临时对话」开关 / 「进入分享选择」 / 「新对话」按钮，视觉统一为 `48×48dp` 圆形按压热区。
- **输入框与工具栏**：
  - 输入框主体和 `/` 斜杠补全保留在 WebView。
  - **不再展示助手选择器**（`AssistantPicker` 在移动端嵌入态隐藏，统一在全屏导航页切换助手）。
  - **模型选择按钮仅显示模型/服务商图标**（`iconOnly`，不展示文字名称，释放移动端输入工具栏横向空间；模型全称已在顶栏副标题及弹层中呈现）。
  - 工具栏全部弹窗按钮点击后改调 `pikaNative.mobile` 唤起原生 Bottom Sheet（详见第 5 节）。
- **图片点击**：消息区内点击任意图片，调用 `pikaNative.mobile.previewImage(...)` 唤起原生单图全屏预览器。

### 4.2 全屏原生导航页（Workspace Hub）
> 占满 100% 屏幕，无底部 Tab，单页一体高速工作区。

```
┌─────────────────────────────────────────┐
│ [ 🐻 Home Lab ▾ ]        [ 🔍 ]  [ ❯ ]  │  ← 顶栏 (60dp, surface)
├─────────────────────────────────────────┤
│ (💬 默认助手) (💻 代码) (✍️ 写作) [ + ] │  ← 横向助手胶囊条 (52dp)
├─────────────────────────────────────────┤
│  ★ 收藏                             ▾   │
│  ┌───────────────────────────────────┐  │
│  │ Expo 迁移方案与原生模块拆解  2m ⋯ │  │  ← 柔和分层卡片 (surfaceContainerLow)
│  │ Tauri 桌面发布检查清单       1d ⋯ │  │     正在生成的话题显示脉冲蓝/主色点
│  └───────────────────────────────────┘  │
│                                         │
│  最近话题                               │
│  ┌───────────────────────────────────┐  │
│  │ ● 帮我写一段 Kotlin WebView...  ⋯ │  │  ← 当前打开的话题: primaryContainer 高亮
│  │ 解释 OKLCH 色彩空间对比度   3h ⋯ │  │
│  │ SQLite FTS5 分词器对比      昨天 ⋯ │  │
│  └───────────────────────────────────┘  │
│                          ┌───────────┐  │
│                          │ ＋ 新对话 │  │  ← Extended FAB (主色容器, 距底栏 16dp)
├──────────────────────────┴───────────┴──┤
│ [ Z  zzx · 管理员 ]       [ 🌙 ] [ ⚙ ] │  ← 底栏 (64dp + 导航栏安全区, 拇指热区)
└─────────────────────────────────────────┘
```

- **顶栏（`60dp`）**：
  - 左侧：**服务器切换胶囊**（`24dp` 品牌图标 + 服务器名截断 + 下拉箭头），点击弹出「服务器切换 Bottom Sheet」。
  - 右侧：**搜索图标按钮**（点击 Push 进入全屏原生搜索页）+ **返回聊天按钮**（右箭头/收起图标，滑回当前聊天页）。
- **助手栏（`52dp`）**：
  - 横向可滚动胶囊（间距 `8dp`，左右留白 `16dp`）：
    - 选中助手：`primaryContainer` 背景 + `onPrimaryContainer` 文字 + `Emoji` 头像 + 名称。
    - 未选助手：`surfaceContainerHigh` 背景 + `onSurface` 文字。
    - **交互**：单击切换当前展示的助手话题；再次点击当前已选助手或长按任意助手，弹出「助手操作 Bottom Sheet」（编辑助手 / **原生记忆管理** / **原生知识库** / 导入对话 ZIP / 删除助手）。
    - 末尾固定图标胶囊：`+` 新建助手 & 网格图标「全部助手」（助手数量 > 5 时尤其好用，展开全部助手管理 Sheet）。
- **主体列表（收藏 + 最近话题）**：
  - 两个视觉分组：「收藏」（有收藏时显示，支持折叠）与「最近话题」（按 keyset 分页懒加载，滚动触底加载更多）。
  - 分组容器使用 `surfaceContainerLow` + `20dp` 圆角卡片，内部行间用极细 `outlineVariant`（40% 透明度、左侧缩进 `16dp`）分隔。
  - 每行结构：
    - 左侧/右侧状态指示（严格按 [AssistantTree.tsx](../../../../src/components/assistant/AssistantTree.tsx#L1049-L1062) 优先级）：**`等待确认`**（主色状态徽标，存在待审批 MCP 工具调用）> **`生成中`**（主色呼吸点/微型进度圈）> **`草稿`**（存在未发送输入内容，主色标签）> **相对时间**（`刚刚`、`2m`、`昨天`，`12sp tabular-nums`）；当前聊天页正打开的话题整行呈 `primaryContainer` 柔和底色高亮。
    - 标题：`15–16sp` 单行截断；最右侧为 `⋯` 图标按钮（`48×48dp` 热区）。
    - **交互**：单击切到该话题并滑回聊天页（WebView 内 `router.replace`，加载完毕前不露旧话题）；长按或点 `⋯` 弹出「话题操作 Bottom Sheet」（收藏/取消收藏、重命名、删除）。
  - **状态覆盖**：
    - 加载中：3~4 行与真实行高一致的骨架屏（防 CLS 跳动）。
    - 空状态：轻量图标 + 清晰引导文案（如「还没有话题，点右下角开始新对话」）。
    - 加载失败：错误说明 +「重试」按钮。
    - Demo 访客模式：顶栏下方显示柔和的 Demo 用量条（剩余次数/提示）。
- **悬浮操作按钮（FAB）**：
  - 位于主体列表右下角（底栏上方 `16dp`、右侧 `16dp`），采用 M3 `ExtendedFloatingActionButton`（`primaryContainer` 底色 + `+ 新对话`），列表向下滚动时可收起为标准方形圆角图标 FAB。点击立刻切换到当前助手的新草稿页并滑回聊天。
- **底栏（`64dp` + 底部手势导航栏安全区）**：
  - 表面色 `surfaceContainer`，顶部柔和区分。
  - 左侧：账号信息按钮（圆形首字母头像 + 用户名 + 角色/访客小标），点击弹出「账号 Bottom Sheet」（用户名与角色、当前服务器域名、切换服务器、退出登录）。
  - 右侧：**快捷深浅模式切换图标**（在浅色/深色/跟随系统间切换或弹极简三选菜单）+ **设置齿轮图标**（点击 Push 进入原生设置中心）。

### 4.3 全屏原生搜索页（Global Search）
- **进入动效**：从导航页右上角搜索图标展开 / 淡入，顶部搜索输入框自动获取焦点并拉起系统键盘。
- **顶栏**：M3 Full-Screen SearchBar（左侧返回箭头 + 输入框「搜索话题标题或消息内容…」+ 右侧清空 `×` 按钮）。
- **结果列表**：
  - 防抖 `250ms` 请求 `GET /api/search`，展示加载指示。
  - 每条结果卡片（`surfaceContainerLow`，`16dp` 圆角）：
    - 顶部元信息：助手 Emoji + 助手名 + 话题标题（命中关键词高亮 `primaryContainer` 底色）+ 时间。
    - 摘要片段：最多 2 行，高亮匹配关键词。
  - **点击行为**：收起键盘 → 通知常驻聊天 WebView 导航至 `/assistant/[aid]/[tid]?m=[groupId]`（同话题多命中一并透传命中队列，启用页内「上一条 / 下一条」切换）→ 关闭搜索页并滑回聊天页定位到目标消息。
- **空态与无结果**：未输入时提示支持关键词与 `"精确短语"` 搜索；无命中时展示明确提示与清空按钮。

### 4.4 服务器管理流（替代 `shell-ui` & `ServerMenuDialog`）
1. **快捷切换 Bottom Sheet**（从导航页顶栏服务器胶囊呼出）：
   - 标题「切换服务器」。
   - 已保存服务器列表（每行显示名称 + 规范化 URL，当前服务器带 `primaryContainer` 高亮与勾选图标；点击立刻切换并重连）。
   - 底部分组操作：`添加服务器`、`管理服务器`。
2. **首次欢迎页（无已保存服务器时）**：
   - 居中 Pika 品牌标志 + 一句话欢迎 + 主按钮「添加服务器」+ 底部版本号与检查更新。
3. **管理服务器页（全屏 Push）**：
   - 服务器卡片列表（点击直接连接；编辑图标、删除图标带二次确认；当前已连接服务器标注「当前」徽章，返回可无损回到当前服务器）。
   - 顶部或底部 `+ 添加服务器` 按钮；页脚显示客户端版本号与「检查更新」。
4. **添加 / 编辑服务器页（全屏表单）**：
   - 名称输入（可选，留空默认使用主机名）+ 服务器地址输入（自动补全协议并做实时格式校验）。
   - 点击「连接并保存」→ 执行 LAN 权限检查（API 37+ 局域网地址触发友好说明页/权限引导，拒绝后给出「前往系统设置」按钮）→ `/api/health` 连通性与能力校验：
     - **缺失 `mobileApi` 或版本不支持**：**阻塞拦截**，明确展示服务端当前版本与需要升级服务端的提示（仅提供「返回 / 切换服务器」操作，不放行连接）。
     - 不可达 / 报错：明确错误原因 +「重试」+「仍然保存」选项。
5. **连接中 / 连接失败页**：
   - 居中柔和进度指示 + 目标服务器名称与地址 +「取消 / 切换服务器」按钮；失败页提供「重试」与「服务器列表」。

### 4.5 原生设置中心与二级页

#### 设置主菜单（Push 全屏原生页）
- 顶栏：返回箭头 + 标题「设置」。
- 采用 **M3 分组卡片（`surfaceContainerLow`，`20dp` 圆角）**，每行 `56–64dp`（左侧 `24dp` 矢量图标 + 标题 + 可选当前值摘要 + 右侧箭头；WebView 嵌入项不贴丑陋技术标签，保持视觉一致）：
  - **分组 1 · 偏好**
    - `通用`（右侧摘要如「跟随系统 · 暖纸」）→ **原生**
    - `默认模型`（右侧摘要如当前默认聊天模型名）→ **原生**
  - **分组 2 · 模型与能力**
    - `服务商` → **嵌入 WebView**
    - `搜索` → **嵌入 WebView**
    - `技能与 MCP`（非访客可见）→ **嵌入 WebView**
  - **分组 3 · 数据与账户**
    - `文件` → **嵌入 WebView**
    - `我的分享` → **原生**
    - `账户`（非访客可见）→ **原生**
    - `用户`（仅管理员可见）→ **嵌入 WebView**
  - **分组 4 · 关于**
    - `关于`（右侧版本号 `v1.4.0`）→ **原生**

#### 各原生二级设置页
1. **通用（`Settings -> General`）**：
   - **外观模式**：M3 3 段式 `SegmentedButton`（`浅色` / `深色` / `跟随系统`），即改即生效并同步 DB 与 WebView。
   - **配色主题**：4 列 × 2 行视觉色卡网格（`默认`、`暖纸`、`石墨`、`深海`、`森林`、`玫瑰`、`紫罗兰`、`湖青`）。每张色卡展示小型预览（表面色 + 气泡色 + 主色圆点），`默认` 卡片角标注明「系统取色」（Android 12+）。
   - **聊天字号**：分段滑块（与现有 `ChatSizeControl` 档位一致）+ 下方实时消息预览卡片。
   - **界面语言**：原生单选行（`简体中文` / `English`），同步更新原生界面与网页 locale Cookie。
   - **移动端专属（此设备）**：
     - 「回复与审批通知」开关（未授权限时引导申请）
     - 「清除网页缓存」操作行（带缓存说明与完成提示）
2. **默认模型（`Settings -> Models`）**：
   - 分组卡片展示 4 个槽位：`默认聊天模型`、`标题生成模型`、`上下文压缩模型`、`翻译模型`（每行标题 + 简短说明 + 当前模型胶囊，点击拉起通用原生「模型选择 Sheet」，支持选「自动 / 清除」）。
   - 底部次级按钮「全部重置」。访客模式顶部显示访客提示说明。
3. **账户（`Settings -> Account`）**：
   - 卡片 1 · 修改密码（当前密码、新密码、确认新密码，带显示/隐藏明文切换与行内校验错误）。
   - 卡片 2 · 两步验证（2FA）：显示已开启/未开启状态徽章；开启流程用清晰步骤展示二维码 + 可一键复制的手动密钥 + 6 位验证码输入 + 恢复码保存确认。
4. **我的分享（`Settings -> Shares`）**：
   - 分享卡片列表：标题、消息条数、创建时间、有效期、可见范围标签（公开 / 仅站内）。
   - 每张卡片底部精简操作条：`复制链接`、`系统分享`、`公开/仅站内切换`、`撤销`（红色二次确认弹窗）。
5. **关于（`Settings -> About`）**：
   - 顶部品牌头（Pika Logo + Pika Chat + 模式标签如 Demo）。
   - 版本信息卡片：`客户端版本`、`服务端版本`（等宽数字）+ `复制版本信息` 按钮。
   - 操作卡片：`检查更新`（展示检查中/已是最新/发现新版本及跳转下载）。
6. **WebView 嵌入设置容器**（承载服务商、搜索、技能与 MCP、文件、用户）：
   - 顶部统一由原生绘制 M3 `TopAppBar`（`60dp` + 返回键 + 页面标题 + 顶部安全区），下方满屏嵌入对应 `/settings/...` 路由（带 `pika_embed=mobile` 隐藏 Web 侧边栏与重复顶栏），保证从原生设置点进去毫无违和感。

### 4.6 助手管理（全部助手、编辑、原生记忆与原生知识库）
- **全部助手 Sheet / 页**：展示所有助手纵向卡片（Emoji 头像 + 名称 + 话题数量 + 默认模型 + `⋯` 菜单），底部提供「新建助手」主按钮。
- **新建 / 编辑助手 Sheet / 全屏弹窗**：
  - 顶部栏：`取消` + 标题（新建/编辑助手）+ `保存` 主按钮。
  - 核心字段：头像 Emoji 选择行（内置常用分类 Emoji 网格 + 手动输入）、名称、系统提示词（多行自适应输入框）、默认模型（点选原生模型 Sheet）。
  - 折叠展开区「高级参数」（默认收起，减少视觉负担）：Temperature、Top-P、上下文消息条数限制。
- **原生助手记忆页**（对齐 [MemoryManager.tsx](../../../../src/components/assistant/MemoryManager.tsx)）：
  - 顶部 `60dp` M3 `TopAppBar`（返回键 +「记忆管理」）。
  - 顶部容量卡片：字符占用百分比进度条（满额时显示错误色提示）。
  - 记忆条目分层卡片列表：每条展示内容 + 编辑/删除按钮；编辑 Sheet 支持多行编辑（带 `version` 乐观并发提示）以及可点击的**来源消息链接**（校验有效后直接跳转常驻聊天 WebView 至 `?m=<groupId>&v=<messageId>` 并滑回聊天页）。
- **原生助手知识库页**（对齐 [KnowledgeManager.tsx](../../../../src/components/assistant/KnowledgeManager.tsx)）：
  - 顶部 `60dp` M3 `TopAppBar`（返回键 +「知识库」+ 右侧「上传文档」按钮）。
  - 文档列表卡片：文件名、大小与上传时间、覆盖状态提示（非完整文本提取时展示警告）、右侧「查看原文」（走原生带 Cookie 鉴权下载 + `ACTION_VIEW` 打开）与「删除」（带二次确认弹窗）。
  - 上传状态行内反馈（上传中 / 解析中 / 成功 / 错误原因）。

---

## 5. 聊天页全量原生弹层家族（方案 C）

通过 **3 个通用数据驱动原生原语** 承载聊天页全部工具栏弹窗与图片查看，统一使用 M3 `ModalBottomSheet`（`28dp` 顶部圆角、`32×4dp` 拖条、45% 黑色遮罩、支持下滑与返回键关闭）：

### 5.1 原语 1：通用列表 / 分组单选 Sheet
1. **模型选择器（`ModelPicker`）**
   - 输入框触发按钮仅展示厂商图标；点开后顶部带粘性搜索框（按模型名 / 服务商名实时过滤）。
   - 按服务商分组展示，采用**与网页版 [ModelPicker.tsx](../../../../src/components/chat/ModelPicker.tsx#L206-L258) 一致的紧凑单行结构**（行高 `48dp`，最大化纵向信息密度，适应多供应商/多模型列表）：
     - **左侧**：厂商矢量图标（`18dp`，原生端对齐 [marks.tsx](../../../../src/components/provider/vendor-icons/marks.tsx) 的 11 个厂商标志）+ 模型名称（单行截断）；
     - **右侧**：紧凑上下文长度（如 `200K` / `1M`，`tabular-nums`）+ 能力矢量微图标（视觉 `Eye`、推理 **`Lightbulb` 灯泡图标** [比大脑轮廓在小尺寸下更直观清晰]、生图 `Image`，`15dp`），**不使用多行文字徽章**；
     - **选中态**：通过整行 `primaryContainer` 柔和底色高亮与文字加粗表达，**省略右侧打勾图标**以节省横向空间并避免与特性图标拥挤；支持 `allowClear`（「自动 / 无默认模型」顶行）。
2. **推理强度选择器（`ReasoningEffortSelect`）**
   - 紧凑单选 Sheet（自动 / 对应模型支持的档位如 Low / Medium / High）。
3. **消息翻译语言选择器**
   - 紧凑单选列表（与现有 `src/lib/translate/languages.ts` 一致），选中即触发翻译。
4. **对话大纲（`ChatMapDialog`）**
   - 标题「对话目录」+ 消息条数徽章。
   - 延续现有极具辨识度的左右气泡式预览：用户消息靠右对齐（`surfaceContainerHigh` 填充圆角胶囊），助手回复靠左对齐（`surfaceContainerLow` + 细腻描边），最多 2 行截断；点任意一条立即关闭 Sheet 并滚动定位到对应消息。

### 5.2 原语 2：复合工具与参数面板 Sheet
1. **工具总面板（`SearchModePicker` — 支持带方向性滑入/滑出与高度过渡的二级钻入）**
   - **一级主视图**（标题「工具」）：
     - 分组卡片：
       - `联网搜索`（当前状态摘要如「关闭 / 模型内置 / 搜索工具」+ 右箭头 → 右滑钻入二级单选页）
       - `记忆`（右侧原生 M3 `Switch`；临时对话下置灰并附一行说明）
       - `知识库`（右侧原生 M3 `Switch`；支持临时对话单独开启）
       - `技能（Skills）`（右侧状态摘要 + 右箭头 → 右滑钻入二级开关列表页，按 [SkillPicker.tsx](../../../../src/components/chat/SkillPicker.tsx) 为多选绑定 `Switch` 开关）
       - `MCP 工具`（右侧已启用工具数 + 需重新授权时显示错误色圆点 + 右箭头 → 右滑钻入服务器列表 → 三级工具开关页）
   - **二级子视图**：顶部带返回箭头 + 标题 + 右侧「管理」/「设置」文字按钮（原生直接关闭弹层并打开对应嵌入设置页）；内部按 M3 Radio（联网搜索）或 Switch（技能 / MCP 工具）列表展示选项。前进/返回均执行 §3.3 定义的横向滑动 + 淡入淡出 + 高度平滑过渡动画。
2. **生图参数面板（`ImageParamsPicker`）**
   - 标题「生图参数」+ 右侧「恢复默认」文字按钮。
   - 分区渲染（仅渲染当前模型能力表支持的区块）：
     - **尺寸 / 比例**：流式 M3 `FilterChip` 网格 + 若支持自定义尺寸，附带文本框（placeholder `1024x768`）与下方规则提示/实时错误提示。
     - **清晰度 / 分辨率** & **画质**：分段 `FilterChip` 组。
     - **生成张数**：标准步进器行（`−` `1` `+`，左右按钮均 ≥ `48×48dp`）。
3. **附件选择 Action Sheet**（由自研 Kotlin 模块在 `onShowFileChooser` 直接弹出，无需修改网页代码）：
   - 拍照、从相册选择图片、选择文件（纯图片编辑模式下依据 `acceptTypes` 只显示拍照与相册图片）。

### 5.3 原语 3：原生单图全屏预览器（对齐 [ImagePreviewDialog.tsx](../../../../src/components/common/ImagePreviewDialog.tsx) 聊天能力）
- 沉浸深黑背景（`#0B0C0E`，状态栏/导航栏浅色图标），单击切换顶部/底部控制条显隐。
- **顶部透明渐变条**：左侧关闭 `×` + 中间文件名（聊天页单图预览，不设多图切换）。
- **手势**：双指自由缩放（1×–5×）、双击在 1× 与 2.5× 间平滑切换、未放大状态下向下拖动跟手缩小并渐隐背景关闭。
- **底部悬浮操作条**：`复制`（`FileProvider` URI 写入剪贴板）、`编辑此图`（仅聊天消息且 `canEdit` 为真时显示，关闭预览并把该图置入聊天输入框作为参考图）、`保存相册`（P3 接入 MediaStore + Toast）、`系统分享`（P3 接入）。
- **安全加载**：图片经原生单跳带 Profile Cookie 下载（3xx 重定向绝不转发 Cookie）缓存至 `cacheDir/preview` 后渲染。

---

## 6. 嵌入 WebView 视觉兼容层（`data-embed="mobile"`）

为了消除内嵌 WebView 页面（服务商、搜索、技能与 MCP、文件、用户、登录页、聊天页）与原生 Material 3 页面之间的视觉割裂，在 Web 端新增一层轻量、无侵入的移动嵌入兼容层：当请求带 `pika_embed=mobile` Cookie 时，由 [layout.tsx](../../../../src/app/layout.tsx) 在 SSR 阶段直接为 `<html>` 挂上 `data-embed="mobile"`（零水合闪烁，普通浏览器、Tauri 桌面端和旧版 Capacitor 壳完全不受影响）。

| 接缝点 | 涉及公共文件 | 嵌入态（`data-embed="mobile"`）微调规则 |
|---|---|---|
| **色彩与动态取色** | [layout.tsx](../../../../src/app/layout.tsx)、注入脚本 | 全部内嵌页统一应用 `default` Material You CSS 变量覆盖或 7 套 `data-theme` 预设，确保底色、卡片底色、主色、分割线与原生页完全一致 |
| **隐藏重复壳层与双顶栏** | [AppShell.tsx](../../../../src/components/layout/AppShell.tsx)、[settings/layout.tsx](../../../../src/app/(app)/settings/layout.tsx#L21) | 不渲染 Web `AppSidebar`、`SearchDialog`；设置页布局隐藏自带移动端 `<InsetHeader title="设置" />`，顶栏全权交给原生 `TopAppBar` |
| **消除重复大标题** | [PageHeader.tsx](../../../../src/components/layout/PageHeader.tsx) | 内嵌设置页隐藏与原生顶栏重复的 24px `<h1>`，仅保留下方说明文字 `description`（若有） |
| **容器边距与节奏** | [PageContainer.tsx](../../../../src/components/layout/PageContainer.tsx#L14) | 左右内边距从 `24px`（`p-6`）对齐到 `16px`（`px-4`），顶部紧接原生顶栏（`pt-2`），底部留出系统手势条安全区，区块间距收敛为 `16px`（`gap-4`） |
| **卡片圆角与柔和分层** | [SettingsCard.tsx](../../../../src/components/settings/SettingsCard.tsx#L17) | 圆角从 `12px`（`rounded-xl`）对齐到 `20px`（`rounded-[20px]`），去掉多余投影、弱化硬边框，贴合原生 M3 `surfaceContainerLow` 卡片气质 |
| **聊天页顶栏对齐** | [InsetHeader.tsx](../../../../src/components/layout/InsetHeader.tsx) | 仅聊天页保留 Web `InsetHeader`；嵌入态高度对齐 **`60dp`**、标题 `17px/600` + 副标题 `12px`、左侧按钮改为调用 `openHub()` |
| **字体、控件与消痕** | `src/app/globals.css`（`[data-embed="mobile"]` 作用域） | 继承 Android 系统无衬线字体；输入/按钮圆角与 `44–48px` 触控高度贴齐 M3；隐藏滚动条、关闭非正文/输入框区的长按选字与 WebView 点击高亮蓝框 |

---

## 7. 交付前视觉与无障碍检查清单（给 P2/P4/P5 验收使用）

- [ ] **主题一致性**：分别在 `default`（测试 2+ 种鲜艳与柔和系统壁纸）及 `暖纸 / 深海 / 森林` 等预设下，核对浅色与深色模式，确保原生导航页、原生设置页、原生记忆/知识库页、Bottom Sheet 与 WebView 聊天顶栏/画布/气泡及内嵌设置页无色差断层。
- [ ] **嵌入页消痕走查**：逐一打开服务商、搜索、技能与 MCP、文件、用户与登录页，确认无双顶栏、无重复大标题、16dp 边距对齐、20dp 分层卡片自然衔接。
- [ ] **对比度独立核验**：浅色与深色模式分别验证主文本 ≥ 4.5:1、次要文本/图标 ≥ 3:1、暗色遮罩与分割线清晰可读。
- [ ] **触控与安全区**：所有图标按钮触控区域 ≥ `48×48dp`；刘海/挖孔状态栏、手势导航条、横屏安全区、软键盘弹出均无遮挡。
- [ ] **手势无冲突**：聊天正文非边缘右滑可跟手拉出全屏导航页，横向滚动宽代码块/Markdown 表格时不误触发；导航页主体区域左滑可跟手回到聊天页，横向滚动顶部助手栏时不误触发；Android 系统返回严格遵循 `细分设置 → 设置页 → 导航页 → 聊天页 → 退出回到桌面`。
- [ ] **零 Emoji 图标**：除用户自定义助手头像外，所有结构图标均为一致风格矢量图标。
- [ ] **中英文与长文本**：切换 `zh-CN` 与 `en`，验证超长服务器名、超长话题标题、超长模型 ID 均优雅单行截断不撑爆布局；系统字体调大时不重叠。
- [ ] **完整状态覆盖**：每个列表与表单均验证骨架加载态、空态、错误重试态与禁用态。
