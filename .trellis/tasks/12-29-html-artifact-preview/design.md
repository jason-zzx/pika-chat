# 设计

## 边界

纯网页端改动，不涉及数据库、API、`native/`。旧版桌面端和 Android 应用连接新服务器后直接可用。

| 文件 | 改动 |
|---|---|
| `next.config.ts` | 非 API 页面的 CSP 追加 `frame-src 'none'` |
| `src/lib/artifact-preview.ts`（新） | `previewKind(language, code)`、`buildPreviewDocument(kind, code)`、CDN 名单、CSP、兼容脚本 |
| `src/components/chat/artifact-preview-context.ts`（新） | `ArtifactPreviewContext`：打开预览的函数，默认 `null` |
| `src/components/chat/ArtifactCodeBlock.tsx`（新） | Streamdown 自定义渲染器：代码块 + 「预览」按钮 |
| `src/components/chat/ArtifactPreviewPanel.tsx`（新） | 预览栏：工具栏 + iframe |
| `src/components/chat/markdown-plugins.ts` | `loaded.base` 加 `renderers`；新增 `remarkUnclosedFence` |
| `src/components/chat/Markdown.tsx`、`citations.ts` | 有无引用两条路径都带上 `remarkUnclosedFence` |
| `src/components/chat/ChatView.tsx` | 预览状态、Provider、分栏容器 |
| `messages/en.json`、`messages/zh-CN.json` | `Chat.ArtifactPreview` |

## 数据流

```
代码块「预览」→ ArtifactPreviewContext(open) → ChatView 状态 { kind, code }
            → ArtifactPreviewPanel → buildPreviewDocument → <iframe srcdoc sandbox>
```

- 状态是 `{ kind, code, run }`。`run` 每次打开或刷新都加一，作 iframe 的 `key`：内容相同也会重新运行，改变窗口宽度则不会。
- 状态保存的是点击那一刻的代码快照。之后重新生成、切换版本、删除消息都不影响已打开的预览。
- iframe 与主页面之间没有任何消息通道。

## 关键决定

### 1. 用 Context 开启，而不是逐处关闭

Context 默认 `null`。`ChatView` 里的 Provider **只包住 `MessageList`**，和 `MessageAvailabilityContext` 放在一起，不能包整个 `ChatView`：HTML 导出和长图从 `ShareSelectionBar` 里渲染，虽然用 Portal 挂到 `body`，仍会继承外层 Context。没有 Provider 的地方天然没有按钮，以后新增渲染场景也默认安全。

`renderers` 放进 `loaded.base` 这个模块级常量，保持 `plugins` 引用稳定，不触发 Streamdown 重新解析。

自定义渲染器会取代默认分支，用 `streamdown` 导出的 `CodeBlock`、`CodeBlockDownloadButton`、`CodeBlockCopyButton` 还原。`StreamdownContext` 的 `controls` 为 `false` 时（导出场景）不渲染任何按钮。本项目只用到 `false` 和默认值，不复制 Streamdown 对 `controls` 对象、`startLine`、`noLineNumbers` 的解析。

`renderers` 的语言是大小写敏感的全等匹配，所以注册 `html`、`svg`、`xml` 及其全大写形式。

### 1a. 判断代码块是否写完

不用渲染器收到的 `isIncomplete`：它依赖 `isAnimating`，本项目没有传，所以恒为 `false`。传了也不行，生成停止后会变回 `false`，截断的代码块仍会出现按钮；而且生成期间整条消息的复制、下载按钮都会被禁用。

改用一个 remark 插件 `remarkUnclosedFence`：遍历 `code` 节点，按 `position` 取出它自己的源文本，最后一行不是匹配的结束围栏就在 `meta` 里追加标记。标记经 Streamdown 自带的 `codeMeta` 变成渲染器的 `meta` 参数，因此这个插件必须排在默认插件**之前**。生成中和被截断是同一个判断，刷新后结果也一样。

没有采用「在 `Markdown.tsx` 里提取末尾未闭合围栏的内容，再与渲染器收到的代码比对」：列表和引用里的代码会去掉缩进，内容对不上；而且要靠 Context 传递不断变化的文本。插件按节点判断，没有这两个问题。

### 2. 用 `srcdoc`，不用 `blob:`

`blob:` 能原生支持锚点，但 Android 的 `shouldOverrideUrlLoading` 会收到它并拒绝，已安装的旧版应用也无法修正。`srcdoc` 的锚点问题由兼容脚本解决。

### 3. 两层 CSP

- 主站 `frame-src 'none'`：管 iframe 的跳转。`about:srcdoc` 不受限。这是防止桌面端打开系统浏览器的唯一手段，删掉它会直接造成安全回退，所以要写进 spec。
- 预览文档的 `<meta>` CSP：管 iframe 内的请求。CDN 一律写全 `https://`，否则 HTTP 部署和本机模式下会同时放行明文地址。`base-uri 'none'` 由主站策略继承，不重复写。必须是文档里第一个元素，用户代码在它之后，无法撤销。

沙箱固定为 `allow-scripts allow-forms`。**不能加 `allow-same-origin`**：`srcdoc` 与主站同源，加了等于没有沙箱。

### 4. 布局只用 CSS 切换

`ChatView` 根节点外包一层 `relative flex`，原来的列加 `min-w-0 flex-1`，预览栏作为第二个子节点：窄屏 `absolute inset-0`，`xl:` 起 `static w-1/2 border-l`。

- iframe 不在 DOM 中移动，跨过断点不会重新加载。
- 相对聊天区定位而不是 `fixed`，安全区、桌面标题栏、访客横幅都由外层处理，不用另写。768–1279px 时侧栏仍然可见可用。
- 外层容器始终存在，打开预览不会重建消息列表和输入框。
- 预览打开时聊天列加 `max-xl:invisible`，被盖住的内容不可聚焦，也不进入无障碍树；布局仍在，滚动位置不丢。

### 5. 关闭与返回键

预览栏带 `data-pika-overlay="open"`，沿用 `src/lib/overlay-dismiss.ts`：返回键派发 Escape，由预览栏的 `onKeyDown` 关闭。分栏形态下后退也先关闭预览，不单独区分。焦点在 iframe 内时主页面收不到 Escape，靠关闭按钮。

打开时焦点移到预览栏；关闭后还给原来的「预览」按钮（`preventScroll`）。

面板容器带 `tabIndex={-1}`。只有用户主动关闭时才归还焦点，自动关闭时不动焦点。

自动关闭：沿用 `shareTopicId` 的写法，在渲染期重置。条件是 `activeTopicId` 变化，或地址里出现搜索跳转参数 `?m=`（窄屏时跳转结果会被预览盖住）。在渲染期而不是跳转回调里关，这样跳转计算位置时布局已经恢复。

打开时清空文本选区：选中文字后点按钮，选区仍会保留，挂在 `body` 上的「引用」浮动按钮会盖在窄屏预览之上。

### 6. 滚动位置

不写补偿代码，依靠浏览器自带的滚动锚定。按本设计的布局实测，在长列表中部打开和关闭分栏，WebKitGTK 2.54、Chromium、Firefox 里代码块只偏移 54–132px，关闭后回到原位。不改 `MessageList`，也就不涉及它的跟随和预留空间逻辑。

贴底跟随时由现有的 ResizeObserver 继续贴底。旧版 Safari 没有滚动锚定，作为已知限制。如果以后要补，只能在 `MessageList` 内部做，从 `ChatView` 直接改 `scrollTop` 会被当成用户滚动。

### 7. 外观

iframe 固定白底和 `color-scheme: light`：生成的页面通常假设白色背景，深色主题下不加会看不清文字。SVG 用 `body{margin:0;height:100vh;display:grid;place-items:center}body>svg{max-width:100vw;max-height:100vh}`，只有 `viewBox`、尺寸过大、尺寸很小三种情况都已验证。

下载用的是原始代码，不是拼了 CSP 和兼容脚本的文档。

## 残余风险

- 白名单 CDN 上任何人都能发布脚本，但脚本同样在沙箱内，也发不出请求。
- CSP 管不到 WebRTC 和 DNS 预取，理论上可带出少量数据。可带出的只有代码本身包含的内容，而且要用户点击才运行，接受。
- Windows 的 `postMessage` 后备通道没有文档定论，由 AC10 确认。如果能调用成功，补救在原生侧：初始化脚本只在顶层框架生效。

## 回滚

删除 `renderers` 即可下线整个功能。`frame-src 'none'` 可以保留，对其他功能没有影响。
