import { applyAppearance } from "@pika/shell-ui/appearance";
import { listenForShortcuts } from "./shortcuts";

// Runs in every frame of the shell view. The top page defines the host (chrome/main.ts); the shell-ui pages in
// its frames look for it on their own window.
const chrome = window.top;
if (chrome && chrome !== window) {
  let back = () => {};
  if (new URLSearchParams(location.search).has("chrome")) {
    back = () => chrome.pikaShell.desktop?.serverMenu.close();
  } else {
    applyAppearance(chrome.pikaChrome.appearance);
  }
  window.pikaShell = {
    ...chrome.pikaShell,
    rendered: () => chrome.pikaChrome.rendered(window),
    onBack: (listener) => {
      back = listener;
      return () => {};
    },
  };
  listenForShortcuts({ back: () => back(), openServers: () => chrome.pikaShell.desktop?.serverMenu.open("list") });
}
