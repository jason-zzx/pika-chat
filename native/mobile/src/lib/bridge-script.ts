import type { PikaWebViewRole } from "../../modules/pika-webview";

export type BridgeScriptOptions = {
  role: PikaWebViewRole;
  serverName: string;
  appVersion: string;
  connectedSince: number;
  /** Initial CSS rule for `adoptedStyleSheets` (empty string for named presets). */
  initialDynamicCss: string;
};

/** Messages that reach React Native. Kotlin consumes the others, such as `notify` or `file`, itself. */
export type WebToNativeMessage =
  | { type: "ready" }
  | { type: "canGoBack"; value: boolean }
  | { type: "showServerMenu" }
  | { type: "openServers"; screen: "list" | "add" }
  | { type: "openHub" }
  | { type: "openNativeRoute"; href: string }
  | { type: "chatState"; state: MobileChatState }
  | { type: "draftKeys"; keys: string[] }
  | { type: "listSheet"; reqId: number; payload: MobileListSheetRequest }
  | { type: "toolsSheetOpen"; sessionId: number; snapshot: MobileToolsSnapshot }
  | {
      type: "toolsSheetUpdate";
      sessionId: number;
      snapshot: MobileToolsSnapshot;
    }
  | { type: "toolsSheetClose"; sessionId: number }
  | {
      type: "imageParamsSheet";
      reqId: number;
      payload: MobileImageParamsRequest;
    }
  | {
      type: "previewImage";
      reqId: number;
      payload: MobileImagePreviewRequest;
    };

export type NativeToWebMessage =
  | { type: "back" }
  | { type: "hostEvent"; event: MobileHostEvent }
  | { type: "rpcResult"; reqId: number; result: unknown }
  | { type: "toolsSheetAction"; sessionId: number; action: MobileToolsAction }
  | { type: "toolsSheetClosed"; sessionId: number };

/**
 * Builds the document-start JavaScript injected into the main frame of a
 * `PikaWebView`. Runs before any page script executes.
 *
 * Role contract (Kotlin drops messages of other roles as well):
 * - All 3 roles (`chat` | `embed` | `auth`) receive required base `pikaNative`
 *   methods so shared components (e.g. ChatPoolBridge calling `notify`) never
 *   throw TypeError; Kotlin filters non-chat messages silently.
 * - `chat` receives `setGenerating` and `setTemporaryTopic`, `embed` receives
 *   `mcpOAuth` and downloads from `a[download]` links to the server's files, and
 *   both receive `shareLink`, `shareFile`, `saveFile` and downloads of blobs.
 * - Only `role === "chat"` receives `window.pikaNative.mobile` (with queued
 *   host events, single-flight modal RPCs, live tools sheet session, draft/chat
 *   state reporters) and the 4-condition opt-in swipe guard.
 */
export function buildBridgeScript(options: BridgeScriptOptions): string {
  return `(function(){
  var cfg = ${JSON.stringify(options)};
  var post = function(msg) { pikaNativeHost.postMessage(JSON.stringify(msg)); };
  var backListeners = new Set();
  var hostEventListeners = new Set();
  var pendingHostEvents = [];
  var chatHasOverlay = false;
  var nextReqId = 1;
  var activeRpc = null;
  var nextSessionId = 1;
  var activeToolsSession = null;
  var oauthCalls = new Map();
  var nextOauthCall = 1;

  // Dynamic theme sheet via adoptedStyleSheets: sits after page <link> rules
  // in the cascade and avoids first-frame flicker.
  var dynamicSheet = null;
  var applyDynamicCss = function(css) {
    if (typeof CSSStyleSheet === "undefined" || !("adoptedStyleSheets" in document)) return;
    if (!dynamicSheet) {
      dynamicSheet = new CSSStyleSheet();
      document.adoptedStyleSheets = document.adoptedStyleSheets.concat([dynamicSheet]);
    }
    dynamicSheet.replaceSync(css || "");
  };
  if (cfg.initialDynamicCss) {
    applyDynamicCss(cfg.initialDynamicCss);
  }

  pikaNativeHost.onmessage = function(ev) {
    var msg;
    try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "back") {
      backListeners.forEach(function(fn) { fn(); });
      return;
    }
    if (msg.type === "applyDynamicTheme") {
      applyDynamicCss(typeof msg.css === "string" ? msg.css : "");
      return;
    }
    if (msg.type === "hostEvent" && msg.event) {
      if (hostEventListeners.size === 0) {
        pendingHostEvents.push(msg.event);
      } else {
        hostEventListeners.forEach(function(fn) { fn(msg.event); });
      }
      return;
    }
    if (msg.type === "rpcResult") {
      if (activeRpc && activeRpc.reqId === msg.reqId) {
        var resolver = activeRpc.resolve;
        activeRpc = null;
        resolver(msg.result);
      }
      return;
    }
    if (msg.type === "toolsSheetAction") {
      if (activeToolsSession && activeToolsSession.id === msg.sessionId) {
        activeToolsSession.onAction(msg.action);
      }
      return;
    }
    if (msg.type === "toolsSheetClosed") {
      if (activeToolsSession && activeToolsSession.id === msg.sessionId) {
        var onClose = activeToolsSession.onClose;
        activeToolsSession = null;
        onClose();
      }
      return;
    }
    if (msg.type === "mcpOAuthResult") {
      var pending = oauthCalls.get(msg.call);
      if (!pending) return;
      oauthCalls.delete(msg.call);
      if (msg.failed) pending.reject(new Error("Could not start MCP OAuth"));
      else pending.resolve(msg.result);
    }
  };

  var startModalRpc = function(type, payload) {
    // Modals block background clicks; single-flight guard drops rapid double-taps.
    if (activeRpc) return Promise.resolve(null);
    var reqId = nextReqId++;
    return new Promise(function(resolve) {
      activeRpc = { reqId: reqId, resolve: resolve };
      post({ type: type, reqId: reqId, payload: payload });
    });
  };

  var base = {
    serverName: cfg.serverName,
    appVersion: cfg.appVersion,
    connectedSince: cfg.connectedSince,
    notify: function(input) {
      post({ type: "notify", title: String(input && input.title || ""), body: String(input && input.body || ""), path: String(input && input.path || "/") });
    },
    showServerMenu: function() {
      post({ type: "showServerMenu" });
    },
    openServers: function(screen) {
      post({ type: "openServers", screen: screen === "add" ? "add" : "list" });
    },
    navigation: Object.freeze({
      setCanGoBack: function(value) {
        chatHasOverlay = Boolean(value);
        post({ type: "canGoBack", value: chatHasOverlay });
      },
      onBack: function(listener) {
        backListeners.add(listener);
        return function() { backListeners.delete(listener); };
      }
    })
  };

  if (cfg.role !== "auth") {
    // Kotlin pairs the header with the ArrayBuffer that directly follows it.
    var postFile = function(action, file) {
      post({ type: "file", action: action, name: file.name });
      pikaNativeHost.postMessage(file.data);
    };
    base.shareLink = function(input) { post({ type: "shareLink", title: input.title, url: input.url }); };
    base.shareFile = function(file) { postFile("share", file); };
    base.saveFile = function(file) { postFile("save", file); };

    // The WebView has no downloads of its own: it ignores blobs, and would open other links as a page.
    document.addEventListener("click", function(ev) {
      var a = ev.target instanceof Element ? ev.target.closest("a[download]") : null;
      if (!a) return;
      if (a.protocol === "blob:") {
        ev.preventDefault();
        // Streamdown revokes the URL right after its click, which a fetch that has begun survives.
        fetch(a.href)
          .then(function(res) { return res.arrayBuffer(); })
          .then(function(data) { base.saveFile({ name: a.download, data: data }); });
        return;
      }
      if (cfg.role !== "embed" || a.origin !== location.origin || !/^\\/api\\/files\\/[^/]+$/.test(a.pathname)) return;
      ev.preventDefault();
      post({ type: "download", url: a.href });
    }, true);
  }

  if (cfg.role === "embed") {
    var callOAuth = function(message) {
      return new Promise(function(resolve, reject) {
        var call = nextOauthCall++;
        oauthCalls.set(call, { resolve: resolve, reject: reject });
        post(Object.assign({ call: call }, message));
      });
    };
    base.mcpOAuth = Object.freeze({
      prepare: function() { return callOAuth({ type: "mcpOAuthPrepare" }); },
      open: function(input) {
        return callOAuth({ type: "mcpOAuthOpen", authorizationUrl: input.authorizationUrl, requestId: input.requestId });
      },
      cancel: function() { post({ type: "mcpOAuthCancel" }); }
    });
  }

  if (cfg.role === "chat") {
    base.setGenerating = function(active) { post({ type: "setGenerating", active: Boolean(active) }); };
    base.setTemporaryTopic = function(topicId) { post({ type: "setTemporaryTopic", topicId: topicId || null }); };
    base.mobile = Object.freeze({
      openHub: function() { post({ type: "openHub" }); },
      openNativeRoute: function(href) { post({ type: "openNativeRoute", href: String(href || "") }); },
      onHostEvent: function(listener) {
        hostEventListeners.add(listener);
        if (pendingHostEvents.length > 0) {
          var queued = pendingHostEvents.splice(0, pendingHostEvents.length);
          for (var i = 0; i < queued.length; i++) listener(queued[i]);
        }
        return function() { hostEventListeners.delete(listener); };
      },
      reportChatState: function(state) {
        post({ type: "chatState", state: state });
      },
      reportDraftKeys: function(keys) {
        post({ type: "draftKeys", keys: Array.isArray(keys) ? keys : [] });
      },
      openListSheet: function(payload) {
        return startModalRpc("listSheet", payload);
      },
      openImageParamsSheet: function(payload) {
        return startModalRpc("imageParamsSheet", payload);
      },
      previewImage: function(payload) {
        return startModalRpc("previewImage", payload);
      },
      openToolsSheet: function(snapshot, onAction, onClose) {
        if (activeToolsSession) {
          var prev = activeToolsSession;
          activeToolsSession = null;
          post({ type: "toolsSheetClose", sessionId: prev.id });
        }
        var sessionId = nextSessionId++;
        activeToolsSession = { id: sessionId, onAction: onAction, onClose: onClose };
        post({ type: "toolsSheetOpen", sessionId: sessionId, snapshot: snapshot });
        return {
          update: function(next) {
            if (activeToolsSession && activeToolsSession.id === sessionId) {
              post({ type: "toolsSheetUpdate", sessionId: sessionId, snapshot: next });
            }
          },
          close: function() {
            if (activeToolsSession && activeToolsSession.id === sessionId) {
              activeToolsSession = null;
              post({ type: "toolsSheetClose", sessionId: sessionId });
            }
          }
        };
      }
    });

    var canRightSwipeFrom = function(target) {
      if (chatHasOverlay) return false;
      var sel = window.getSelection ? window.getSelection() : null;
      if (sel && !sel.isCollapsed) return false;
      var el = target instanceof Element ? target : (target && target.parentElement);
      while (el && el !== document.documentElement) {
        var cs = getComputedStyle(el);
        var ox = cs.overflowX;
        if ((ox === "auto" || ox === "scroll") && el.scrollWidth > el.clientWidth + 1 && el.scrollLeft > 0) {
          return false;
        }
        var ta = cs.touchAction || "";
        if (ta === "none" || ta.indexOf("pan-x") !== -1) {
          return false;
        }
        el = el.parentElement;
      }
      return true;
    };

    document.addEventListener("touchstart", function(ev) {
      if (ev.touches && ev.touches.length === 1 && canRightSwipeFrom(ev.target)) {
        post({ type: "swipeAllow", allowed: true });
      }
    }, { capture: true, passive: true });

    var clearSwipe = function() { post({ type: "swipeAllow", allowed: false }); };
    document.addEventListener("touchend", clearSwipe, { capture: true, passive: true });
    document.addEventListener("touchcancel", clearSwipe, { capture: true, passive: true });
  }

  window.pikaNative = Object.freeze(base);
  post({ type: "ready" });
})();`;
}
