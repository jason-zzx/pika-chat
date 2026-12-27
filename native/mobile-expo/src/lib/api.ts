import PikaWebView from "../../modules/pika-webview";
import type { ThemeMode } from "./storage";

export const MIN_MOBILE_API_VERSION = 1;
export const CONNECT_TIMEOUT_MS = 5_000;
const MUTATION_TIMEOUT_MS = 30_000;
export const MOBILE_EMBED_COOKIE =
  "pika_embed=mobile; Path=/; Max-Age=31536000; SameSite=Lax";

export type ServerHealth = {
  ok: boolean;
  version?: string;
  mobileApi?: number;
  demo?: boolean;
};

export type SessionUser = {
  id: string;
  name: string;
  role: "super_admin" | "admin" | "user";
  twoFactorEnabled: boolean;
};

export type AssistantSummary = {
  id: string;
  name: string;
  icon: string;
  systemPrompt: string | null;
  defaultProviderConfigId: string | null;
  defaultModelId: string | null;
  temperature: number | null;
  topP: number | null;
  contextMessageLimit: number | null;
  memoryEnabled: boolean;
  knowledgeEnabled: boolean;
  topicCount: number;
};

export type AssistantPayload = Omit<
  AssistantSummary,
  "id" | "memoryEnabled" | "knowledgeEnabled" | "topicCount"
>;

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

export type AvailableModel = {
  configId: string;
  configName: string;
  modelId: string;
  provenance: "own" | "shared";
  contextTokens: number;
  inputModalities: string[];
  outputModalities: string[];
  reasoning: boolean;
  vendorKey: string | null;
};

export type ModelPair = {
  providerConfigId: string;
  modelId: string;
};

export type ModelPreferencePurpose =
  | "chat"
  | "title"
  | "compression"
  | "translation";

export type ModelPreferences = Partial<
  Record<ModelPreferencePurpose, ModelPair | null>
>;

export type ShareVisibility = "public" | "instance";

export type ShareSummary = {
  id: string;
  title: string;
  messageCount: number;
  createdAt: string;
  expiresAt: string | null;
  visibility: ShareVisibility;
};

export type MemorySource = {
  messageId: string;
  groupId: string;
  topicId: string;
  title: string;
  role: "user" | "assistant";
  createdAt: string;
};

export type MemoryEntry = {
  id: string;
  version: number;
  content: string;
  source: MemorySource | null;
};

export type FileLimits = {
  maxFileBytes: number;
  directUpload: boolean;
};

export type UploadedFile = { id: string };

export type PresignedUpload = {
  fileId: string;
  post: {
    url: string;
    fields: Record<string, string>;
  };
};

export type KnowledgeCoverage = "text" | "blankPages" | "missingSections";

export type KnowledgeDocument = {
  id: string;
  filename: string;
  sizeBytes: number;
  createdAt: string;
  coverage: KnowledgeCoverage;
};

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly messageKey: string | null;
  readonly params?: Record<string, string | number>;

  constructor(input: {
    status: number;
    message: string;
    code?: string | null;
    messageKey?: string | null;
    params?: Record<string, string | number>;
  }) {
    super(input.message);
    this.name = "ApiError";
    this.status = input.status;
    this.code = input.code ?? null;
    this.messageKey = input.messageKey ?? null;
    this.params = input.params;
  }
}

type ApiErrorBody = {
  code?: string;
  error?: {
    code?: string;
    messageKey?: string;
    params?: Record<string, string | number>;
  };
} | null;

/** Reads Pika's `{ error: { code, messageKey, params } }` and Better Auth's `{ code, message }`. */
export function parseApiErrorBody(
  status: number,
  bodyText: string,
  pathLabel: string,
): ApiError {
  let body: ApiErrorBody = null;
  try {
    body = JSON.parse(bodyText) as ApiErrorBody;
  } catch {
    // Empty or non-JSON body, for example from a reverse proxy.
  }
  return new ApiError({
    status,
    code: body?.error?.code ?? body?.code,
    messageKey: body?.error?.messageKey,
    params: body?.error?.params,
    message: `${pathLabel}: HTTP ${status}`,
  });
}

let unauthorizedHandler: ((origin: string) => void) | null = null;

export function setUnauthorizedHandler(
  handler: ((origin: string) => void) | null,
): void {
  unauthorizedHandler = handler;
}

export function notifyUnauthorized(origin: string): void {
  unauthorizedHandler?.(origin);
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

export function withTimeout(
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
      throw new ApiError({
        status: response.status,
        message: `/api/health: HTTP ${response.status}`,
      });
    }
    const data = (await response.json()) as Partial<ServerHealth>;
    return {
      ok: data.ok === true,
      version: typeof data.version === "string" ? data.version : undefined,
      mobileApi:
        typeof data.mobileApi === "number" ? data.mobileApi : undefined,
      demo: data.demo === true,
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
    /** Skip global 401 sign-out handler (e.g. Better Auth 2FA verify-totp returns 401 INVALID_CODE). */
    ignoreUnauthorized?: boolean;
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

    if (!response.ok) {
      const bodyText = await response.text().catch(() => "");
      if (response.status === 401 && !init?.ignoreUnauthorized) {
        notifyUnauthorized(origin);
      }
      throw parseApiErrorBody(response.status, bodyText, path);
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
      banned?: boolean;
      twoFactorEnabled?: boolean;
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
    twoFactorEnabled: u.twoFactorEnabled === true,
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

export async function listAvailableModels(
  origin: string,
): Promise<AvailableModel[]> {
  return apiFetch(origin, "/api/models");
}

export async function getModelPreferences(
  origin: string,
): Promise<ModelPreferences> {
  return apiFetch(origin, "/api/account/model-preferences");
}

export async function updateModelPreferences(
  origin: string,
  prefs: ModelPreferences,
): Promise<ModelPreferences> {
  return apiFetch(origin, "/api/account/model-preferences", {
    method: "PATCH",
    body: prefs,
  });
}

export async function changePassword(
  origin: string,
  input: { currentPassword: string; newPassword: string },
): Promise<void> {
  await apiFetch<unknown>(origin, "/api/auth/change-password", {
    method: "POST",
    body: {
      currentPassword: input.currentPassword,
      newPassword: input.newPassword,
      revokeOtherSessions: true,
    },
  });
}

export async function enableTwoFactor(
  origin: string,
  password: string,
): Promise<{ totpURI: string; backupCodes: string[] }> {
  return apiFetch(origin, "/api/auth/two-factor/enable", {
    method: "POST",
    body: { password },
    timeoutMs: MUTATION_TIMEOUT_MS,
  });
}

export async function generateTwoFactorQrCode(
  origin: string,
  uri: string,
): Promise<{ dataUrl: string }> {
  return apiFetch(origin, "/api/account/2fa/qrcode", {
    method: "POST",
    body: { uri },
    timeoutMs: MUTATION_TIMEOUT_MS,
  });
}

export async function verifyTwoFactorTotp(
  origin: string,
  code: string,
): Promise<void> {
  await apiFetch<unknown>(origin, "/api/auth/two-factor/verify-totp", {
    method: "POST",
    body: { code },
    ignoreUnauthorized: true,
    timeoutMs: MUTATION_TIMEOUT_MS,
  });
}

export async function revokeOtherSessions(origin: string): Promise<void> {
  await apiFetch<unknown>(origin, "/api/auth/revoke-other-sessions", {
    method: "POST",
    body: {},
    timeoutMs: MUTATION_TIMEOUT_MS,
  });
}

export async function regenerateBackupCodes(
  origin: string,
  password: string,
): Promise<{ backupCodes: string[] }> {
  return apiFetch(origin, "/api/auth/two-factor/generate-backup-codes", {
    method: "POST",
    body: { password },
    timeoutMs: MUTATION_TIMEOUT_MS,
  });
}

export async function disableTwoFactor(
  origin: string,
  password: string,
): Promise<void> {
  await apiFetch<unknown>(origin, "/api/auth/two-factor/disable", {
    method: "POST",
    body: { password },
    timeoutMs: MUTATION_TIMEOUT_MS,
  });
}

export async function listShares(
  origin: string,
): Promise<{ shares: ShareSummary[] }> {
  return apiFetch(origin, "/api/shares");
}

export async function updateShareVisibility(
  origin: string,
  shareId: string,
  visibility: ShareVisibility,
): Promise<{ share: ShareSummary }> {
  return apiFetch(origin, `/api/shares/${encodeURIComponent(shareId)}`, {
    method: "PATCH",
    body: { visibility },
  });
}

export async function revokeShare(
  origin: string,
  shareId: string,
): Promise<void> {
  await apiFetch<void>(origin, `/api/shares/${encodeURIComponent(shareId)}`, {
    method: "DELETE",
  });
}

export async function listAssistants(
  origin: string,
): Promise<{ assistants: AssistantSummary[] }> {
  return apiFetch(origin, "/api/assistants");
}

export async function createAssistant(
  origin: string,
  input: AssistantPayload,
): Promise<AssistantSummary> {
  return apiFetch(origin, "/api/assistants", {
    method: "POST",
    body: input,
    timeoutMs: MUTATION_TIMEOUT_MS,
  });
}

export async function updateAssistant(
  origin: string,
  assistantId: string,
  input: AssistantPayload,
): Promise<AssistantSummary> {
  return apiFetch(origin, `/api/assistants/${encodeURIComponent(assistantId)}`, {
    method: "PATCH",
    body: input,
    timeoutMs: MUTATION_TIMEOUT_MS,
  });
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

export async function listMemories(
  origin: string,
  assistantId: string,
): Promise<MemoryEntry[]> {
  return apiFetch(
    origin,
    `/api/assistants/${encodeURIComponent(assistantId)}/memories`,
  );
}

export async function updateMemory(
  origin: string,
  assistantId: string,
  memoryId: string,
  input: { version: number; content: string },
): Promise<void> {
  await apiFetch<void>(
    origin,
    `/api/assistants/${encodeURIComponent(assistantId)}/memories/${encodeURIComponent(memoryId)}`,
    { method: "PATCH", body: input },
  );
}

export async function deleteMemory(
  origin: string,
  assistantId: string,
  memoryId: string,
  version: number,
): Promise<void> {
  await apiFetch<void>(
    origin,
    `/api/assistants/${encodeURIComponent(assistantId)}/memories/${encodeURIComponent(memoryId)}`,
    { method: "DELETE", body: { version } },
  );
}

export async function getFileLimits(origin: string): Promise<FileLimits> {
  return apiFetch(origin, "/api/files/limits");
}

export async function presignFileUpload(
  origin: string,
  input: { filename: string; mediaType: string; sizeBytes: number },
): Promise<PresignedUpload> {
  return apiFetch(origin, "/api/files/presign", {
    method: "POST",
    body: input,
  });
}

export async function completeFileUpload(
  origin: string,
  fileId: string,
): Promise<UploadedFile> {
  return apiFetch(origin, "/api/files/complete", {
    method: "POST",
    body: { fileId },
  });
}

export async function deleteFile(
  origin: string,
  fileId: string,
): Promise<void> {
  await apiFetch<void>(origin, `/api/files/${encodeURIComponent(fileId)}`, {
    method: "DELETE",
  });
}

export async function listKnowledge(
  origin: string,
  assistantId: string,
): Promise<KnowledgeDocument[]> {
  return apiFetch(
    origin,
    `/api/assistants/${encodeURIComponent(assistantId)}/knowledge`,
  );
}

export async function addKnowledge(
  origin: string,
  assistantId: string,
  fileId: string,
): Promise<KnowledgeDocument> {
  return apiFetch(
    origin,
    `/api/assistants/${encodeURIComponent(assistantId)}/knowledge`,
    { method: "POST", body: { fileId } },
  );
}

export async function deleteKnowledge(
  origin: string,
  assistantId: string,
  documentId: string,
): Promise<void> {
  await apiFetch<void>(
    origin,
    `/api/assistants/${encodeURIComponent(assistantId)}/knowledge/${encodeURIComponent(documentId)}`,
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
