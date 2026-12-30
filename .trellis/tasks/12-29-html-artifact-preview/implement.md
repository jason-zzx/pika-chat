# 实施计划

分支：`feat/html-artifact-preview`，从 `dev-v1.4` 新开。

## 步骤

1. **隔离基础**
   - [ ] `next.config.ts` 加 `frame-src 'none'`。
   - [ ] `src/lib/artifact-preview.ts`，CSP 与兼容脚本照搬 `research/iframe-isolation.md` 中验证过的片段。
   - [ ] 单测：`previewKind` 的语言判断，含大写、带声明和注释的 SVG、普通 `xml`；生成的文档里 CSP 在用户代码之前，且主机都带 `https://`。
2. **入口**
   - [ ] `remarkUnclosedFence`，接入有无引用两条路径，排在默认插件之前。
   - [ ] Context、`ArtifactCodeBlock`、`markdown-plugins.ts` 注册。
   - [ ] 单测（用真实的 Streamdown）：没有 Provider 时无按钮；未闭合的代码块无按钮，含列表和引用里的；同一条消息里前一个已闭合的有按钮；点击后传出 `kind` 与代码。
3. **预览栏与布局**
   - [ ] `ArtifactPreviewPanel`、`ChatView` 接入、中英文文案。
   - [ ] 下载用 `src/lib/share/delivery.ts` 的 `saveBlob`，复制用 `copyTextToClipboard`。
   - [ ] 单测：iframe 的 `sandbox` 恰为 `allow-scripts allow-forms`；切换话题后关闭；再点同一代码块会重新运行。
4. **Spec**
   - [ ] 新增 `.trellis/spec/frontend/artifact-preview.md` 并登记到 `index.md`。
   - [ ] `backend/quality-guidelines.md` 的 CSP 段落写明 `frame-src 'none'` 的作用。
   - [ ] `guides/native-shell.md` 的导航规则写明：`on_navigation` 在 macOS 和 Linux 上也会收到 iframe 的跳转。

5. **调整宽度与动画**（追加，见 `design.md` 决定 8、9）
   - [x] `ArtifactPreviewPanel` 的宽度状态、分界线、进出场动画；`globals.css` 的关键帧；`ChatView` 的 `closing` 状态。
   - [x] 中英文文案：分界线的名称。
   - [x] `QuoteSelectionButton` 改为观察消息列表的尺寸，选中文字后调宽或关闭分栏时「引用」按钮仍在选区旁边。
   - [x] 单测：主动关闭后播完动画才卸载，期间不再算作打开的浮层、焦点已归还；关闭期间再次打开；自动关闭立即卸载；方向键调整并在重新挂载后保留；拖动途中按 Escape 不改变宽度。
   - [x] 更新 `artifact-preview.md` 的 Panel 一节。

不改 CHANGELOG 和版本号，等用户决定发布时再写。

## 验证

```bash
pnpm lint & pnpm typecheck & pnpm test & wait
```

互不依赖的检查并行跑，手动验收保持简短：

- [x] 浏览器：AC1–AC4、AC6、AC7 走一遍。
- [x] HTTP 头：AC8。
- [x] 桌面端 Linux 调试版（独立会话，`gnome-shell --headless --no-x11`）：AC5 通过，AC4 部分通过。
- [x] Android 模拟器：AC9，只走主流程。

不重复 `research/iframe-isolation.md` 已验证的引擎矩阵。

## 需要用户做的

Windows 实机（AC10）：让助手原样输出下面的代码块，点「预览」。显示 `blocked` 为通过；如果弹出服务器列表，则不通过。

```html
<p id="r">not run</p>
<script>
  r.textContent = "blocked";
  const t = window.__TAURI_INTERNALS__;
  t?.invoke("page_open_servers", { screen: "list" }).then(() => { r.textContent = "CALLED"; }, () => {});
</script>
```

## 风险点

- `ChatView.tsx` 根节点外包一层：确认拖放上传、消息列表高度、输入框布局不变。
- `Markdown.tsx` 无引用路径现在也会传 `remarkPlugins`：确认数组是模块级常量，长对话生成时不会反复解析。

## 提交

功能一个提交，spec 与任务文档按仓库惯例分开。每次提交前先征得用户同意。
