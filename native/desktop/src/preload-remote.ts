import { observePageTheme } from "@pika/shell-ui/page-theme";
import { contextBridge, ipcRenderer } from "electron";

const argument = (prefix: string) => process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
const serverName = decodeURIComponent(argument("--pika-server-name=") ?? "");
const connectedSince = Number(argument("--pika-connected-since=") ?? 0);

contextBridge.exposeInMainWorld("pikaNative", {
  serverName,
  appVersion: __APP_VERSION__,
  connectedSince,
  notify: (input: { title: string; body: string; path: string }) => ipcRenderer.send("native:notify", input),
  showServerMenu: (anchor: { x: number; y: number }) => ipcRenderer.send("native:showServerMenu", anchor),
  openServers: (screen: "list" | "add") => ipcRenderer.send("native:openServers", screen),
  setTemporaryTopic: (topicId: string | null) => ipcRenderer.send("native:temporaryTopic", topicId),
  ...(process.platform === "darwin" && {
    shareLink: (input: { title: string; url: string }) => ipcRenderer.send("native:shareLink", input),
    shareFile: (file: { name: string; type: string; data: ArrayBuffer }) => ipcRenderer.send("native:shareFile", file),
  }),
  ...(window === window.top && location.origin === argument("--pika-origin=") && {
    mcpOAuth: {
      prepare: () => ipcRenderer.invoke("native:mcpOAuth:prepare"),
      open: (input: { authorizationUrl: string; requestId: string }) => ipcRenderer.invoke("native:mcpOAuth:open", input),
      cancel: () => ipcRenderer.send("native:mcpOAuth:cancel"),
    },
  }),
  navigation: {
    setCanGoBack: (canGoBack: boolean) => ipcRenderer.send("native:navState", { canGoBack }),
    onBack: (listener: () => void) => {
      const handler = () => listener();
      ipcRenderer.on("native:back", handler);
      return () => {
        ipcRenderer.removeListener("native:back", handler);
      };
    },
  },
  desktop: {
    platform: process.platform as "win32" | "linux" | "darwin",
    getSettings: () => ipcRenderer.invoke("native:desktop:getSettings"),
    setCloseAction: (action: "tray" | "quit") => ipcRenderer.invoke("native:desktop:setCloseAction", action),
    setNotificationsEnabled: (enabled: boolean) =>
      ipcRenderer.invoke("native:desktop:setNotificationsEnabled", enabled),
    setHotkey: (accelerator: string | null) => ipcRenderer.invoke("native:desktop:setHotkey", accelerator),
    getStorageUsage: () => ipcRenderer.invoke("native:desktop:getStorageUsage"),
    clearStorage: (category: "webCache" | "updaterCache" | "logsAndTemp") =>
      ipcRenderer.invoke("native:desktop:clearStorage", category),
    openLocalDataFolder: () => ipcRenderer.invoke("native:desktop:openLocalDataFolder"),
    checkForUpdates: () => ipcRenderer.invoke("native:desktop:checkForUpdates"),
    openDevTools: () => ipcRenderer.invoke("native:desktop:openDevTools"),
    openDesktopLog: () => ipcRenderer.invoke("native:desktop:openDesktopLog"),
    setDeveloperMode: (enabled: boolean) => ipcRenderer.invoke("native:desktop:setDeveloperMode", enabled),
  },
});

if (window === window.top) {
  observePageTheme((theme) => ipcRenderer.send("native:theme", theme));
}
