import { observePageTheme } from "@pika/shell-ui/page-theme";
import { invoke } from "@tauri-apps/api/core";
import { receiveDroppedFiles } from "./dropped-files";
import { listenForShortcuts } from "./shortcuts";

// The shell runs this script inside a function that takes the server it opened (src-tauri/src/page.rs).
declare const __PIKA__: {
  origin: string;
  platform: "win32" | "linux" | "darwin";
  serverName: string;
  connectedSince: number;
};
declare const __APP_VERSION__: string;

// The view starts on about:blank.
if (location.origin === __PIKA__.origin) {
  const openServers = (screen: "list" | "add") => void invoke("page_open_servers", { screen });
  const backListeners = new Set<() => void>();
  const usage = { localDataBytes: 0, webCacheBytes: 0, updaterCacheBytes: 0, logsAndTempBytes: 0 };
  Object.assign(window, {
    pikaNative: {
      serverName: __PIKA__.serverName,
      appVersion: __APP_VERSION__,
      connectedSince: __PIKA__.connectedSince,
      notify: () => {},
      showServerMenu: (anchor: { x: number; y: number }) => void invoke("page_show_server_menu", { anchor }),
      openServers,
      setTemporaryTopic: (id: string | null) => void invoke("page_set_temporary_topic", { id }),
      navigation: {
        setCanGoBack: () => {},
        onBack: (listener: () => void) => {
          backListeners.add(listener);
          return () => {
            backListeners.delete(listener);
          };
        },
      },
      // TODO(M3, M4): notifications, storage, updates and logs. Until then the settings page shows fixed values.
      desktop: {
        platform: __PIKA__.platform,
        getSettings: async () => ({
          ...(await invoke<object>("page_settings")),
          notificationsEnabled: false,
          developerMode: false,
        }),
        setCloseAction: (action: string) => invoke("page_set_close_action", { action }),
        setNotificationsEnabled: async () => {},
        setHotkey: async (hotkey: string | null) => ({ ok: await invoke("page_set_hotkey", { hotkey }) }),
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
  listenForShortcuts({
    back: () => (backListeners.size > 0 ? backListeners.forEach((listener) => listener()) : history.back()),
    openServers: () => openServers("list"),
    zoom: (zoom) => void invoke("page_zoom", { zoom }),
  });
  observePageTheme((theme) => void invoke("page_theme", { theme }));
  if (__PIKA__.platform === "linux") receiveDroppedFiles();
}
