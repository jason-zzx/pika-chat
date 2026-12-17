import "server-only";

import type { RunWeb } from "@/lib/ai/search/tool";
import type { BrowserAnswer, BrowserEvent, BrowserReply, BrowserToolCall } from "@/lib/schemas/browser-work";
import type { ChatUIMessage } from "@/lib/schemas/chat";
import { AppError } from "@/server/errors";

type ExecuteTool = (call: BrowserToolCall, requestSignal: AbortSignal) => Promise<unknown>;

function unavailable() {
  return new AppError("CONFLICT", 409, "generation.notRunning");
}

/** One channel per live generation, attached only to the admitting POST.
 * Nothing here is broadcast, replayed, or carried over to a fresh process. */
export function browserChannel(controller: AbortController, direct: boolean) {
  const ready = Promise.withResolvers<void>();
  const pending = new Map<string, (reply: BrowserReply | null) => void>();
  let send: ((event: BrowserEvent) => void) | undefined;
  let tools: ExecuteTool | undefined;
  let closed = false;
  let interrupted = false;

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(attachmentTimer);
    ready.resolve();
    send = undefined;
    tools = undefined;
    for (const resolve of pending.values()) resolve(null);
    pending.clear();
  }
  function disconnect() {
    if (closed) return;
    close();
    if (direct && !controller.signal.aborted) {
      interrupted = true;
      controller.abort();
    }
  }
  // The runner may claim before the admitting POST subscribes, or that POST
  // may have vanished altogether. Don't leave an unclaimed topic busy.
  const attachmentTimer = setTimeout(disconnect, 15_000);
  attachmentTimer.unref?.();
  controller.signal.addEventListener("abort", close, { once: true });
  if (controller.signal.aborted) close();

  async function emit(event: BrowserEvent) {
    await ready.promise;
    if (!send) throw unavailable();
    send(event);
  }

  async function ask(event: BrowserEvent, key: string, timeout?: number) {
    if (pending.has(key) || closed) throw unavailable();
    const { promise, resolve } = Promise.withResolvers<BrowserReply | null>();
    pending.set(key, resolve);
    const timer = timeout ? setTimeout(() => resolve(null), timeout) : undefined;
    try {
      await emit(event);
      return await promise;
    } finally {
      clearTimeout(timer);
      pending.delete(key);
    }
  }

  const search: RunWeb = async (call) => {
    try {
      // Four sequential candidates, each with its own ten-second timeout.
      const reply = await ask(call, `${call.kind}:${call.toolCallId}`, 45_000);
      if (reply?.kind === call.kind) return reply.output;
    } catch {
      controller.signal.throwIfAborted();
    }
    return { error: call.kind === "searchWeb" ? "search_failed" : "fetch_failed", attemptedProviders: [] };
  };

  return {
    // The model stream stays in the initiating page. Only the server-issued
    // projections are needed here to resolve sources while that stream runs.
    cards: new Map<string, ChatUIMessage["parts"][number]>(),
    connect(push: (event: BrowserEvent) => void) {
      if (closed || send) return;
      clearTimeout(attachmentTimer);
      send = push;
      ready.resolve();
    },
    close, disconnect, search,
    get interrupted() { return interrupted; },
    title: (event: Extract<BrowserEvent, { kind: "title" }>) => emit(event),
    async compress(event: Extract<BrowserEvent, { kind: "compression" }>) {
      const reply = await ask(event, "compression", 35_000);
      return reply?.kind === "compression" ? reply.summary : "";
    },
    async answer(
      event: Extract<BrowserEvent, { kind: "text" | "image" }>,
      execute?: ExecuteTool,
    ): Promise<BrowserAnswer> {
      tools = execute;
      try {
        const reply = await ask(event, "answer");
        if (reply?.kind !== "answer") throw unavailable();
        return reply;
      } finally {
        tools = undefined;
      }
    },
    async receive(reply: BrowserReply, requestSignal: AbortSignal) {
      if (closed) throw unavailable();
      if (reply.kind === "private" || reply.kind === "web" || reply.kind === "endFirstStep") {
        if (!tools || !pending.has("answer")) throw unavailable();
        return tools(reply, requestSignal);
      }
      const key = "toolCallId" in reply ? `${reply.kind}:${reply.toolCallId}` : reply.kind;
      const resolve = pending.get(key);
      if (!resolve) throw unavailable();
      pending.delete(key);
      resolve(reply);
      return null;
    },
  };
}

export type BrowserChannel = ReturnType<typeof browserChannel>;
