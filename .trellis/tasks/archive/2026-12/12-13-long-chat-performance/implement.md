# 长对话性能优化 — 执行计划

按依赖从低到高排列；每一步都可以单独提交、单独回滚。每步完成后跑一次快速校验（`pnpm typecheck` + 相关测试文件）。

## 0. 测量环境

- [ ] 按 `research/perf-baseline.md` 的 Harness 一节重建测量环境（`git archive` 副本 + 硬链接 `node_modules`，放在 `~/.cache/pika-perf`，与仓库同一文件系统；独立 `.env`、独立数据库、端口 3101/3199；不要用 3000，也不要碰 `.env` 中的数据库）。
- [ ] 每完成一组需求，就把当前工作区同步到副本（`rsync` 覆盖 `src/`），重新构建，跑对应场景。

## 1. A 组：O(N) 更新开销（R1–R6）

1. [ ] R1 `components/ui/sidebar.tsx:145` 删掉 `has-data-[variant=inset]:bg-sidebar`，`AppSidebarProvider` 加 `bg-sidebar`。截图对比侧边栏与主区背景。
2. [ ] R6 `src/lib/time-zone.ts` 模块级缓存；`MessageUsage.tsx` 的 NumberFormat 按 locale 缓存。
3. [ ] R2 `ChatMapDialog` 的列表挪进只在 `DialogContent` 内渲染的子组件；`ChatMapDialog.test.tsx` 保持通过。
4. [ ] R3 `Composer` 按 `draftKey` 自己订阅草稿；`ChatView` 只订阅 `draftHasText`，`handleSend` 从 store 读文本。更新 `Composer.test.tsx` 的渲染辅助函数（改为预置 store 状态）。
5. [ ] R4 `MessageRow` 改 memo，接收行级属性并在内部创建 `MessageItem`；`selection` 对象在 `MessageList` 内展开成行级布尔值。保留"在选择模式切换时 `<article>` 节点不被替换"的测试。
6. [ ] R5 可用性 context：回调始终稳定下发；`{ canEdit, canShare, canEditImage, canTranslate }` 由 context 提供，只在操作栏、编辑器锁定、"编辑此图"入口读取。补测试：可用性切换后入口显示/隐藏正确。
7. [ ] 用 `render-count.mjs` 验证：打字时每次提交不再出现 `ChatView`/`MessageRow`；流式时每次提交只有流式行；开始/结束时没有全量 `MessageItem` 重渲染。

回滚点：A 组每项独立，任一项出问题可以单独 revert。

## 2. C 组前置：Markdown 挂载成本（R12、R11）

1. [ ] R12 `markdown-plugins.ts` 模块级记录已加载的插件对象，`useStreamdownPlugins` 用它做初始值；更新 `markdown-plugins.test.tsx`（首次加载后，新挂载第一次渲染就拿到插件）。
2. [ ] R11 包装 `code` 插件：流式代码块透传、已完成的 key 透传、其余在空闲回调中高亮。补测试覆盖三条路径（不 mock Shiki 的高亮结果，只断言调度行为）。
3. [ ] 用 `profile.mjs`（switch，400 轮）确认：Markdown 解析不再出现两轮，Shiki 不再出现在进入话题的同步段。

## 3. C 组：尾部窗口（R8、R9）

1. [ ] `MessageList` 加 `hiddenCount`（首次出现消息时冻结），渲染 `messages.slice(hiddenCount)`；行内下标相关逻辑（`lastUserIndex`、尾部判定、`compressedThroughIndex`）改为基于完整数组的绝对下标。
2. [ ] 顶部哨兵 + `IntersectionObserver` 自动扩展；扩展后在 `useLayoutEffect` 中按"首个可见行偏移差"校正 `scrollTop`。
3. [ ] `scrollToMessage` / `scrollToQuote`：目标在隐藏区时先 `flushSync` 扩展再走原逻辑；分享预选的相邻消息同理。
4. [ ] 测试（jsdom）：超过初始数量时只渲染尾部；通过 handle 跳到隐藏消息会挂载并定位；引用跳转对隐藏消息返回 true；发送、追加不改变 `hiddenCount`。
5. [ ] 真实浏览器验证：向上滚动连续扩展时阅读位置不跳；会话地图、`?m=` 深链、搜索结果上下切换、引用跳转四种跳转到隐藏消息都能落到目标并高亮。

回滚点：窗口逻辑集中在 `MessageList`，可以整体 revert 而不影响 A 组和 B 组。

## 4. B 组：content-visibility（R7）

1. [ ] `MessageItem` 新增属性控制 `<article>` 的 `content-visibility: auto; contain-intrinsic-size: auto 400px`；`MessageList` 对非尾部、非流式行传入，`SharedConversation` 不传。
2. [ ] 跳转落点修正：`scrollend`（兜底超时）后重新测量目标，偏差 > 4px 时校正一次。
3. [ ] 截图对比消息操作栏、焦点环、高亮闪烁、代码块、表格，确认无裁切。

回滚点：去掉该属性即恢复原状。

## 5. 验收

- [ ] `pnpm lint && pnpm typecheck && pnpm test`。
- [ ] 测量：桌面 `SIZES=400,800`，移动 `PROFILE=mobile SIZES=400`，逐条核对 PRD AC1–AC5；结果追加到 `research/perf-baseline.md`（改动后对照表）。
- [ ] `chat-scroll-behavior.md` 的 Verification 清单复测（AC7），加上软键盘尺寸变化。
- [ ] 截图对比（AC8）。

## 6. Spec 更新（Phase 3）

- `chat-scroll-behavior.md`：尾部窗口（冻结规则、扩展与位置校正、跳转前同步扩展）、content-visibility 排除规则与落点修正。
- `component-guidelines.md`：`MessageRow` memo 的属性约定（不要传每次新建的对象/元素）、可用性 context、插件同步初始化、代码高亮空闲调度。
- `frontend/index.md`：登记 `ui/sidebar` 的手改例外。
