declare global {
  interface WindowEventMap {
    "pika-shortcut": CustomEvent<string>;
  }
}

type Actions = {
  back: () => void;
  openServers: () => void;
  zoom?: (zoom: "in" | "out" | "reset") => void;
};

/** Stands in for the shortcuts and the context menu of the browser engine. On macOS, the menu bar has the keys and tells
 * about them with `pika-shortcut` events (src-tauri/src/menus.rs). */
export function listenForShortcuts({ back, openServers, zoom }: Actions) {
  const shortcuts: Record<string, (() => void) | undefined> = {
    R: () => location.reload(),
    "Shift+L": openServers,
    "=": () => zoom?.("in"),
    "+": () => zoom?.("in"),
    "Shift++": () => zoom?.("in"),
    "-": () => zoom?.("out"),
    "0": () => zoom?.("reset"),
  };

  addEventListener("contextmenu", (event) => event.preventDefault());
  addEventListener(
    "mouseup",
    (event) => {
      if (event.button !== 3 && event.button !== 4) return;
      event.preventDefault();
      if (event.button === 3) back();
    },
    true,
  );
  if (navigator.platform.startsWith("Mac")) {
    addEventListener("pika-shortcut", ({ detail }) => (detail === "back" ? back() : shortcuts[detail]?.()));
    return;
  }

  addEventListener(
    "keydown",
    (event) => {
      const isAlt = event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey;
      const isBack = event.key === "BrowserBack" || (isAlt && event.key === "ArrowLeft");
      const isForward = event.key === "BrowserForward" || (isAlt && event.key === "ArrowRight");
      if (!isBack && !isForward) return;
      event.preventDefault();
      event.stopPropagation();
      if (isBack) back();
    },
    true,
  );
  // After the page, which can record these as the global shortcut.
  addEventListener("keydown", (event) => {
    if (event.defaultPrevented || !event.ctrlKey || event.altKey || event.metaKey) return;
    const run = shortcuts[(event.shiftKey ? "Shift+" : "") + event.key.toUpperCase()];
    if (!run) return;
    event.preventDefault();
    run();
  });
}
