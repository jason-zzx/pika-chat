import PikaWebView from "../../modules/pika-webview";

export type ServerEntry = {
  id: string;
  name: string;
  url: string;
};

export type StoredServerState = {
  servers: ServerEntry[];
  lastServerId: string | null;
};

export type ThemeMode = "light" | "dark" | "system";

/** SharedPreferences("pika") keys — identical to the Capacitor Android app. */
export const PREF_KEYS = {
  state: "state",
  appearanceMode: "appearance_mode",
  appearancePreset: "appearance_preset",
  connectedSince: "connected_since",
  temporaryTopic: "temporary_topic",
} as const;

export function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (!parsed.hostname) return null;
  return parsed.origin;
}

export function parseServerState(raw: string | null): StoredServerState {
  if (!raw) return { servers: [], lastServerId: null };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") {
      return { servers: [], lastServerId: null };
    }
    const obj = parsed as { servers?: unknown; lastServerId?: unknown };
    const servers: ServerEntry[] = Array.isArray(obj.servers)
      ? obj.servers.filter(
          (entry): entry is ServerEntry =>
            typeof entry === "object" &&
            entry !== null &&
            typeof (entry as ServerEntry).id === "string" &&
            typeof (entry as ServerEntry).name === "string" &&
            typeof (entry as ServerEntry).url === "string",
        )
      : [];
    const lastServerId =
      typeof obj.lastServerId === "string" && obj.lastServerId.length > 0
        ? obj.lastServerId
        : null;
    return { servers, lastServerId };
  } catch {
    return { servers: [], lastServerId: null };
  }
}

export async function readAppearance(): Promise<{
  mode: ThemeMode;
  preset: string;
}> {
  const [rawMode, rawPreset] = await Promise.all([
    PikaWebView.getPref(PREF_KEYS.appearanceMode),
    PikaWebView.getPref(PREF_KEYS.appearancePreset),
  ]);
  const mode: ThemeMode =
    rawMode === "light" || rawMode === "dark" || rawMode === "system"
      ? rawMode
      : "system";
  const preset =
    rawPreset && /^[a-z0-9-]{1,32}$/.test(rawPreset) ? rawPreset : "default";
  return { mode, preset };
}

export async function writeAppearance(
  mode: ThemeMode,
  preset: string,
): Promise<void> {
  await Promise.all([
    PikaWebView.setPref(PREF_KEYS.appearanceMode, mode),
    PikaWebView.setPref(PREF_KEYS.appearancePreset, preset),
  ]);
}
