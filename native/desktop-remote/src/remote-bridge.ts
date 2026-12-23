import { observePageTheme } from "@pika/shell-ui/page-theme";
import { invoke } from "@tauri-apps/api/core";

// The shell runs this script inside a function that takes the server it opened (src-tauri/src/page.rs).
declare const __PIKA__: { origin: string; platform: "win32" | "linux" | "darwin"; serverName: string };
declare const __APP_VERSION__: string;

// The view starts on about:blank.
if (location.origin === __PIKA__.origin) {
  const usage = { localDataBytes: 0, webCacheBytes: 0, updaterCacheBytes: 0, logsAndTempBytes: 0 };
  Object.assign(window, {
    pikaNative: {
      serverName: __PIKA__.serverName,
      appVersion: __APP_VERSION__,
      notify: () => {},
      showServerMenu: (anchor: { x: number; y: number }) => void invoke("page_show_server_menu", { anchor }),
      openServers: (screen: "list" | "add") => void invoke("page_open_servers", { screen }),
      // TODO(M3, M4): settings, storage, updates and logs. Until then the settings page shows fixed values.
      desktop: {
        platform: __PIKA__.platform,
        getSettings: async () => ({ closeAction: "quit", hotkey: null, notificationsEnabled: false, developerMode: false }),
        setCloseAction: async () => {},
        setNotificationsEnabled: async () => {},
        setHotkey: async () => ({ ok: false }),
        getStorageUsage: async () => usage,
        clearStorage: async () => usage,
        openLocalDataFolder: async () => {},
        checkForUpdates: async () => {},
        openDevTools: async () => {},
        openDesktopLog: async () => {},
        setDeveloperMode: async () => {},
      },
    },
  });
  observePageTheme((theme) => void invoke("page_theme", { theme }));
}
