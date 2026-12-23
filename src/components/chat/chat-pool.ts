"use client";

import { Chat } from "@ai-sdk/react";
import { APICallError } from "ai";

import { ChatTransport, stopDirectTurn } from "@/lib/demo/transport";

import { newId } from "@/lib/id";
import { stopChatStream } from "@/lib/api/chat";
import { generationStreamUrl } from "@/lib/api/generation";
import { deleteTopicBestEffort } from "@/lib/api/topic";
import type { ChatDataParts, ChatUIMessage } from "@/lib/schemas/chat";
import { mcpCallProgressSchema } from "@/lib/schemas/extension-tools";
import {
  markTopicStreaming,
  resetStreamingTopics,
  unmarkTopicStreaming,
} from "@/lib/streaming-topics";

/**
 * Chat instance pool.
 *
 * `useChat` recreates its `Chat` whenever the `id` changes and drops the old
 * one without stopping it — the fetch keeps streaming in the background but
 * the accumulated messages and the streaming status become unreachable, so
 * returning to a topic mid-stream showed nothing until the history refetch
 * suddenly delivered the finished reply. The pool instead owns one `Chat`
 * per chat id ("draft" or a topic id): navigating away keeps the instance
 * (and its live stream) alive, and navigating back hands the same instance
 * to `useChat({ chat })`, which resubscribes to the still-accumulating
 * messages and the "streaming" status.
 *
 * Lifecycle: an entry is evicted when no ChatView is attached AND the chat
 * is idle (ready/error, no active regeneration), so the pool size stays
 * bounded by the number of live background streams. Finished streams are
 * evicted on detach; the next visit reseeds from the (already invalidated)
 * history query.
 *
 * Callback dispatch is two-level: module-level handlers (stream bookkeeping,
 * query invalidation via the registered bridge, sidebar status store) run
 * even when no view is attached; the attached ChatView's handlers run
 * afterwards for view-local effects (URL adoption, attachment restore).
 *
 * Resume scope is no longer the SPA session alone: the server owns the turn
 * (see `src/server/ai/generation-runner.ts`), so a refresh/closed tab only
 * drops this subscription. The view discovers the still-running generation
 * and re-attaches through the SDK's reconnect path
 * (`prepareReconnectToStreamRequest`), which replays the current answer state
 * into the placeholder message by id.
 */

export type ChatPoolViewHandlers = {
  onData: (part: { type: string; data?: unknown }) => void;
  onFinish: (event: { isError: boolean }) => void;
};

export type PoolEntry = {
  chat: Chat<ChatUIMessage>;
  /** The Chat instance's own id, fixed at creation. A draft's entry is
   * re-keyed to the created topic id, but the Chat keeps calling itself
   * "draft" — so the reconnect target must be looked up by this id, not by
   * the entry's current key. */
  chatId: string;
  /** Effective topic: known at creation for topic chats, at `data-topic`
   * for drafts. Drives the sidebar status store and the finish-time query
   * invalidation. */
  topicId: string | null;
  /** Durable generation id: the Stop handle and SDK reconnect target.
   * Retained across a network error so the turn can be re-adopted. */
  generationId: string | null;
  /** A reconnect request is open: dedupes discovery-driven re-attempts. */
  resumeInFlight: boolean;
  /** A send or reconnect request is live on this entry's Chat stream. Tracked
   * explicitly so a brand-new draft counts immediately at `noteSendStarted`,
   * before `data-topic` arrives or the SDK flips `chat.status`. */
  sendActive: boolean;
  /** Stop before data-topic is deferred; a pending approval keeps reading
   * until its final card arrives. Both suppress finish notifications. */
  stopRequested: "announce" | "approval" | null;
  /** Running regeneration loops. A regeneration updates messages outside the
   * Chat stream (manual fetch loop), so `chat.status` stays "ready"; a
   * nonzero count keeps the entry alive and the sidebar icon on until the
   * last loop's teardown. */
  regenActive: number;
  /** Which topic's history was last seeded into this chat. Lives on the
   * entry (not the view) so eviction discards it: a re-acquired chat starts
   * empty and must be reseeded, while a surviving entry must not be reseeded
   * over its live or newer messages. */
  seededFor: string | null;
  /** The last history snapshot (`messages` array) the seed effect accounted
   * for: written into this chat, or passed over because the chat's own
   * messages were newer. An explicit reseed clears `seededFor` only, so it
   * waits for the next snapshot instead of writing back the cache it is
   * refreshing. */
  seededFrom: ChatUIMessage[] | null;
  temporary: boolean;
  discarded: boolean;
  view: ChatPoolViewHandlers | null;
};

/**
 * App-level side effects the pool cannot perform itself (it must stay
 * hook-free). Registered once by ChatPoolBridge under AppProviders; left
 * null in unit tests that render ChatView without the bridge.
 */
type ChatPoolBridge = {
  /** A send's topic is known: refresh the tree and pick up its title. */
  onTopicAnnounced: (topic: ChatDataParts["topic"]) => void;
  invalidateAfterFinish: (topicId: string | null) => void;
  /** A turn ended on its own (not stopped, not a dropped connection). */
  notifyReplyFinished: (topicId: string, isError: boolean) => void;
  /** Whether any non-temporary local stream is currently active. */
  onGeneratingChange?: (active: boolean) => void;
  /** This page now follows a non-temporary turn; reported once its id is known. */
  onGenerationFollowed?: (generationId: string) => void;
  onApprovalsChanged?: () => void;
};

const entries = new Map<string, PoolEntry>();
let bridge: ChatPoolBridge | null = null;
let lastReportedGenerating = false;

function syncGeneratingState(): void {
  const active = [...entries.values()].some(
    (entry) =>
      !entry.discarded &&
      !entry.temporary &&
      (entry.sendActive || entry.regenActive > 0),
  );
  if (active === lastReportedGenerating) {
    return;
  }
  lastReportedGenerating = active;
  bridge?.onGeneratingChange?.(active);
}

function followGeneration(entry: PoolEntry, generationId: string): void {
  entry.generationId = generationId;
  if (!entry.temporary) {
    bridge?.onGenerationFollowed?.(generationId);
  }
}

function createTransport(entry: PoolEntry) {
  return new ChatTransport({
    api: "/api/chat",
    prepareSendMessagesRequest: ({ messages, body }) => ({
      body: {
        ...body,
        message: messages[messages.length - 1],
        // Per-action idempotency key (chat task §4, G2): the view mints one id
        // per user action and reuses it, so a retry of that same action can be
        // recognized by the server and a lost confirmation can be resolved by
        // request id instead of re-sending the model call.
        requestId:
          typeof body?.["requestId"] === "string"
            ? body["requestId"]
            : newId(),
      },
    }),
    // Reconnect goes to the generation stream, not to `/api/chat`: the server
    // replays the current answer state and continues the same turn.
    prepareReconnectToStreamRequest: () => {
      // Bind to the instance, not its immutable SDK id: multiple draft-created
      // chats can coexist with id="draft" after moving to different topic keys.
      const generationId = entry.generationId;
      return generationId ? { api: generationStreamUrl(generationId) } : {};
    },
  });
}

// --- Entry lifecycle -----------------------------------------------------

function isBusy(entry: PoolEntry): boolean {
  const status = entry.chat.status;
  return (
    status === "submitted" ||
    status === "streaming" ||
    entry.regenActive > 0
  );
}

// `sendActive` also covers a resume's reconnect round-trip, during which the
// SDK keeps `chat.status` "ready".
function maybeEvict(entry: PoolEntry) {
  if (entry.view !== null || entry.sendActive || isBusy(entry)) {
    return;
  }
  // Defer past the commit: topic navigations remount ChatView under React
  // StrictMode, which runs effect cleanup → setup back-to-back (detach →
  // re-attach the same chat). A synchronous eviction would drop the chat
  // the just-remounted view renders; the deferred check sees the re-attach.
  // A real switch-away has no re-attach, so eviction still fires.
  queueMicrotask(() => {
    if (entry.view !== null || entry.sendActive || isBusy(entry)) {
      return;
    }
    for (const [key, value] of entries) {
      if (value === entry) {
        entries.delete(key);
      }
    }
  });
}

function createEntry(chatId: string): PoolEntry {
  const entry: PoolEntry = {
    // Assigned below; the callbacks close over `entry` before `chat` exists,
    // but they only run once a stream starts — long after construction.
    chat: null as unknown as Chat<ChatUIMessage>,
    chatId,
    topicId: chatId === "draft" ? null : chatId,
    generationId: null,
    resumeInFlight: false,
    sendActive: false,
    stopRequested: null,
    regenActive: 0,
    seededFor: null,
    seededFrom: null,
    temporary: false,
    discarded: false,
    view: null,
  };
  entry.chat = new Chat<ChatUIMessage>({
    id: chatId,
    transport: createTransport(entry),
    onData: (part) => {
      if (entry.discarded) {
        return;
      }
      if (part.type === "data-approvals") noteApprovalsChanged();
      if (part.type === "data-topic") {
        const { topicId, streamId } = part.data;
        if (entry.temporary && entry.view === null) {
          // The user left before the server announced the temporary topic id:
          // discard and delete immediately instead of streaming or notifying.
          entry.topicId = topicId;
          entry.discarded = true;
          discardChat(topicId);
          void deleteTopicBestEffort(topicId);
          return;
        }
        entry.topicId = topicId;
        // `streamId` is the durable generation id (the server's task handle):
        // it drives the Stop button and the reconnect URL.
        followGeneration(entry, streamId);
        // A draft's send becomes this topic: move the entry off its send key
        // so a later visit to the topic URL resumes this very chat.
        const key = [...entries].find(([, value]) => value === entry)?.[0];
        if (key !== undefined) {
          entries.delete(key);
          entries.set(topicId, entry);
        }
        if (!entry.stopRequested) {
          markTopicStreaming(topicId);
        } else if (!stopDirectTurn(streamId)) {
          // A direct turn keeps its subscription until the stopped answer is
          // saved. For a site turn, abort locally now and refresh after Stop
          // settles, when discovery can see whether the turn is still active.
          void entry.chat.stop();
          const refresh = () => {
            entry.seededFor = null;
            bridge?.invalidateAfterFinish(topicId);
          };
          void stopChatStream(streamId).then(refresh, refresh);
        }
        if (!entry.temporary) {
          bridge?.onTopicAnnounced(part.data);
        }
      }
      entry.view?.onData(part);
    },
    onFinish: (event) => {
      if (entry.discarded) {
        return;
      }
      const stoppedOnAnnounce = entry.stopRequested === "announce" && entry.generationId !== null;
      const stopped = stoppedOnAnnounce || entry.stopRequested === "approval";
      const direct = !!event.message?.metadata?.localModelId;
      entry.stopRequested = null;
      entry.sendActive = false;
      // The SDK calls onError AND onFinish for a response-body disconnect.
      // Keeping the target only in onError loses it again in this callback.
      if (!event.isDisconnect) {
        entry.generationId = null;
      }
      if (entry.topicId) {
        unmarkTopicStreaming(entry.topicId);
      }
      // Reseed stopped placeholders and reconcile direct previews with the
      // saved outcome and server-issued tool cards. Only a deferred site stop
      // has a separate Stop call responsible for the refresh.
      if (stopped || direct) entry.seededFor = null;
      if (!stoppedOnAnnounce || direct) bridge?.invalidateAfterFinish(entry.topicId);
      if (
        entry.topicId &&
        !entry.temporary &&
        !stopped &&
        !event.isAbort &&
        !event.isDisconnect
      ) {
        bridge?.notifyReplyFinished(entry.topicId, event.isError);
      }
      syncGeneratingState();
      try {
        entry.view?.onFinish({ isError: event.isError });
      } finally {
        maybeEvict(entry);
      }
    },
    onError: () => {
      if (entry.discarded) {
        return;
      }
      entry.sendActive = false;
      // A pre-stream failure never reaches onFinish. The generation target is
      // KEPT: a network drop says nothing about the server-side turn, which
      // may still be running — discovery will re-adopt it through the same
      // reconnect URL. Only the local "streaming" mark is dropped, because
      // the server's active list is the authority for the sidebar spinner.
      if (entry.topicId) {
        unmarkTopicStreaming(entry.topicId);
      }
      syncGeneratingState();
      maybeEvict(entry);
    },
  });
  return entry;
}

/** Get-or-create the pooled chat for a chat id ("draft", a draft send's key,
 * or a topic id). */
export function acquireChat(chatId: string): PoolEntry {
  let entry = entries.get(chatId);
  if (!entry) {
    entry = createEntry(chatId);
    entries.set(chatId, entry);
  }
  return entry;
}

/**
 * Record that this chat's messages were seeded from `topicId`'s history.
 * Mutations of the pooled entry live in this module: the React Compiler
 * forbids writes to render-scoped objects from callbacks and effects.
 */
export function markChatSeeded(entry: PoolEntry, topicId: string): void {
  entry.seededFor = topicId;
}

/** Record the history snapshot the seed effect accounted for (`seededFrom`). */
export function markHistorySeen(
  entry: PoolEntry,
  messages: ChatUIMessage[],
): void {
  entry.seededFrom = messages;
}

/** Force the next history arrival to reseed this chat (regen/delete paths). */
export function clearChatSeeded(entry: PoolEntry): void {
  entry.seededFor = null;
}

/**
 * True while a send stream or a regeneration owns the chat's messages — the
 * history seed must not clobber them with a stale fetch, and no reconnect may
 * open a second consumer beside it. Skipping the seed deliberately leaves the
 * seed guard unset: the finish-time invalidation then reseeds once with the
 * persisted (canonical) view.
 */
export function hasLiveChat(chatId: string): boolean {
  const entry = entries.get(chatId);
  return entry !== undefined && isBusy(entry);
}

/**
 * Attach the mounted ChatView's handlers. The returned cleanup detaches and
 * evicts the entry when the chat is idle (a busy entry outlives the view so
 * the stream can finish in the background).
 */
export function attachChatView(
  chatId: string,
  view: ChatPoolViewHandlers,
): () => void {
  const entry = acquireChat(chatId);
  entry.view = view;
  return () => {
    if (entry.view === view) {
      entry.view = null;
    }
    // Evict only when the entry is still registered under THIS chat id. A
    // draft entry migrates to its topic id on `data-topic`, and React runs
    // this cleanup (for the superseded send key) right before the view
    // re-attaches under the topic id — evicting here would swap the live
    // chat for a fresh empty one.
    if (entries.get(chatId) === entry) {
      maybeEvict(entry);
    }
  };
}

/**
 * Marks a send started and returns the key its chat lives under from now on.
 * A draft's chat leaves the shared "draft" key at once: a view that opens a
 * fresh draft before `data-topic` (New topic, another assistant) must get an
 * empty chat, not this in-flight one.
 */
export function noteSendStarted(chatId: string, temporary = false): string {
  const entry = acquireChat(chatId);
  entry.temporary = temporary;
  entry.sendActive = true;
  // The send's own target arrives with its `data-topic`; one kept from an
  // earlier dropped connection names an earlier turn, never this one. Until
  // then, a Stop is deferred (`deferStopUntilAnnounced`).
  entry.generationId = null;
  // Existing-topic sends know their topic immediately; drafts mark on
  // `data-topic` when the topic id arrives.
  if (entry.topicId) {
    markTopicStreaming(entry.topicId);
  }
  syncGeneratingState();
  if (chatId !== "draft") {
    return chatId;
  }
  const sendKey = `draft:${newId()}`;
  entries.delete(chatId);
  entries.set(sendKey, entry);
  return sendKey;
}

/**
 * Stop pressed while this chat's send has not announced its generation yet
 * (no `data-topic`): there is no id to stop, and aborting the fetch would
 * leave the admitted turn running server-side. Records the request for the
 * `data-topic` handler, which acts on it even with no view attached, and
 * returns true; false when the turn already has an id to stop.
 */
export function deferStopUntilAnnounced(entry: PoolEntry): boolean {
  if (!entry.sendActive || entry.generationId !== null) {
    return false;
  }
  entry.stopRequested = "announce";
  if (entry.topicId) {
    unmarkTopicStreaming(entry.topicId);
  }
  return true;
}

/** Don't abort the SDK reader before the server's not-executed result. The
 * SDK ignores remote abort chunks, so also reseed the stopped outcome. */
export function retainApprovalStreamOnStop(entry: PoolEntry, id: string): boolean {
  if (!entry.sendActive || entry.generationId !== id) return false;
  const waiting = entry.chat.messages.some((message) => message.parts.some((part) => {
    if (part.type !== "tool-mcpCall" || part.state !== "output-available") return false;
    const progress = mcpCallProgressSchema.safeParse(part.output).data;
    return progress?.status === "awaiting-approval" && progress.generationId === id;
  }));
  if (waiting) entry.stopRequested = "approval";
  return waiting;
}

/** A transient invalidation sent to subscribers of sends, edits and resumes. */
export function noteApprovalsChanged() {
  bridge?.onApprovalsChanged?.();
}

/** A regeneration runs outside the Chat stream; bracket it explicitly. */
export function noteRegenStarted(chatId: string): void {
  const entry = acquireChat(chatId);
  entry.regenActive += 1;
  if (entry.topicId) {
    markTopicStreaming(entry.topicId);
  }
  syncGeneratingState();
}

/**
 * The manual loop owns this generation: publishing the target keeps the
 * discovery-driven SDK resume from opening a SECOND consumer of the same
 * answer while the loop updates the message list itself.
 */
export function noteRegenGeneration(
  chatId: string,
  generationId: string,
): void {
  followGeneration(acquireChat(chatId), generationId);
}

/**
 * `ownGenerationId` is the finishing regeneration's own generation (when its
 * POST got that far): a regeneration that never started must not release
 * another one's target or its running flags.
 *
 * `terminal` is the stream's last terminal chunk type. Only `finish` / `error`
 * notify, mirroring the Chat `onFinish` rule: a stop (`abort`), a broken
 * stream (none) or a pre-stream failure stays silent.
 */
export function noteRegenFinished(
  chatId: string,
  terminal?: "finish" | "error" | "abort",
  ownGenerationId?: string | null,
): void {
  const entry = entries.get(chatId);
  if (!entry) {
    return;
  }
  entry.regenActive = Math.max(0, entry.regenActive - 1);
  // The manual loop is over, so it no longer follows the turn. Releasing the
  // target lets discovery re-adopt a still-running generation (the loop can
  // die from a network error while the server keeps producing).
  if (ownGenerationId && entry.generationId === ownGenerationId) {
    entry.generationId = null;
  }
  if (entry.topicId && entry.regenActive === 0) {
    unmarkTopicStreaming(entry.topicId);
  }
  // Same refresh as a send's finish: the history is fetched even when no view
  // shows the topic, or the next visit seeds the pre-regeneration cache and
  // the seed guard then blocks the refetch carrying the new version.
  bridge?.invalidateAfterFinish(entry.topicId);
  if (
    entry.topicId &&
    !entry.temporary &&
    (terminal === "finish" || terminal === "error")
  ) {
    bridge?.notifyReplyFinished(entry.topicId, terminal === "error");
  }
  syncGeneratingState();
  maybeEvict(entry);
}

/**
 * What a reconnect attempt asks of its caller. "empty": the server answered
 * 204, nothing is live; "refused": the server rejected the reconnect
 * (401/403/404/410), so the generation must not be retried. Anything else
 * (finished, busy, network failure with the target kept) resolves undefined.
 */
export type ResumeOutcome = "empty" | "refused";

const REFUSED_RECONNECT_STATUSES = new Set([401, 403, 404, 410]);

/**
 * Attaches this view to a generation the server is already running, and asks
 * the SDK to reconnect. Used after a reload/closed tab: history has been
 * seeded (the placeholder row is in it), so the replayed state lands in that
 * row in place.
 *
 * The reconnect target is kept on a network failure — a dropped connection
 * says nothing about the turn — and only one reconnect per entry is open at a
 * time, so the discovery query can re-attempt safely. `resumeStream` never
 * throws: the SDK records failures as `status === "error"` with `error` set.
 */
export async function resumeGeneration(
  chatId: string,
  generationId: string,
): Promise<ResumeOutcome | undefined> {
  const entry = acquireChat(chatId);
  if (entry.resumeInFlight) {
    return;
  }
  followGeneration(entry, generationId);
  if (entry.topicId !== null) {
    markTopicStreaming(entry.topicId);
  }
  entry.resumeInFlight = true;
  entry.sendActive = true;
  syncGeneratingState();
  try {
    await entry.chat.resumeStream();
  } finally {
    entry.resumeInFlight = false;
    entry.sendActive = false;
    // A 204 or failed reconnect skips onFinish. A Stop on the checkpoint's
    // approval must not carry over to the next send's data-topic.
    if (entry.stopRequested === "approval") entry.stopRequested = null;
    syncGeneratingState();
    maybeEvict(entry);
  }
  if (entry.chat.status === "error") {
    const error = entry.chat.error;
    if (
      !APICallError.isInstance(error) ||
      error.statusCode === undefined ||
      !REFUSED_RECONNECT_STATUSES.has(error.statusCode)
    ) {
      return;
    }
    entry.generationId = null;
    if (entry.topicId !== null) {
      unmarkTopicStreaming(entry.topicId);
    }
    return "refused";
  }
  if (entry.generationId !== generationId) {
    return;
  }
  // No finish chunk arrived and the SDK reported nothing to read: the server
  // had no live turn (204). Nothing was replayed.
  entry.generationId = null;
  if (entry.topicId !== null) {
    unmarkTopicStreaming(entry.topicId);
  }
  return "empty";
}

/** Test hook: the reconnect URL the SDK would open for a chat id. */
export function reconnectTargetFor(chatId: string): string | null {
  const entry = entries.get(chatId) ??
    [...entries.values()].find(candidate => candidate.chatId === chatId);
  return entry?.generationId ?? null;
}

/** Drops a deleted topic's pooled chat and streaming indicator. */
export function discardChat(topicId: string): void {
  unmarkTopicStreaming(topicId);
  for (const [key, entry] of entries) {
    if (key === topicId || entry.topicId === topicId) {
      entry.discarded = true;
      entry.generationId = null;
      entry.sendActive = false;
      entry.regenActive = 0;
      entries.delete(key);
    }
  }
  syncGeneratingState();
}

/** Register the app-level bridge; returns the dispose function. */
export function configureChatPool(api: ChatPoolBridge): () => void {
  bridge = api;
  lastReportedGenerating = false;
  syncGeneratingState();
  return () => {
    if (bridge === api) {
      bridge = null;
      lastReportedGenerating = false;
    }
  };
}

/** Test hook: drop all module state between tests. */
export function resetChatPool(): void {
  entries.clear();
  bridge = null;
  lastReportedGenerating = false;
  resetStreamingTopics();
}
