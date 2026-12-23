import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useStreamingTopics } from "@/lib/streaming-topics";

import {
  acquireChat,
  attachChatView,
  configureChatPool,
  discardChat,
  hasLiveChat,
  noteRegenFinished,
  noteRegenGeneration,
  noteRegenStarted,
  noteSendStarted,
  reconnectTargetFor,
  resetChatPool,
  resumeGeneration,
} from "./chat-pool";

type TopicPart = { type: string; data: { topicId: string; streamId: string } };

const chatControl = vi.hoisted(() => ({
  status: "ready" as "ready" | "submitted" | "streaming" | "error",
  // Reconnect behaviour the test drives: "stream" (a live prefix arrives and
  // ends with onFinish) or "empty" (204: resumeStream resolves with nothing).
  resume: "stream" as "stream" | "empty",
  resumeCalls: [] as string[],
  // Holds resumeStream open (the reconnect round-trip) until released.
  resumeGate: null as Promise<void> | null,
  // Constructor options of the most recently created FakeChat.
  options: undefined as
    | {
        onData?: (part: TopicPart) => void;
        onFinish?: (event: { isError: boolean }) => void;
        onError?: (error: Error) => void;
      }
    | undefined,
  // Options keyed by chat id, so a test can drive several pooled chats.
  byId: new Map<
    string,
    {
      onData?: (part: TopicPart) => void;
      onFinish?: (event: { isError: boolean }) => void;
      onError?: (error: Error) => void;
    }
  >(),
}));

vi.mock("@ai-sdk/react", () => ({
  Chat: class FakeChat {
    id: string;
    constructor(options: {
      id?: string;
      onData?: (part: TopicPart) => void;
      onFinish?: (event: { isError: boolean }) => void;
      onError?: (error: Error) => void;
    }) {
      this.id = options.id ?? "test";
      chatControl.options = options;
      if (options.id) {
        chatControl.byId.set(options.id, options);
      }
    }
    get status() {
      return chatControl.status;
    }
    async resumeStream() {
      chatControl.resumeCalls.push(this.id);
      await chatControl.resumeGate;
      if (chatControl.resume === "empty") {
        // The transport answered 204: the SDK reports no stream to read.
        return;
      }
      // A live reconnect: the server's prefix streams to its end.
      chatControl.status = "streaming";
      chatControl.options?.onFinish?.({ isError: false });
    }
  },
}));

function streamingTopics() {
  return renderHook(() => useStreamingTopics());
}

/** Eviction is deferred to a microtask; flush it before asserting. */
function flushEviction() {
  return new Promise<void>((resolve) => queueMicrotask(resolve));
}

beforeEach(() => {
  resetChatPool();
  chatControl.status = "ready";
  chatControl.options = undefined;
  chatControl.resume = "stream";
  chatControl.resumeCalls = [];
  chatControl.resumeGate = null;
  chatControl.byId.clear();
});

describe("chat pool lifecycle", () => {
  it("reuses one chat per chat id", () => {
    const first = acquireChat("t1");
    expect(acquireChat("t1").chat).toBe(first.chat);
    expect(acquireChat("t2").chat).not.toBe(first.chat);
  });

  it("evicts an idle chat once its view detaches", async () => {
    const first = acquireChat("t1");
    const detach = attachChatView("t1", { onData: vi.fn(), onFinish: vi.fn() });
    detach();
    await flushEviction();
    expect(acquireChat("t1").chat).not.toBe(first.chat);
  });

  it("survives a StrictMode-style detach+reattach within the same commit", async () => {
    // StrictMode double-invokes effects: cleanup (detach) and setup
    // (re-attach) run back-to-back. A synchronous eviction would drop the
    // chat the view still renders; the deferred eviction sees the re-attach.
    const entry = acquireChat("t1");
    const detach = attachChatView("t1", { onData: vi.fn(), onFinish: vi.fn() });
    detach();
    attachChatView("t1", { onData: vi.fn(), onFinish: vi.fn() });
    await flushEviction();
    expect(acquireChat("t1").chat).toBe(entry.chat);
  });

  it("keeps a streaming chat alive after its view detaches, so returning resumes it", () => {
    chatControl.status = "streaming";
    const first = acquireChat("t1");
    const detach = attachChatView("t1", { onData: vi.fn(), onFinish: vi.fn() });
    detach();
    expect(hasLiveChat("t1")).toBe(true);
    expect(acquireChat("t1").chat).toBe(first.chat);
  });

  it("does not evict the migrated draft entry when the view re-keys to the created topic", () => {
    // The draft's send becomes topic t1 (data-topic), React runs the send
    // key's cleanup, then the view re-attaches under "t1" — the live chat
    // must survive that cleanup.
    const view = { onData: vi.fn(), onFinish: vi.fn() };
    const draft = acquireChat("draft");
    const detachDraft = attachChatView("draft", view);
    const sendKey = noteSendStarted("draft");
    detachDraft();
    const detachSend = attachChatView(sendKey, view);
    chatControl.status = "streaming";
    act(() => {
      chatControl.options?.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
    });

    detachSend();

    expect(acquireChat("t1").chat).toBe(draft.chat);
  });
});

describe("chat pool streaming status", () => {
  it("marks an existing topic streaming from send until finish", () => {
    const { result } = streamingTopics();
    acquireChat("t1");
    chatControl.status = "streaming";
    act(() => {
      noteSendStarted("t1");
    });
    expect(result.current.has("t1")).toBe(true);

    chatControl.status = "ready";
    act(() => {
      chatControl.options?.onFinish?.({ isError: false });
    });
    expect(result.current.has("t1")).toBe(false);
  });

  it("marks a draft's topic when data-topic arrives, and clears a pre-stream error", () => {
    const { result } = streamingTopics();
    acquireChat("draft");
    noteSendStarted("draft");
    // Nothing to mark yet: the draft has no topic id.
    expect(result.current.size).toBe(0);

    act(() => {
      chatControl.options?.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
    });
    expect(result.current.has("t1")).toBe(true);

    // A pre-stream failure (no onFinish) must clear the icon too.
    chatControl.status = "ready";
    act(() => {
      chatControl.options?.onError?.(new Error("boom"));
    });
    expect(result.current.size).toBe(0);
    // Errored + detached = evicted.
    expect(acquireChat("t1").chat).not.toBe(undefined);
    expect(hasLiveChat("t1")).toBe(false);
  });

  it("brackets a regeneration between noteRegenStarted and noteRegenFinished", async () => {
    const { result } = streamingTopics();
    const entry = acquireChat("t1");
    act(() => {
      noteRegenStarted("t1");
    });
    expect(result.current.has("t1")).toBe(true);
    // The regen loop runs outside the Chat stream, so an idle chat with an
    // active regen still counts as live and survives detach.
    expect(hasLiveChat("t1")).toBe(true);

    act(() => {
      noteRegenFinished("t1");
    });
    expect(result.current.has("t1")).toBe(false);
    await flushEviction();
    expect(acquireChat("t1").chat).not.toBe(entry.chat);
  });
});

describe("chat pool overlapping regenerations", () => {
  it("a failed start does not release a running regeneration", () => {
    const { result } = streamingTopics();
    const entry = acquireChat("t1");
    act(() => {
      noteRegenStarted("t1");
      noteRegenGeneration("t1", "gen-1");
      noteRegenStarted("t1");
    });
    act(() => {
      noteRegenFinished("t1");
    });
    expect(entry.regenActive).toBe(1);
    expect(reconnectTargetFor("t1")).toBe("gen-1");
    expect(result.current.has("t1")).toBe(true);
    act(() => {
      noteRegenFinished("t1", "finish", "gen-1");
    });
    expect(entry.regenActive).toBe(0);
    expect(reconnectTargetFor("t1")).toBeNull();
    expect(result.current.has("t1")).toBe(false);
  });
});

describe("chat pool module-level side effects", () => {
  it("invalidates the tree even with no view attached", () => {
    const bridge = {
      onTopicAnnounced: vi.fn(),
      invalidateAfterFinish: vi.fn(),
      notifyReplyFinished: vi.fn(),
    };
    const dispose = configureChatPool(bridge);
    acquireChat("draft");
    noteSendStarted("draft");

    act(() => {
      chatControl.options?.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
    });

    expect(bridge.onTopicAnnounced).toHaveBeenCalledWith(expect.objectContaining({ topicId: "t1" }));
    dispose();
  });

  it("dispatches to the attached view's handlers after the module logic", () => {
    const view = { onData: vi.fn(), onFinish: vi.fn() };
    attachChatView("t1", { onData: view.onData, onFinish: view.onFinish });

    act(() => {
      chatControl.options?.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
    });
    expect(view.onData).toHaveBeenCalledWith({
      type: "data-topic",
      data: { topicId: "t1", streamId: "s1" },
    });

    act(() => {
      chatControl.options?.onFinish?.({ isError: true });
    });
    expect(view.onFinish).toHaveBeenCalledWith({ isError: true });
  });

  it("skips onTopicAnnounced for an active temporary send while forwarding data to the view", () => {
    const bridge = {
      onTopicAnnounced: vi.fn(),
      invalidateAfterFinish: vi.fn(),
      notifyReplyFinished: vi.fn(),
    };
    const dispose = configureChatPool(bridge);
    const view = { onData: vi.fn(), onFinish: vi.fn() };
    attachChatView("draft", view);
    noteSendStarted("draft", true);

    act(() => {
      chatControl.options?.onData?.({
        type: "data-topic",
        data: { topicId: "t-temp", streamId: "s-temp" },
      });
    });

    expect(bridge.onTopicAnnounced).not.toHaveBeenCalled();
    expect(view.onData).toHaveBeenCalledWith({
      type: "data-topic",
      data: { topicId: "t-temp", streamId: "s-temp" },
    });
    dispose();
  });

  it("reports the turn of a send, a regeneration and a resume, but not of a temporary chat", async () => {
    const onGenerationFollowed = vi.fn();
    const dispose = configureChatPool({
      onTopicAnnounced: vi.fn(),
      invalidateAfterFinish: vi.fn(),
      notifyReplyFinished: vi.fn(),
      onGenerationFollowed,
    });
    const announce = (topicId: string, streamId: string) => act(() => {
      chatControl.options?.onData?.({ type: "data-topic", data: { topicId, streamId } });
    });
    acquireChat("draft");
    noteSendStarted("draft");
    announce("t1", "g-send");
    noteRegenGeneration("t1", "g-regen");
    await act(async () => {
      await resumeGeneration("t2", "g-resume");
    });
    attachChatView("draft", { onData: vi.fn(), onFinish: vi.fn() });
    noteSendStarted("draft", true);
    announce("t-temp", "g-temp");

    expect(onGenerationFollowed.mock.calls).toEqual([["g-send"], ["g-regen"], ["g-resume"]]);
    dispose();
  });

  it("discards and deletes an abandoned temporary draft when data-topic arrives after detach", () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const bridge = {
      onTopicAnnounced: vi.fn(),
      invalidateAfterFinish: vi.fn(),
      notifyReplyFinished: vi.fn(),
    };
    const dispose = configureChatPool(bridge);
    const { result } = streamingTopics();
    try {
      const detach = attachChatView("draft", {
        onData: vi.fn(),
        onFinish: vi.fn(),
      });
      chatControl.status = "submitted";
      noteSendStarted("draft", true);
      detach();

      act(() => {
        chatControl.options?.onData?.({
          type: "data-topic",
          data: { topicId: "t-abandoned", streamId: "s-abandoned" },
        });
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith("/api/topics/t-abandoned", {
        method: "DELETE",
        keepalive: false,
      });
      expect(bridge.onTopicAnnounced).not.toHaveBeenCalled();
      expect(result.current.has("t-abandoned")).toBe(false);
      expect(hasLiveChat("t-abandoned")).toBe(false);

      act(() => {
        chatControl.options?.onFinish?.({ isError: false });
      });
      expect(bridge.invalidateAfterFinish).not.toHaveBeenCalled();
      expect(bridge.notifyReplyFinished).not.toHaveBeenCalled();
    } finally {
      dispose();
      vi.unstubAllGlobals();
    }
  });

  it("does not emit desktop reply notifications for temporary chats", () => {
    const notifyReplyFinished = vi.fn();
    const dispose = configureChatPool({
      onTopicAnnounced: vi.fn(),
      invalidateAfterFinish: vi.fn(),
      notifyReplyFinished,
    });
    attachChatView("draft", { onData: vi.fn(), onFinish: vi.fn() });
    noteSendStarted("draft", true);
    act(() => {
      chatControl.options?.onData?.({
        type: "data-topic",
        data: { topicId: "t-temp-silent", streamId: "s-1" },
      });
    });
    act(() => {
      chatControl.options?.onFinish?.({ isError: false });
    });
    act(() => {
      noteRegenStarted("t-temp-silent");
      noteRegenGeneration("t-temp-silent", "gen-2");
      noteRegenFinished("t-temp-silent", "finish", "gen-2");
    });
    expect(notifyReplyFinished).not.toHaveBeenCalled();
    dispose();
  });
});

describe("chat pool generation target", () => {
  it("keeps concurrent draft-created chats on their own reconnect targets", async () => {
    type Transport = { reconnectToStream: (options: { chatId: string }) => Promise<unknown> };
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      acquireChat("draft");
      const first = chatControl.options!;
      first.onData?.({ type: "data-topic", data: { topicId: "t1", streamId: "gen-a" } });
      acquireChat("draft");
      const second = chatControl.options!;
      second.onData?.({ type: "data-topic", data: { topicId: "t2", streamId: "gen-b" } });
      const firstTransport = (first as unknown as { transport: Transport }).transport;
      const secondTransport = (second as unknown as { transport: Transport }).transport;
      await firstTransport.reconnectToStream({ chatId: "draft" });
      expect(fetchMock).toHaveBeenLastCalledWith("/api/chat/generations/gen-a/stream", expect.anything());
      first.onFinish?.({ isError: false });
      await secondTransport.reconnectToStream({ chatId: "draft" });
      expect(fetchMock).toHaveBeenLastCalledWith("/api/chat/generations/gen-b/stream", expect.anything());
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the reconnect target addressable after a draft entry migrates to its topic", () => {
    // The SDK reconnects by the Chat's own id, which stays "draft" even after
    // the entry is re-keyed to the created topic. Looking the target up by
    // entry key would find nothing and reconnect to /api/chat instead.
    const draft = acquireChat("draft");
    noteSendStarted("draft");
    act(() => {
      chatControl.options?.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "gen-9" },
      });
    });

    expect(acquireChat("t1")).toBe(draft);
    expect(draft.chatId).toBe("draft");
    expect(reconnectTargetFor("draft")).toBe("gen-9");
    expect(reconnectTargetFor("t1")).toBe("gen-9");
  });

  it("clears the target when the turn finishes", () => {
    acquireChat("t1");
    act(() => {
      chatControl.options?.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "gen-9" },
      });
    });
    act(() => {
      chatControl.options?.onFinish?.({ isError: false });
    });
    expect(reconnectTargetFor("t1")).toBeNull();
  });

  it("releases a manual regeneration's task when the loop finishes", () => {
    const entry = acquireChat("t1");
    act(() => {
      noteRegenStarted("t1");
      noteRegenGeneration("t1", "gen-9");
    });
    act(() => {
      noteRegenFinished("t1", undefined, "gen-9");
    });
    // The loop no longer follows it; discovery can re-adopt a turn that is
    // still running (the loop can die from a network error).
    expect(entry.regenActive).toBe(0);
    expect(reconnectTargetFor("t1")).toBeNull();
  });
});

describe("chat pool resume outcomes", () => {
  it("never opens two reconnects for the same entry", async () => {
    chatControl.resume = "empty";
    acquireChat("t1");
    const first = resumeGeneration("t1", "gen-9");
    // A second attempt while the first is open is refused, so a burst of
    // discovery refetches cannot race two streams into one chat.
    await expect(resumeGeneration("t1", "gen-9")).resolves.toBeUndefined();
    await first;
    expect(chatControl.resumeCalls).toHaveLength(1);
  });

  it("keeps the entry while a reconnect is opening and evicts it after a 204", async () => {
    chatControl.resume = "empty";
    let release = () => {};
    chatControl.resumeGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entry = acquireChat("t1");
    const detach = attachChatView("t1", { onData: vi.fn(), onFinish: vi.fn() });
    const pending = resumeGeneration("t1", "gen-9");
    detach();
    await flushEviction();
    expect(acquireChat("t1")).toBe(entry);
    release();
    await pending;
    await flushEviction();
    expect(acquireChat("t1")).not.toBe(entry);
  });
});

describe("chat pool finish notification", () => {
  function finishWith(event: Record<string, boolean>) {
    const notifyReplyFinished = vi.fn();
    configureChatPool({
      onTopicAnnounced: vi.fn(),
      invalidateAfterFinish: vi.fn(),
      notifyReplyFinished,
    });
    acquireChat("t1");
    chatControl.byId.get("t1")?.onFinish?.({ isError: false, ...event });
    return notifyReplyFinished;
  }

  it("reports a completed turn and an errored turn", () => {
    expect(finishWith({})).toHaveBeenCalledWith("t1", false);
    expect(finishWith({ isError: true })).toHaveBeenCalledWith("t1", true);
  });

  it("stays silent for an abort or a dropped connection", () => {
    expect(finishWith({ isAbort: true })).not.toHaveBeenCalled();
    expect(finishWith({ isDisconnect: true })).not.toHaveBeenCalled();
  });

  function regenFinishWith(terminal?: "finish" | "error" | "abort") {
    const notifyReplyFinished = vi.fn();
    configureChatPool({
      onTopicAnnounced: vi.fn(),
      invalidateAfterFinish: vi.fn(),
      notifyReplyFinished,
    });
    noteRegenStarted("t1");
    noteRegenGeneration("t1", "gen-9");
    noteRegenFinished("t1", terminal, "gen-9");
    return notifyReplyFinished;
  }

  it("notifies a regeneration by its terminal chunk, like onFinish", () => {
    expect(regenFinishWith("finish")).toHaveBeenCalledWith("t1", false);
    expect(regenFinishWith("error")).toHaveBeenCalledWith("t1", true);
    expect(regenFinishWith("abort")).not.toHaveBeenCalled();
    expect(regenFinishWith()).not.toHaveBeenCalled();
  });
});

describe("chat pool generating state", () => {
  it("tracks draft sends from start through migration until finish or error", () => {
    const onGeneratingChange = vi.fn();
    configureChatPool({
      onTopicAnnounced: vi.fn(),
      invalidateAfterFinish: vi.fn(),
      notifyReplyFinished: vi.fn(),
      onGeneratingChange,
    });

    noteSendStarted("draft");
    expect(onGeneratingChange).toHaveBeenCalledTimes(1);
    expect(onGeneratingChange).toHaveBeenLastCalledWith(true);

    act(() => {
      chatControl.options?.onData?.({
        type: "data-topic",
        data: { topicId: "t1", streamId: "s1" },
      });
    });
    expect(onGeneratingChange).toHaveBeenCalledTimes(1);

    act(() => {
      chatControl.options?.onFinish?.({ isError: false });
    });
    expect(onGeneratingChange).toHaveBeenCalledTimes(2);
    expect(onGeneratingChange).toHaveBeenLastCalledWith(false);

    noteSendStarted("t1");
    act(() => {
      chatControl.options?.onError?.(new Error("network"));
    });
    expect(onGeneratingChange.mock.calls).toEqual([
      [true],
      [false],
      [true],
      [false],
    ]);
  });

  it("stays active across overlapping streams until all finish or discard", async () => {
    const onGeneratingChange = vi.fn();
    configureChatPool({
      onTopicAnnounced: vi.fn(),
      invalidateAfterFinish: vi.fn(),
      notifyReplyFinished: vi.fn(),
      onGeneratingChange,
    });

    noteSendStarted("t1");
    noteRegenStarted("t2");
    noteRegenGeneration("t2", "gen-2");
    expect(onGeneratingChange).toHaveBeenCalledTimes(1);
    expect(onGeneratingChange).toHaveBeenLastCalledWith(true);

    act(() => {
      chatControl.byId.get("t1")?.onFinish?.({ isError: false });
    });
    expect(onGeneratingChange).toHaveBeenCalledTimes(1);

    noteRegenFinished("t2", "finish", "gen-2");
    expect(onGeneratingChange).toHaveBeenLastCalledWith(false);

    // Resumes (even 204 empty) and discards also clear the flag cleanly.
    chatControl.resume = "empty";
    await resumeGeneration("t3", "gen-3");
    noteSendStarted("t4");
    discardChat("t4");
    expect(onGeneratingChange.mock.calls).toEqual([
      [true],
      [false],
      [true],
      [false],
      [true],
      [false],
    ]);
  });

  it("ignores temporary chats for generating keep-alive", () => {
    const onGeneratingChange = vi.fn();
    configureChatPool({
      onTopicAnnounced: vi.fn(),
      invalidateAfterFinish: vi.fn(),
      notifyReplyFinished: vi.fn(),
      onGeneratingChange,
    });

    attachChatView("draft", { onData: vi.fn(), onFinish: vi.fn() });
    noteSendStarted("draft", true);
    act(() => {
      chatControl.options?.onData?.({
        type: "data-topic",
        data: { topicId: "t-temp", streamId: "s-1" },
      });
    });
    act(() => {
      chatControl.options?.onFinish?.({ isError: false });
    });
    noteRegenStarted("t-temp");
    noteRegenGeneration("t-temp", "gen-2");
    noteRegenFinished("t-temp", "finish", "gen-2");

    expect(onGeneratingChange).not.toHaveBeenCalled();
  });
});
