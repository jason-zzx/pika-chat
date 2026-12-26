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

export type ResumeTopicEntry = {
  serverId: string;
  assistantId: string;
  topicId: string;
  backgroundedAt: number;
};

/** SharedPreferences("pika") keys — existing keys match Capacitor Android identically. */
const PREF_KEYS = {
  state: "state",
  appearanceMode: "appearance_mode",
  appearancePreset: "appearance_preset",
  connectedSince: "connected_since",
  resumeTopic: "resume_topic",
  lastAssistantByServer: "last_assistant_by_server",
} as const;

export function normalizeOrigin(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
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

export async function readServerState(): Promise<StoredServerState> {
  const raw = await PikaWebView.getPref(PREF_KEYS.state);
  return parseServerState(raw);
}

export async function writeServerState(
  state: StoredServerState,
): Promise<void> {
  await PikaWebView.setPref(
    PREF_KEYS.state,
    JSON.stringify({
      servers: state.servers,
      ...(state.lastServerId && { lastServerId: state.lastServerId }),
    }),
  );
}

export async function readConnectedSince(): Promise<number> {
  const raw = await PikaWebView.getPref(PREF_KEYS.connectedSince);
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export async function writeConnectedSince(timestampMs: number): Promise<void> {
  await PikaWebView.setPref(PREF_KEYS.connectedSince, String(timestampMs));
}

export async function readResumeTopic(): Promise<ResumeTopicEntry | null> {
  const raw = await PikaWebView.getPref(PREF_KEYS.resumeTopic);
  return raw ? (JSON.parse(raw) as ResumeTopicEntry) : null;
}

export async function writeResumeTopic(
  entry: ResumeTopicEntry | null,
): Promise<void> {
  await PikaWebView.setPref(
    PREF_KEYS.resumeTopic,
    entry ? JSON.stringify(entry) : null,
  );
}

export async function readLastAssistant(
  serverId: string,
): Promise<string | null> {
  const raw = await PikaWebView.getPref(PREF_KEYS.lastAssistantByServer);
  if (!raw) return null;
  const map = JSON.parse(raw) as Record<string, string>;
  return map[serverId] ?? null;
}

export async function writeLastAssistant(
  serverId: string,
  assistantId: string | null,
): Promise<void> {
  const raw = await PikaWebView.getPref(PREF_KEYS.lastAssistantByServer);
  const map: Record<string, string> = raw
    ? (JSON.parse(raw) as Record<string, string>)
    : {};
  if (assistantId) {
    map[serverId] = assistantId;
  } else {
    delete map[serverId];
  }
  await PikaWebView.setPref(
    PREF_KEYS.lastAssistantByServer,
    JSON.stringify(map),
  );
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
