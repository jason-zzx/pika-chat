import { applyAppearance } from "@pika/shell-ui/appearance";

// Runs in every frame of the shell view. The top page defines the host (chrome/main.ts); the shell-ui pages in
// its frames look for it on their own window.
const chrome = window.top;
if (chrome && chrome !== window) {
  window.pikaShell = { ...chrome.pikaShell, rendered: () => chrome.pikaChrome.rendered(window) };
  if (!new URLSearchParams(location.search).has("chrome")) applyAppearance(chrome.pikaChrome.appearance);
}
