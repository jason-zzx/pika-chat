// Injected before any page script. __PIKA__ is replaced with a JSON object by the shell.
(() => {
  const host = __PIKA__;
  if (window !== window.top || location.origin !== host.origin) return;
  const invoke = (command, args) => window.__TAURI_INTERNALS__.invoke(command, args);
  window.pikaNative = {
    serverName: host.serverName,
    appVersion: host.appVersion,
    // The shell posts reply and approval notifications itself (trackGeneration); nothing else calls this.
    notify: () => {},
    trackGeneration: (generationId) => void invoke("track_generation", { generationId }),
    showServerMenu: () => void invoke("open_servers"),
    openServers: () => void invoke("open_servers"),
  };
})();
