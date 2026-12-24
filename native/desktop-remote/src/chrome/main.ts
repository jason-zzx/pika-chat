import type { PikaShell, ServerMenuData, ShellAppearance, TitlebarState } from "@pika/shell-ui/host";
import { classifyHealth } from "@pika/shell-ui/servers";
import { mountTitlebar } from "@pika/shell-ui/titlebar";
import { invoke } from "@tauri-apps/api/core";

// What belongs below the title bar: a shell page (its query string), the server menu, or nothing.
type Scene = { number: number; appearance: ShellAppearance; page: string | null; menu: ServerMenuData | null };

declare const __APP_VERSION__: string;
declare global {
  interface Window {
    // Whether this is the full app. Set by src-tauri/src/views/mod.rs.
    pikaIsLocal: boolean;
    // Called from src-tauri/src/shell.rs, and by the embedded frames through src/shell-frame.ts.
    pikaChrome: {
      appearance: ShellAppearance;
      show(scene: Scene): void;
      titlebar(state: TitlebarState): void;
      menu(data: ServerMenuData): void;
      rendered(source: Window): void;
    };
  }
}

document.documentElement.lang = navigator.language;

let onTitlebar: (state: TitlebarState) => void = () => {};
let onMenu: (data: ServerMenuData) => void = () => {};
let menuData: ServerMenuData | null = null;

window.pikaShell = {
  appVersion: __APP_VERSION__,
  listServers: () => invoke("list_servers"),
  saveServer: (input) => invoke("save_server", input),
  removeServer: (id) => invoke("remove_server", { id }),
  checkServer: async (url) => {
    const response = await invoke<{ ok: boolean; body: unknown } | null>("check_server", { url });
    return response ? classifyHealth(response.ok, response.body) : { ok: false, reason: "unreachable" };
  },
  connect: (id) => invoke("connect", { id }),
  returnToServer: () => invoke("return_to_server"),
  checkForUpdates: () => invoke("check_for_updates"),
  local: window.pikaIsLocal
    ? { openLog: () => invoke("open_local_log"), getError: () => invoke("local_error") }
    : undefined,
  desktop: {
    setTheme: (theme) => void invoke("set_shell_theme", { theme }),
    getDeveloperMode: () => invoke("developer_mode"),
    setDeveloperMode: (enabled) => invoke("set_developer_mode", { enabled }),
    openDevTools: () => invoke("open_dev_tools"),
    openDesktopLog: () => invoke("open_log"),
    windowControls: {
      minimize: () => void invoke("window_control", { action: "minimize" }),
      toggleMaximize: () => void invoke("window_control", { action: "toggle-maximize" }),
      close: () => void invoke("window_control", { action: "close" }),
      getState: () => invoke("titlebar_state"),
      onState: (listener) => {
        onTitlebar = listener;
        return () => {};
      },
    },
    serverMenu: {
      getData: async () => menuData,
      onData: (listener) => {
        onMenu = listener;
        return () => {};
      },
      select: (id) => void invoke("select_server", { id }),
      open: (screen) => void invoke("open_servers", { screen }),
      close: () => void invoke("close_menu"),
    },
  },
} satisfies PikaShell;

const createFrame = (src: string) => Object.assign(document.createElement("iframe"), { src });

const menuFrame = createFrame("shell/index.html?chrome=menu");
let pageFrame: HTMLIFrameElement | null = null;
let awaited: { scene: number; frame: HTMLIFrameElement } | null = null;

window.pikaChrome = {
  appearance: { mode: "system", preset: "default" },
  titlebar: (state) => onTitlebar(state),
  menu: (data) => onMenu(data),
  show({ number, appearance, page, menu }) {
    window.pikaChrome.appearance = appearance;
    menuData = menu;
    if (awaited?.frame.className) awaited.frame.remove();
    awaited = null;
    // The page so far may still be checking a server. It must not connect to it anymore.
    if (pageFrame?.contentWindow) pageFrame.contentWindow.pikaShell.connect = () => new Promise(() => {});
    if (page !== null) {
      // Stays invisible over the current content until it has rendered.
      const frame = createFrame(`shell/index.html${page}`);
      frame.className = "loading";
      document.body.append(frame);
      awaited = { scene: number, frame };
      return;
    }
    pageFrame?.remove();
    pageFrame = null;
    menuFrame.hidden = !menu;
    if (!menu) return;
    awaited = { scene: number, frame: menuFrame };
    onMenu(menu);
  },
  rendered(source) {
    if (!awaited || awaited.frame.contentWindow !== source) return;
    const { scene, frame } = awaited;
    awaited = null;
    if (frame !== menuFrame) {
      frame.className = "";
      menuFrame.hidden = true;
      pageFrame?.remove();
      pageFrame = frame;
    }
    source.focus();
    // Only now does the shell enlarge this view, so it never uncovers content from the last time.
    void invoke("shell_shown", { scene });
  },
};

await mountTitlebar(window.pikaShell);
// As with the title bars of the system.
for (const button of document.querySelectorAll<HTMLElement>(".titlebar button")) button.tabIndex = -1;
// Tab leaves a shell page after its last element. The page still has to get the keys that follow, such as Escape.
addEventListener("keydown", (event) => {
  const page = (pageFrame ?? menuFrame).contentWindow;
  page?.focus();
  page?.dispatchEvent(new KeyboardEvent("keydown", event));
});
addEventListener("pika-shortcut", ({ type, detail }) => {
  (pageFrame ?? menuFrame).contentWindow?.dispatchEvent(new CustomEvent(type, { detail }));
});
addEventListener("contextmenu", (event) => event.preventDefault());
document.querySelector(".titlebar")?.addEventListener("mousedown", (event) => {
  // Keeps the focus of this document in the frame of the shell page.
  event.preventDefault();
  // WebView2 drags `app-region: drag` areas itself, but passes on clicks that do not move the window.
  if (CSS.supports("-webkit-app-region", "drag")) return;
  if (!(event instanceof MouseEvent) || event.button !== 0) return;
  if (event.target instanceof Element && event.target.closest("button")) return;
  void invoke("window_control", { action: event.detail === 2 ? "toggle-maximize" : "drag" });
});
// A click on the title bar gives this view the keyboard, on WebKitGTK as late as on release. Not every drag ends with
// this event, and after a double click it happens outside the title bar.
window.addEventListener("mouseup", (event) => {
  if (event.target instanceof HTMLIFrameElement) {
    // The engine leaves events over a frame to the frame, but wry makes up those for the side buttons on Linux.
    event.preventDefault();
    event.target.contentWindow?.dispatchEvent(new MouseEvent("mouseup", event));
    return;
  }
  void invoke("window_control", { action: "focus" });
});
menuFrame.hidden = true;
document.body.append(menuFrame);
void invoke("shell_ready");
