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
  // Whether this is the full app, and whether the server is the one on this computer.
  isFullApp: boolean;
  isLocal: boolean;
};
declare const __APP_VERSION__: string;

// The view starts on about:blank.
if (location.origin === __PIKA__.origin) {
  const openServers = (screen: "list" | "add") => void invoke("page_open_servers", { screen });
  const backListeners = new Set<() => void>();
  Object.assign(window, {
    pikaNative: {
      serverName: __PIKA__.serverName,
      appVersion: __APP_VERSION__,
      connectedSince: __PIKA__.connectedSince,
      // The shell notifies of what it tracks.
      notify: () => {},
      showServerMenu: (anchor: { x: number; y: number }) => void invoke("page_show_server_menu", { anchor }),
      openServers,
      setTemporaryTopic: (id: string | null) => void invoke("page_set_temporary_topic", { id }),
      trackGeneration: (id: string) => void invoke("page_track_generation", { id }),
      clearTrackedGenerations: () => void invoke("page_clear_tracked_generations"),
      mcpOAuth: {
        prepare: async () => ({ kind: "desktop", port: await invoke("page_prepare_oauth") }),
        open: async ({ authorizationUrl, requestId }: { authorizationUrl: string; requestId: string }) => {
          const ticket = await invoke("page_open_oauth", { authorizationUrl, requestId });
          return ticket && { ticket, requestId };
        },
        cancel: () => void invoke("page_cancel_oauth"),
      },
      navigation: {
        setCanGoBack: () => {},
        onBack: (listener: () => void) => {
          backListeners.add(listener);
          return () => {
            backListeners.delete(listener);
          };
        },
      },
      desktop: {
        platform: __PIKA__.platform,
        getSettings: () => invoke("page_settings"),
        setCloseAction: (action: string) => invoke("page_set_close_action", { action }),
        setNotificationsEnabled: (enabled: boolean) => invoke("page_set_notifications_enabled", { enabled }),
        setHotkey: async (hotkey: string | null) => ({ ok: await invoke("page_set_hotkey", { hotkey }) }),
        getStorageUsage: () => invoke("page_storage_usage"),
        clearStorage: (category: string) => invoke("page_clear_storage", { category }),
        openLocalDataFolder: __PIKA__.isFullApp ? () => invoke("page_open_local_data_folder") : undefined,
        checkForUpdates: () => invoke("page_check_for_updates"),
        openDevTools: () => invoke("page_open_dev_tools"),
        openDesktopLog: () => invoke("page_open_log"),
        setDeveloperMode: (enabled: boolean) => invoke("page_set_developer_mode", { enabled }),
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
  if (__PIKA__.isLocal) {
    // The shell signs in to its own server. It sees only real navigations, so the router must not go there by itself.
    for (const name of ["pushState", "replaceState"] as const) {
      const change = history[name].bind(history);
      history[name] = (data, unused, url) => {
        if (url && /^\/(sign-in|setup)(\/|$)/.test(new URL(url, location.href).pathname)) return location.assign(url);
        change(data, unused, url);
      };
    }
  }
}
