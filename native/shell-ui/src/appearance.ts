import type { ShellAppearance } from "./host";

/** Gives a shell page the last server's appearance before its first frame. Call it from a document-start script. */
export function applyAppearance(appearance: ShellAppearance) {
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
  const applyDark = () =>
    document.documentElement.classList.toggle(
      "dark",
      appearance.mode === "dark" || (appearance.mode === "system" && systemDark.matches),
    );
  const apply = () => {
    // "default" and presets this build does not know match no [data-theme] block: base tokens apply.
    document.documentElement.dataset.theme = appearance.preset;
    applyDark();
    systemDark.addEventListener("change", applyDark);
  };
  // WebKit runs document-start scripts once <html> exists, Chromium before that.
  if (document.documentElement) {
    apply();
    return;
  }
  const observer = new MutationObserver(() => {
    if (!document.documentElement) return;
    observer.disconnect();
    apply();
  });
  observer.observe(document, { childList: true });
}
