import type { NotificationTap } from "../../modules/pika-webview";
import type { ResumeTopicEntry } from "./storage";

export const RESUME_TOPIC_TTL_MS = 30 * 60 * 1000;

export function isAuthPath(path: string): boolean {
  return /^\/(?:sign-in|sign-up|setup|two-factor)(?:\/|[?#]|$)/.test(path);
}

export function assistantIdOfPath(path: string): string | null {
  return /^\/assistant\/([\w-]+)(?:[/?#]|$)/.exec(path)?.[1] ?? null;
}

/**
 * Resolves the cold-start WebView path purely from local preferences so
 * `ChatPage` can mount immediately without waiting for `GET /api/assistants`.
 *
 * Priority:
 * 1. The notification of this server that the user tapped.
 * 2. The page sign-in continued to, unless it is just `/`.
 * 3. Last active non-temporary topic if backgrounded <= 30 min ago on this server.
 * 4. Last selected assistant draft (`/assistant/<aid>`) on this server.
 * 5. Root `/` (server redirects deleted topics/assistants automatically;
 *    `/` renders `<ChatView />` picking the first assistant with no picker in mobile embed).
 */
export function resolveColdStartPath(input: {
  serverId: string;
  notificationTarget: NotificationTap | null;
  explicitPath?: string;
  resumeTopic: ResumeTopicEntry | null;
  lastAssistantId: string | null;
  now: number;
}): string {
  const {
    serverId,
    notificationTarget,
    explicitPath,
    resumeTopic,
    lastAssistantId,
    now,
  } = input;
  if (notificationTarget?.serverId === serverId) {
    return notificationTarget.path;
  }
  if (explicitPath && explicitPath !== "/") {
    return explicitPath;
  }
  if (
    resumeTopic &&
    resumeTopic.serverId === serverId &&
    now - resumeTopic.backgroundedAt >= 0 &&
    now - resumeTopic.backgroundedAt <= RESUME_TOPIC_TTL_MS
  ) {
    return `/assistant/${encodeURIComponent(resumeTopic.assistantId)}/${encodeURIComponent(resumeTopic.topicId)}`;
  }
  if (lastAssistantId) {
    return `/assistant/${encodeURIComponent(lastAssistantId)}`;
  }
  return "/";
}
