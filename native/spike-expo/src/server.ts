import { File, Paths } from "expo-file-system";
import { router } from "expo-router";
import { useSyncExternalStore } from "react";

import PikaWebView from "../modules/pika-webview";

type Servers = { servers: string[]; origin: string | null };

const file = new File(Paths.document, "servers.json");
let state: Servers = file.exists ? JSON.parse(file.textSync()) : { servers: [], origin: null };
const listeners = new Set<() => void>();

function save(next: Servers) {
  state = next;
  file.write(JSON.stringify(next));
  for (const listener of listeners) listener();
}

export function useServers(): Servers {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export async function connect(origin: string) {
  // The web app renders without its own sidebar and header for this profile.
  await PikaWebView.setCookies(origin, ["pika_embed=1; Path=/; Max-Age=31536000; SameSite=Lax"]);
  save({ servers: state.servers.includes(origin) ? state.servers : [...state.servers, origin], origin });
  resetTo("/topics");
}

export function resetTo(href: "/topics" | "/sign-in" | "/servers") {
  if (router.canDismiss()) router.dismissAll();
  router.replace(href);
}

export async function signOut() {
  await api("/api/auth/sign-out", { method: "POST", body: {} });
  await endSession();
}

/** Also runs when the page signed itself out: it still holds the old account's state. */
export async function endSession() {
  await PikaWebView.closePage();
  resetTo("/sign-in");
}

/** Every request borrows the page's own login; Expo's cookie store only knows the default web view profile. */
export async function api<T>(path: string, init?: { method: string; body: unknown }): Promise<T> {
  const origin = state.origin ?? "";
  const response = await fetch(origin + path, {
    method: init?.method,
    body: init && JSON.stringify(init.body),
    credentials: "omit",
    headers: { cookie: (await PikaWebView.getCookie(origin)) ?? "", origin, "content-type": "application/json" },
  });
  if (response.status === 401) await endSession();
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.json();
}
