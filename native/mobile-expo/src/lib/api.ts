import PikaWebView from "../../modules/pika-webview";

export const MIN_MOBILE_API_VERSION = 1;
export const MOBILE_EMBED_COOKIE =
  "pika_embed=mobile; Path=/; Max-Age=31536000; SameSite=Lax";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export type ServerHealth = {
  ok: boolean;
  version?: string;
  mobileApi?: number;
};

export type AccountPreferences = {
  themeMode: "light" | "dark" | "system";
  themePreset: string;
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

export async function checkServerHealth(origin: string): Promise<ServerHealth> {
  const response = await fetch(`${origin}/api/health`, {
    method: "GET",
    credentials: "omit",
    headers: { accept: "application/json" },
  });
  if (!response.ok) {
    throw new ApiError(response.status, `/api/health: HTTP ${response.status}`);
  }
  const data = (await response.json()) as Partial<ServerHealth>;
  return {
    ok: data.ok === true,
    version: typeof data.version === "string" ? data.version : undefined,
    mobileApi: typeof data.mobileApi === "number" ? data.mobileApi : undefined,
  };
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
    headers?: Record<string, string>;
    signal?: AbortSignal;
  },
): Promise<T> {
  const cookie = await PikaWebView.getCookie(origin);
  const headers: Record<string, string> = {
    accept: "application/json",
    origin,
    ...init?.headers,
  };
  if (cookie) {
    headers.cookie = cookie;
  }
  const hasBody = init?.body !== undefined;
  if (hasBody && !headers["content-type"]) {
    headers["content-type"] = "application/json";
  }

  const response = await fetch(`${origin}${path}`, {
    method: init?.method ?? "GET",
    credentials: "omit",
    headers,
    body: hasBody ? JSON.stringify(init.body) : undefined,
    signal: init?.signal,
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
    throw new ApiError(401, `${path}: unauthorized`, "UNAUTHENTICATED");
  }

  if (!response.ok) {
    let code: string | undefined;
    try {
      const payload = (await response.json()) as {
        error?: { code?: string };
      };
      code = payload.error?.code;
    } catch {
      // Response body is not JSON.
    }
    throw new ApiError(response.status, `${path}: HTTP ${response.status}`, code);
  }

  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export async function getAccountPreferences(
  origin: string,
): Promise<AccountPreferences> {
  return apiFetch<AccountPreferences>(origin, "/api/account/preferences");
}
