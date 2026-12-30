# 预览 iframe 的隔离验证（2026-12-29）

## 方法

- 主站页面照抄 `next.config.ts` 的响应头，在其中逐个创建 `srcdoc` iframe（`sandbox="allow-scripts allow-forms"`），「外部站点」和「CDN」各用一个独立端口并记录收到的请求。
- 桌面端：用与 `native/desktop` 相同版本的 wry 0.58.2 / tao 0.38.0 写最小程序，`on_navigation`、`on_new_window` 照抄 `views/mod.rs` 的判断，运行于系统 WebKitGTK 2.54.5。
- 对照：Chromium headless（Playwright 1248）、系统 Firefox。
- 规划时未实测 macOS、Windows、Android（下文写明依据）。实现后 Android 在模拟器、Windows 在实机验收通过，macOS 仍未实测。

## 结果一：跳转

| 预览页的行为 | 桌面端（Linux）现状 | Chromium / Firefox 现状 | 加固后（三个引擎） |
|---|---|---|---|
| `location.href = 外部` | **不经点击打开系统浏览器** | iframe 内加载外部页 | 拦截 |
| `<meta http-equiv=refresh>` | 同上 | 同上 | 拦截 |
| 内嵌外部 `<iframe>` | 同上 | 同上 | 拦截 |
| 点击普通外链（脚本 `click()`） | 同上 | 同上 | 拦截 |
| 表单提交到外部 | 同上 | 同上 | 拦截 |
| `fetch` / 外部图片 | 请求发出 | 请求发出 | 拦截 |
| `window.open`、`target=_blank` | 沙箱拦截 | 沙箱拦截 | 沙箱拦截 |
| 改写顶层页面地址 | `SecurityError` | `SecurityError` | `SecurityError` |

**加固 = 两层 CSP**：
1. 主站响应头加 `frame-src 'none'`。`about:srcdoc` 不受它限制，但 iframe 之后的任何跳转都会被拦。在 WebKit 里这个检查先于 `on_navigation`，所以原生处理函数根本不会被调用（日志中 0 次）。**因此不需要改原生代码。**
2. 预览文档自带 `<meta>` CSP，限制它发出的请求。

依据而非实测：
- **macOS**：wry 的 WKWebView 实现同样不区分主框架和子框架（`wkwebview/navigation.rs` 的 `navigation_policy`），CSP 检查与 WebKitGTK 同属 WebCore。预期一致。
- **Windows**：`NavigationStarting` 只对主框架触发（微软文档），所以现状是在 iframe 内加载外部页；加固后按 Chromium 的结果拦截。
- **Android**：Chromium 源码 `aw_content_renderer_client.cc` 的 `HandleNavigation` 对子框架的 `http`、`https`、`about` 直接放行，不进 `shouldOverrideUrlLoading`。所以 `srcdoc` 能加载，外部跳转由 CSP 拦截。换成 `blob:` 地址则会进入该回调并被 `PikaWebView.kt` 拒绝，**不能用 `blob:`**。

## 结果二：原生接口

| 平台 | iframe 里能看到什么 | 能否调用 `page_*` 命令 |
|---|---|---|
| Linux（实测） | 没有 `__TAURI_INTERNALS__`、`ipc`、`pikaNative`；但 `webkit.messageHandlers.ipc` 存在，消息能送达，且来源显示为主页面地址 | 不能。Tauri 先核对 invoke key（`webview/mod.rs` `on_message`），而 key 只注入主框架 |
| macOS（按源码） | 同上，脚本仅注入主框架 | 不能，同上 |
| Android（按源码） | 桥只在 `window === top` 时创建，消息处理要求 `isMainFrame` 且来源匹配（`PikaWebView.kt:292-304`） | 不能 |
| Windows（实机已确认不能调用） | WebView2 把初始化脚本注入所有框架，所以 iframe 里有带 key 的 `__TAURI_INTERNALS__`；`pikaNative` 因 `location.origin` 检查不会创建 | 预期不能：自定义协议请求被预览的 `connect-src 'none'` 拦住，且 `Origin: null` 解析失败；后备的 `postMessage` 走框架自己的事件，wry 只监听顶层。微软文档对最后一点没有明确说法 |

主站页面没有 `message` 事件监听，iframe 发来的 `postMessage` 没有接收方。

## 结果三：兼容性问题

| 问题 | 表现 | 处理（已在三个引擎验证） |
|---|---|---|
| `localStorage` / `sessionStorage` | 访问即抛 `SecurityError`，页面脚本中断 | 内存替身 |
| `<a href="#section">` | 相对主站地址解析成跨文档跳转，**预览变成空白或错误页** | 拦截点击，改设 `location.hash`，再 `scrollIntoView`；能滚动，也触发 `hashchange`。只设 `hash` 时，第二次点同一个锚点不会滚动，`#` 和第二次点 `#top` 也不会回到顶部。目标元素取 `:target`。三个引擎实测一致 |
| 外链、站内绝对路径链接 | 同样把预览变成错误页 | 拦截点击，不跳转 |
| 没有 `allow-forms` | Chromium、Firefox 连 `submit` 事件都不触发 | 沙箱加 `allow-forms`，提交由 `form-action 'none'` 拦 |
| `alert` / `confirm` / `prompt` | 静默忽略，`confirm` 返回 `false` | 不处理，已知限制 |
| 死循环脚本 | 三个引擎里主页面都跟着卡住 | 只在点击后运行；刷新应用即恢复 |

## 验证通过的片段

```html
<!doctype html>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' <CDN>; style-src 'unsafe-inline' <CDN>; font-src data: <CDN>; img-src data: blob:; media-src data: blob:; connect-src 'none'; form-action 'none'">
<script>(()=>{
const proto={getItem(k){return Object.hasOwn(this,k)?this[k]:null},setItem(k,v){this[k]=String(v)},removeItem(k){delete this[k]},clear(){for(const k of Object.keys(this))delete this[k]},key(i){return Object.keys(this)[i]??null},get length(){return Object.keys(this).length}};
for(const n of ["localStorage","sessionStorage"])Object.defineProperty(window,n,{value:Object.create(proto)});
addEventListener("click",e=>{const a=e.target.closest?.("a[href]");if(!a||e.defaultPrevented)return;e.preventDefault();const h=a.getAttribute("href");if(h.startsWith("#")){location.hash=h;const el=document.querySelector(":target");if(el)el.scrollIntoView();else if(h==="#"||h==="#top")scrollTo(0,0)}});
})()</script>
<!-- 之后原样拼接用户代码 -->
```

后面接完整 HTML 文档也没问题：第二个 `<!DOCTYPE>` 被忽略，`<html lang>`、`<title>`、`<head>` 里的样式、`<body class>` 都正常生效，且保持标准模式。

锚点目标取 `:target`，不自己解码：`decodeURIComponent` 遇到 `#50%` 这类断链会抛 `URIError`，按 id 查找又会漏掉 `<a name>`。三个引擎各点三次，裸 `%`、中文、编码后的中文、`<a name>`、断链、`#` 和 `#top` 都正确。

监听器挂在 `window` 上，晚于页面自己挂在 `document` 上的监听器，页面调用过 `preventDefault` 的点击不受影响。

## 结果四：真实 CDN

在上述策略下用 Chromium 加载真实地址，均正常运行：Tailwind Play CDN（v3 `cdn.tailwindcss.com`、v4 `@tailwindcss/browser`）、Chart.js（jsDelivr）、ECharts（cdnjs）、three.js（importmap + ES module，unpkg）、React 18 + Babel standalone（unpkg）、Vue 3 运行时编译（unpkg）、Google Fonts。名单外的脚本被拦截。`'unsafe-eval'` 不能去掉，Babel 和 Vue 的运行时编译依赖它。

## 结果五：第二轮复核（针对外部评审意见）

| 问题 | 实测 |
|---|---|
| 渲染器的 `isIncomplete` | 不传 `isAnimating` 时恒为 `false`；传了之后，引用块里未闭合的代码仍是 `false`，且生成期间禁用全部复制、下载按钮 |
| remark 插件判断围栏闭合 | 用真实 Streamdown 测 15 种围栏写法全部正确，含列表、引用、长围栏、`~~~`、结束围栏只写了一半、前后两个内容相同的代码块 |
| 语言名大写 | ` ```HTML ` 不会进入注册为 `html` 的渲染器 |
| 只有 `viewBox` 的 SVG | 三个引擎里都正常铺满（600×400 视口内 533×400），没有塌缩；flex 和 grid 居中都一样 |
| 分栏时的滚动锚定 | 测试页上三个引擎都只偏移 54–132px，关闭后还原。**对真实消息列表不成立**：WebKitGTK 不补偿上方消息的高度变化，见 `design.md` 决定 6 |
| 点击按钮后的文本选区 | 鼠标、触屏、键盘都会保留选区 |
| 预览里的 `<base>` | 被主站继承来的 `base-uri 'none'` 拦住，无需在预览里重复 |
| `srcdoc` 的字符编码 | 恒为 UTF-8，不需要 `<meta charset>` |
| `sandbox` 字面量 | 不触发 i18next 检查，可以直接写 |

验证通过的 remark 插件（放在 `Object.values(defaultRemarkPlugins)` 之前）：

```js
function remarkUnclosedFence() {
  return (tree, file) => {
    const src = String(file);
    (function walk(node) {
      if (node.type === "code") {
        const text = src.slice(node.position.start.offset, node.position.end.offset);
        const fence = /^(`{3,}|~{3,})/.exec(text)?.[1];
        const last = text.slice(text.lastIndexOf("\n") + 1).replace(/^[\s>]*/, "").trimEnd();
        const closed =
          !fence || (text.includes("\n") && last.length >= fence.length && last === fence[0].repeat(last.length));
        if (!closed) node.meta = `${node.meta ?? ""} pika-unclosed`.trim();
      }
      node.children?.forEach(walk);
    })(tree);
  };
}
```
