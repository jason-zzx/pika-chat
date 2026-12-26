import PikaWebView from "../../modules/pika-webview";
import type { ThemeMode } from "./storage";

export const MIN_MOBILE_API_VERSION = 1;
export const CONNECT_TIMEOUT_MS = 5_000;
export const MOBILE_EMBED_COOKIE =
  "pika_embed=mobile; Path=/; Max-Age=31536000; SameSite=Lax";

export type ServerHealth = {
  ok: boolean;
  version?: string;
  mobileApi?: number;
};

export type SessionUser = {
  id: string;
  name: string;
  role: "super_admin" | "admin" | "user";
  isGuest: boolean;
};

export type AssistantSummary = {
  id: string;
  name: string;
  icon: string;
  topicCount: number;
  memoryEnabled: boolean;
  knowledgeEnabled: boolean;
};

export type TopicSummary = {
  id: string;
  title: string;
  isFavorite: boolean;
  temporary: boolean;
  createdAt: string;
  updatedAt: string;
};

export type GenerationSummary = {
  id: string;
  topicId: string | null;
  assistantId: string | null;
  status: string;
  pendingApprovalIds?: string[];
};

export type SearchTopicHit = TopicSummary & {
  assistantId: string;
};

export type SearchMessageHit = {
  messageId: string;
  groupId: string;
  topicId: string;
  assistantId: string;
  topicTitle: string;
  role: "user" | "assistant";
  snippet: string;
  createdAt: string;
};

let unauthorizedHandler: ((origin: string) => void) | null = null;

export function setUnauthorizedHandler(
  handler: ((origin: string) => void) | null,
): void {
  unauthorizedHandler = handler;
}

/**
 * Splits a combined `Set-Cookie` header string safely without breaking on the
 * comma inside `Expires=Wed, 21 Oct 2015 07:28:00 GMT`.
 */
export function splitSetCookieHeader(header: string): string[] {
  return header
    .split(/,(?=\s*[^;=,\s]+=)/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/** Ensures `pika_embed=mobile` is persisted in the origin's WebView profile before mounting WebView. */
export async function ensureMobileEmbedCookie(origin: string): Promise<void> {
  await PikaWebView.setCookies(origin, [MOBILE_EMBED_COOKIE]);
}

function httpError(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}

function withTimeout(
  timeoutMs: number | undefined,
  externalSignal?: AbortSignal,
): { signal: AbortSignal | undefined; cleanup: () => void } {
  if (!timeoutMs) {
    return { signal: externalSignal, cleanup: () => {} };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return {
    signal: controller.signal,
    cleanup: () => clearTimeout(timer),
  };
}

export async function checkServerHealth(
  origin: string,
  options?: { timeoutMs?: number },
): Promise<ServerHealth> {
  const { signal, cleanup } = withTimeout(options?.timeoutMs);
  try {
    const response = await fetch(`${origin}/api/health`, {
      method: "GET",
      credentials: "omit",
      headers: { accept: "application/json" },
      signal,
    });
    if (!response.ok) {
      throw httpError(response.status, `/api/health: HTTP ${response.status}`);
    }
    const data = (await response.json()) as Partial<ServerHealth>;
    return {
      ok: data.ok === true,
      version: typeof data.version === "string" ? data.version : undefined,
      mobileApi:
        typeof data.mobileApi === "number" ? data.mobileApi : undefined,
    };
  } finally {
    cleanup();
  }
}

export function isServerCompatible(health: ServerHealth): boolean {
  return (
    health.ok &&
    typeof health.mobileApi === "number" &&
    health.mobileApi >= MIN_MOBILE_API_VERSION
  );
}

/**
 * Authenticated API request using the origin's isolated WebView Profile cookie.
 * Uses `credentials: "omit"` so Android's process-wide default cookie jar never leaks across ports.
 */
export async function apiFetch<T>(
  origin: string,
  path: string,
  init?: {
    method?: string;
    body?: unknown;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<T> {
  const cookie = await PikaWebView.getCookie(origin);
  const hasBody = init?.body !== undefined;
  const headers: Record<string, string> = {
    accept: "application/json",
    origin,
    ...(cookie ? { cookie } : undefined),
    ...(hasBody ? { "content-type": "application/json" } : undefined),
  };

  const { signal, cleanup } = withTimeout(init?.timeoutMs, init?.signal);
  try {
    const response = await fetch(`${origin}${path}`, {
      method: init?.method ?? "GET",
      credentials: "omit",
      headers,
      body: hasBody ? JSON.stringify(init.body) : undefined,
      signal,
    });

    const rawSetCookie = response.headers.get("set-cookie");
    if (rawSetCookie) {
      const setCookies = splitSetCookieHeader(rawSetCookie);
      if (setCookies.length > 0) {
        await PikaWebView.setCookies(origin, setCookies);
      }
    }

    if (response.status === 401) {
      unauthorizedHandler?.(origin);
      throw httpError(401, `${path}: unauthorized`);
    }
    if (!response.ok) {
      throw httpError(response.status, `${path}: HTTP ${response.status}`);
    }
    if (response.status === 204) {
      return undefined as T;
    }
    return (await response.json()) as T;
  } finally {
    cleanup();
  }
}

export async function getSession(
  origin: string,
  options?: { timeoutMs?: number },
): Promise<SessionUser | null> {
  const raw = await apiFetch<{
    user?: {
      id?: string;
      username?: string | null;
      email?: string | null;
      name?: string | null;
      role?: string | null;
      isAnonymous?: boolean;
      banned?: boolean;
    };
  } | null>(origin, "/api/auth/get-session", {
    timeoutMs: options?.timeoutMs,
  });
  const u = raw?.user;
  if (!u || typeof u.id !== "string" || u.banned) {
    return null;
  }
  const role: SessionUser["role"] =
    u.role === "super_admin" || u.role === "admin" ? u.role : "user";
  const displayName =
    [u.username, u.email, u.name].find(
      (v): v is string => typeof v === "string" && v.length > 0,
    ) ?? "Account";
  return {
    id: u.id,
    name: displayName,
    role,
    isGuest: u.isAnonymous === true,
  };
}

export async function signOutServer(origin: string): Promise<void> {
  await apiFetch<unknown>(origin, "/api/auth/sign-out", {
    method: "POST",
    body: {},
  });
}

export async function getAccountPreferences(
  origin: string,
): Promise<{ themeMode: ThemeMode; themePreset: string }> {
  return apiFetch(origin, "/api/account/preferences");
}

export async function updateAccountPreferences(
  origin: string,
  input: { mode: ThemeMode; preset: string },
): Promise<void> {
  await apiFetch<unknown>(origin, "/api/account/preferences", {
    method: "PATCH",
    body: {
      themeMode: input.mode,
      themePreset: input.preset,
    },
  });
}

export async function listAssistants(
  origin: string,
): Promise<{ assistants: AssistantSummary[] }> {
  return apiFetch(origin, "/api/assistants");
}

export async function deleteAssistant(
  origin: string,
  assistantId: string,
): Promise<void> {
  await apiFetch<void>(
    origin,
    `/api/assistants/${encodeURIComponent(assistantId)}`,
    { method: "DELETE" },
  );
}

export async function listFavoriteTopics(
  origin: string,
  assistantId: string,
): Promise<{ topics: TopicSummary[] }> {
  return apiFetch(
    origin,
    `/api/assistants/${encodeURIComponent(assistantId)}/topics/favorites`,
  );
}

export async function listTopicPage(
  origin: string,
  assistantId: string,
  cursor: string | null,
): Promise<{ topics: TopicSummary[]; nextCursor: string | null }> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : "";
  return apiFetch(
    origin,
    `/api/assistants/${encodeURIComponent(assistantId)}/topics${query}`,
  );
}

export async function setTopicFavorite(
  origin: string,
  topicId: string,
  favorite: boolean,
): Promise<TopicSummary> {
  return apiFetch(origin, `/api/topics/${encodeURIComponent(topicId)}/favorite`, {
    method: "PATCH",
    body: { favorite },
  });
}

export async function renameTopic(
  origin: string,
  topicId: string,
  title: string,
): Promise<TopicSummary> {
  return apiFetch(origin, `/api/topics/${encodeURIComponent(topicId)}`, {
    method: "PATCH",
    body: { title },
  });
}

export async function deleteTopic(
  origin: string,
  topicId: string,
): Promise<void> {
  await apiFetch<void>(origin, `/api/topics/${encodeURIComponent(topicId)}`, {
    method: "DELETE",
  });
}

export async function listActiveGenerations(
  origin: string,
): Promise<{ generations: GenerationSummary[] }> {
  return apiFetch(origin, "/api/chat/generations?active=true");
}

export async function searchWorkspace(
  origin: string,
  query: string,
  signal?: AbortSignal,
): Promise<{ topics: SearchTopicHit[]; messages: SearchMessageHit[] }> {
  return apiFetch(origin, `/api/search?q=${encodeURIComponent(query)}`, {
    signal,
  });
}

export async function getDemoUsage(origin: string): Promise<{
  model: { used: number; limit: number };
  search: { used: number; limit: number };
  upload: { used: number; limit: number };
}> {
  return apiFetch(origin, "/api/demo/usage");
}
