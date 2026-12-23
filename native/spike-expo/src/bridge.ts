import type { AvailableModel } from "@/lib/schemas/provider";
import type { ComposerModelPick } from "@/stores/composer-store";

export type PageMessage =
  | { type: "canGoBack"; value: boolean }
  | { type: "servers" }
  | { type: "close" }
  | { type: "bar"; color: string; dark: boolean }
  | { type: "pickModel"; call: number; models: AvailableModel[]; value: ComposerModelPick | null };

type Bar = Extract<PageMessage, { type: "bar" }>;

/** The page outlives the screens that show it and only reports changes, so whichever screen is told keeps it. */
export const pageBar: { last: Bar | null } = { last: null };

export type ShellMessage =
  | { type: "back" }
  | { type: "picked"; call: number; value: ComposerModelPick | null };

/** Runs in the page before its own scripts. */
export const bridgeScript = `
  const post = (message) => pikaNativeHost.postMessage(JSON.stringify(message));
  const backListeners = new Set();
  const calls = new Map();
  let nextCall = 0;
  pikaNativeHost.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.type === "back") for (const listener of [...backListeners]) listener();
    if (message.type === "picked") {
      calls.get(message.call)?.(message.value);
      calls.delete(message.call);
    }
  };
  window.pikaNative = Object.freeze({
    closePage: () => post({ type: "close" }),
    serverName: location.host,
    appVersion: "1.3.0",
    notify: () => {},
    showServerMenu: () => post({ type: "servers" }),
    openServers: () => post({ type: "servers" }),
    pickModel: (input) => new Promise((resolve) => {
      calls.set(++nextCall, resolve);
      post({ type: "pickModel", call: nextCall, ...input });
    }),
    navigation: Object.freeze({
      setCanGoBack: (value) => post({ type: "canGoBack", value }),
      onBack: (listener) => {
        backListeners.add(listener);
        return () => backListeners.delete(listener);
      },
    }),
  });
  // The page's theme colors are in formats React Native cannot parse, so let a canvas convert them.
  const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
  const reportBar = () => {
    canvas.fillStyle = getComputedStyle(document.body).getPropertyValue("--sidebar");
    canvas.fillRect(0, 0, 1, 1);
    const [r, g, b] = canvas.getImageData(0, 0, 1, 1).data;
    post({ type: "bar", color: \`rgb(\${r}, \${g}, \${b})\`, dark: r + g + b < 384 });
  };
  document.addEventListener("DOMContentLoaded", () => {
    reportBar();
    new MutationObserver(reportBar).observe(document.documentElement, { attributeFilter: ["class", "data-theme"] });
  });
`;
