import type { PikaWebViewRole } from "../../modules/pika-webview";

export type BridgeScriptOptions = {
  role: PikaWebViewRole;
  serverName: string;
  appVersion: string;
  connectedSince: number;
  /** Initial CSS rule for `adoptedStyleSheets` (empty string for named presets). */
  initialDynamicCss: string;
};

export type WebToNativeMessage =
  | { type: "ready" }
  | { type: "canGoBack"; value: boolean }
  | { type: "notify"; title: string; body: string; path: string }
  | { type: "showServerMenu"; anchor: { x: number; y: number } }
  | { type: "openServers"; screen: "list" | "add" }
  | { type: "openHub" }
  | { type: "openNativeRoute"; href: string }
  | { type: "swipeAllow"; allowed: boolean };

export type NativeToWebMessage =
  | { type: "back" }
  | { type: "applyDynamicTheme"; css: string }
  | { type: "hostEvent"; event: MobileHostEvent };

/**
 * Builds the document-start JavaScript injected into the main frame of a
 * `PikaWebView`. Runs before any page script executes.
 *
 * Role contract (P1):
 * - All 3 roles (`chat` | `embed` | `auth`) receive required base `pikaNative`
 *   methods so shared components (e.g. ChatPoolBridge calling `notify`) never
 *   throw TypeError; Kotlin filters non-chat `notify` silently.
 * - Optional P3 capabilities (`setGenerating`, `setTemporaryTopic`, `shareLink`,
 *   `shareFile`, `saveFile`, `mcpOAuth`) are deliberately omitted in P1.
 * - Only `role === "chat"` receives `window.pikaNative.mobile` (with queued
 *   host events) and the 4-condition opt-in swipe guard.
 */
export function buildBridgeScript(options: BridgeScriptOptions): string {
  return `(function(){
  var cfg = ${JSON.stringify(options)};
  var post = function(msg) { pikaNativeHost.postMessage(JSON.stringify(msg)); };
  var backListeners = new Set();
  var hostEventListeners = new Set();
  var pendingHostEvents = [];
  var chatHasOverlay = false;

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
    }
  };

  var base = {
    serverName: cfg.serverName,
    appVersion: cfg.appVersion,
    connectedSince: cfg.connectedSince,
    notify: function(input) {
      post({ type: "notify", title: String(input && input.title || ""), body: String(input && input.body || ""), path: String(input && input.path || "/") });
    },
    showServerMenu: function(anchor) {
      post({ type: "showServerMenu", anchor: { x: Number(anchor && anchor.x || 0), y: Number(anchor && anchor.y || 0) } });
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

  if (cfg.role === "chat") {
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
