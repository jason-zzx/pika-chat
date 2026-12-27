import type { AssistantSummary } from "./api";

export type WorkspaceOverlay =
  | { kind: "search" }
  | { kind: "settings-root" }
  | { kind: "settings-general" }
  | { kind: "settings-models" }
  | { kind: "settings-shares" }
  | { kind: "settings-account" }
  | { kind: "settings-about" }
  | { kind: "embed"; href: string }
  | { kind: "assistants-all" }
  | { kind: "assistant-editor"; editing?: AssistantSummary }
  | { kind: "assistant-memory"; assistant: AssistantSummary }
  | { kind: "assistant-knowledge"; assistant: AssistantSummary };

const NATIVE_SETTINGS_ROUTES: Record<string, WorkspaceOverlay> = {
  "/settings": { kind: "settings-root" },
  "/settings/general": { kind: "settings-general" },
  "/settings/models": { kind: "settings-models" },
  "/settings/shares": { kind: "settings-shares" },
  "/settings/account": { kind: "settings-account" },
  "/settings/about": { kind: "settings-about" },
};

/** Caches an embedded settings page may have changed, by its `/settings/<section>`. */
const EMBED_INVALIDATIONS: Record<
  string,
  { chatDomains: MobileInvalidateDomain[]; nativeQueries: string[] }
> = {
  providers: {
    chatDomains: ["models"],
    nativeQueries: ["available-models", "model-preferences"],
  },
  extensions: { chatDomains: ["mcp", "skills"], nativeQueries: [] },
  search: { chatDomains: ["search"], nativeQueries: [] },
  files: { chatDomains: ["files"], nativeQueries: [] },
};

function pathOf(href: string): string {
  return href.split(/[?#]/)[0] ?? href;
}

/**
 * Maps a `/settings/*` href (e.g. clicked inside Chat WebView or ToolsSheet)
 * to either a native settings screen or the ephemeral embed container.
 */
export function resolveWorkspaceOverlayForHref(href: string): WorkspaceOverlay {
  return NATIVE_SETTINGS_ROUTES[pathOf(href)] ?? { kind: "embed", href };
}

/** An embedded page never leaves the section it was opened on, so `href` is enough. */
export function getEmbedInvalidation(href: string) {
  return EMBED_INVALIDATIONS[pathOf(href).split("/")[2] ?? ""];
}
