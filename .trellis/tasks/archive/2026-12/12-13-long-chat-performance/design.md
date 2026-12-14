# 长对话性能优化 — 技术设计

证据与基线见 `research/perf-baseline.md`。本设计按 PRD 的 A/B/C 三组需求展开；所有改动都在前端，无接口、数据或迁移变化。

## A. 每次更新不再随消息数增长

### R1 侧边栏 `:has()`

- `src/components/ui/sidebar.tsx:145` 删除 `has-data-[variant=inset]:bg-sidebar`；`AppSidebarProvider` 给 `SidebarProvider` 传 `className="bg-sidebar"`（与 `props.className` 合并）。应用只用 inset 变体，视觉不变。
- `components/ui/` 是生成目录，这处手改需登记到 `.trellis/spec/frontend/index.md` 的例外清单（原因：`:has()` 包住整棵应用树，每次 DOM 插入都触发失效检查）。

### R2 `ChatMapDialog` 惰性生成预览

- 把 `messages.map(previewText …)` 移进一个只在 `DialogContent` 内部渲染的子组件。Base UI 的 Popup 关闭时不挂载子树，因此关闭状态下 `ChatMapDialog` 的渲染不再遍历消息。退出动画期间子组件仍在，列表不会提前变空。

### R3 输入不触发 `ChatView` 重渲染

- `Composer` 新增 `draftKey` 属性，自己用 `useComposerStore((s) => s.drafts[draftKey] ?? "")` 订阅草稿并调用 `setDraft`；删除 `draft` / `onDraftChange` 属性。
- `ChatView` 只订阅派生布尔值 `draftHasText = useComposerStore((s) => (s.drafts[draftKey] ?? "").trim().length > 0)` 用于 `canSend`；`handleSend` 通过 `useComposerStore.getState().drafts[draftKey]` 读取发送文本。
- 结果：打字时只有 `Composer` 重渲染；草稿从空变非空（或反之）时 `ChatView` 才渲染一次。

### R4 消息行 memo 化

- `MessageRow` 改为 `memo` 组件，接收行级原始属性（`message`、`streaming`、`revealed`、`highlighted`、`compressedLocked`、`translatingTargetLang`、`articleRef`、`minHeight`、选择态 `selectionMode` / `selected` / `selectable`、以及全部稳定回调），在内部创建 `MessageItem`。不再以 `children` 传入元素（每次都是新对象，memo 永远失效）。
- `ChatView` 传给 `MessageList` 的 `selection` 目前是每次渲染新建的对象；改为在 `MessageList` 内按行展开成布尔值，`onToggle` 使用已稳定的 `listOnToggleShare`。
- 流式刷新时：AI SDK 只替换正在流式的那条消息对象（`replaceMessage`），其他消息引用不变 → 只有流式行重渲染，其余行 memo 命中。

### R5 生成开始/结束的可用性切换

- 现状：`onEditSubmit`（`canActOnMessages && pickedModel`）、`onShare`（`canShare`）、`onEditImage`（`composerLocked`）、`onTranslate`（`pickedModel`）在回调与 `undefined` 之间切换，每次切换使全部 `MessageItem` 及其菜单、Tooltip、`Markdown` 重渲染（流式开始 3 次、结束 1 次）。
- 改为：这些回调始终以稳定引用下发；可用性作为一个很少变化的值 `{ canEdit, canShare, canEditImage, canTranslate }` 经 React context 提供（spec 允许 context 承载低频变化的值），只由实际渲染这些入口的组件读取（操作栏、编辑器锁定、"编辑此图"入口）。切换时只有这些读取者重渲染，`MessageItem` 本体和 `Markdown` 不动。
- `selection` 模式下的 `hideActions` 逻辑保持不变。

### R6 Intl 缓存

- `src/lib/time-zone.ts`：模块级缓存首次解析的时区。
- `MessageUsage.tsx`：两个 `Intl.NumberFormat` 按 locale 做模块级缓存。

## B. 屏幕外消息跳过渲染（R7）

- 由 `MessageList` 通过新属性（如 `skipOffscreen`）让 `MessageItem` 在 `<article>` 上加 `content-visibility: auto; contain-intrinsic-size: auto 400px`。放在 `article` 而不是行包裹层：`article` 带 `-mx-2 px-2`，若包裹层做 paint containment 会裁掉两侧 8px 的高亮背景/ring。
- 不加的行：最后一条用户消息（发送定位要量它的 `offsetHeight`）、带发送预留高度的尾部回复、正在流式的行。分享导出和公开页（`SharedConversation`）不传该属性——截图/HTML 导出不能有被跳过的内容。
- `contain-intrinsic-size: auto` 让渲染过一次的行记住真实高度；未渲染过的行用 400px 估算。
- 跳转落点修正：`scrollToMessage` / `scrollToQuote` 平滑滚动途经的行会从估算高度变为真实高度，导致落点偏移。滚动结束后（`scrollend`，不支持时用超时兜底）重新测量目标，偏差超过 4px 时立即校正一次。
- 进入话题落底：`scrollTop = scrollHeight` 使用估算高度，底部几行渲染出真实高度后，现有 ResizeObserver 跟随（`pinned && !streaming`）会重新落底，无需新逻辑。
- 风险：Safari 没有滚动锚定，向上滚进从未渲染过的行时可能有轻微跳动；Chromium 系（桌面 Electron、Android WebView、Chrome）由滚动锚定补偿。

## C. 进入话题只挂载尾部

### R8 尾部窗口

- `MessageList` 持有 `hiddenCount`（顶部未渲染的消息数），渲染 `messages.slice(hiddenCount)`。首次出现消息时用"渲染期间调整状态"的方式冻结为 `max(0, length - INITIAL_RENDER_COUNT)`；之后追加消息不改变它，所以新消息不会把顶部的行挤出去。草稿话题从 0 条开始，冻结为 0。
- 话题切换时 `MessageList` 随页面重新挂载（现有进入话题逻辑依赖同一前提），窗口自然重置。同一次访问内窗口只增不减。
- 自动扩展：第一行之前放一个哨兵元素，用 `IntersectionObserver`（root 为滚动容器，`rootMargin` 向上一屏）观察；进入时 `hiddenCount -= BATCH_COUNT`。effect 依赖 `hiddenCount`，每次扩展后重新 observe，初始回调会报告当前状态——若哨兵仍在范围内就继续扩展，每批落在各自的任务里，不会合并成一个长任务。jsdom 没有 `IntersectionObserver` 时不扩展（与现有 ResizeObserver 的守卫一致）。
- 扩展时保持阅读位置：扩展前记录当前第一个可见行相对容器的偏移，在 `useLayoutEffect` 中重新测量并按差值调整 `scrollTop`。浏览器滚动锚定若已补偿，差值为 0，不会重复补偿（跨浏览器幂等）。该调整是向下滚动，不触发预留高度收缩，也不会重新贴底（`handleScroll` 只在向下且到达底部时贴底）。
- 初始值：`INITIAL_RENDER_COUNT = 40`、`BATCH_COUNT = 20`（条消息）。用测试脚本在移动端 4 倍降速下复测，确保每批扩展的长任务 ≤ 400ms，必要时调整。
- 压缩分隔线所在的边界消息如果还在隐藏区，分隔线随该消息一起出现；不需要特殊处理。

### R9 跳转到未渲染的消息

- 所有跳转都经过 `MessageListHandle`：会话地图、`?m=`、搜索结果导航经 `scrollToMessage`，引用跳转经 `scrollToQuote`。在这两个方法内部，如果目标下标 < `hiddenCount`，先 `flushSync(() => setHiddenCount(目标下标))` 同步挂载到目标，再走原有的测量与滚动逻辑。`scrollToQuote` 因此仍能同步返回布尔值，`ChatView` 的回退逻辑（文本不匹配时整条消息高亮）不变。
- 调用点都在事件处理或 rAF 回调中，`flushSync` 合法。
- 窗口是连续的：跳到很早的消息需要挂载从目标到末尾的所有行，开销与当前全量挂载相当。这类远距离跳转是低频的显式操作，不在本次的性能目标内。
- 分享选择模式下预选的相邻消息若恰好在隐藏区，同样把窗口扩到包含它。

### R11 Shiki 高亮推迟到空闲时

- 在 `markdown-plugins.ts` 里包一层 `code` 插件（保持模块级单例，插件引用稳定）：
  - `isIncomplete`（流式中的代码块）直接透传给原插件，避免流式过程中纯文本/彩色来回闪；
  - 已经完成过高亮的 key（语言 + 主题 + 代码）记在包装层的 Set 里，直接透传，原插件命中缓存后同步返回 token，再次挂载不闪；
  - 其余情况返回 `null`，用 `requestIdleCallback`（带 timeout；Safari 等不支持时退回 `setTimeout`）在空闲时调用原插件的 `highlight(options, callback)`，结果经 callback 回到 Streamdown。原插件的 `highlight` 本身就是"返回 null + 回调"的异步契约，Streamdown 已经按这个契约处理，不需要改代码块组件。

### R12 Markdown 挂载只解析一次

- 现状：`useStreamdownPlugins` 初始总是 `undefined`，插件在 effect 里设置，所以每条消息挂载时都会先不带插件解析、渲染一遍，再整体重新解析一遍（Streamdown 按引用比较 `plugins`）。
- 改为：插件加载完成后把结果记在模块级变量里（base，以及 base + mermaid），`useState` 用它做初始值。首次加载之后的所有挂载第一次渲染就带插件。SSR 和首次 hydration 时该变量为空，与服务端输出一致，不会产生 hydration 不匹配。
- 预期这一项会明显降低进入话题和每批扩展的耗时；实现时用测试脚本的渲染计数（`Block` 次数）验证。

## 兼容与回滚

- 只涉及前端组件和样式，没有持久化数据或接口变化，可以按需求逐项回滚。
- 每组需求可以独立提交：A 不依赖 B/C；B 与 C 互相独立；R11 与 R12 独立于窗口实现。

## 验证方式

- `research/perf-harness`：生产构建 + 独立数据库，按 PRD 的 AC 复测桌面与移动端；`render-count.mjs` 验证 R3/R4/R5/R12（每次提交重渲染的组件数）。
- 真实浏览器按 `chat-scroll-behavior.md` 的 Verification 清单复测滚动契约（发送置顶、跟随、上滑解除、预留高度收缩、软键盘），并补充：向上滚动扩展时位置不跳、四种跳转到隐藏消息。
- 截图对比（侧边栏、消息操作栏、焦点环、代码块、表格），确认 `content-visibility` 与 `:has()` 改动无视觉变化。
