import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Actor } from "@/server/auth/actor";
import { chatMessages } from "@/server/db/schema";

import {
  appendAssistantMessage,
  appendUserMessage,
  appendUserMessageVersion,
  listTopicMessages,
  metadataFromRow,
  rowToChatUIMessage,
  textFromMessage,
  uiPartsFromJson,
} from "./message.service";

const { findTopicContextForActor, getDb } = vi.hoisted(() => ({
  findTopicContextForActor: vi.fn(),
  getDb: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({ getDb }));

vi.mock("@/server/services/topic.service", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/server/services/topic.service")>();
  return { ...actual, findTopicContextForActor };
});

const actor: Actor = { userId: "user-1", role: "user" };

type ChatMessageInsert = typeof chatMessages.$inferInsert;
type ChatMessageRow = typeof chatMessages.$inferSelect;

function row(overrides: Partial<ChatMessageRow>): ChatMessageRow {
  return {
    id: "msg-1",
    topicId: "topic-1",
    role: "assistant",
    parts: [{ type: "text", text: "Answer" }],
    outcome: "completed",
    errorMessage: null,
    providerConfigId: null,
    modelId: null,
    localModelId: null,
    skillId: null,
    reasoningMs: null,
    usage: null,
    finishReason: null,
    translations: null,
    groupId: "msg-1",
    isSelected: true,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    groupCreatedAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

/** Mocks the select chain used by listTopicRows. */
function mockDbSelecting(rows: ChatMessageRow[]): void {
  getDb.mockImplementation(() => ({
    select: () => ({
      from: () => ({
        where: () => ({ orderBy: () => ({ all: () => rows }) }),
      }),
    }),
  }));
}

describe("uiPartsFromJson", () => {
  it("keeps text, reasoning, and step-start parts", () => {
    expect(
      uiPartsFromJson([
        { type: "text", text: "Hello" },
        { type: "reasoning", text: "think", id: "r1" },
        { type: "step-start" },
        { type: "unknown", extra: true },
        "nope",
      ]),
    ).toEqual([
      { type: "text", text: "Hello" },
      { type: "reasoning", text: "think", id: "r1" },
      { type: "step-start" },
    ]);
  });

  it("returns an empty array for non-arrays", () => {
    expect(uiPartsFromJson(null)).toEqual([]);
    expect(uiPartsFromJson({ type: "text" })).toEqual([]);
  });

  it("reads rows the SDK wrote with a streaming state field", () => {
    expect(
      uiPartsFromJson([
        { type: "text", text: "Answer", state: "done" },
        { type: "reasoning", text: "think", state: "done" },
      ]),
    ).toEqual([
      { type: "text", text: "Answer" },
      { type: "reasoning", text: "think" },
    ]);
  });

  it("keeps persisted searchWeb tool parts in every stream state", () => {
    const parts = uiPartsFromJson([
      {
        type: "tool-searchWeb",
        toolCallId: "call-1",
        state: "input-streaming",
        input: { query: "pika" },
      },
      {
        type: "tool-searchWeb",
        toolCallId: "call-2",
        state: "output-available",
        input: { query: "pika" },
        output: {
          provider: "tavily",
          query: "pika",
          results: [{ title: "A", url: "https://a.example", snippet: "a" }],
        },
      },
      {
        type: "tool-searchWeb",
        toolCallId: "call-3",
        state: "output-error",
        input: { query: "pika" },
        errorText: "all providers failed",
      },
      // Unknown tool names and malformed tool parts are dropped.
      { type: "tool-other", toolCallId: "call-4", state: "output-available" },
      { type: "tool-searchWeb", state: "output-available" },
    ]);

    expect(parts).toHaveLength(3);
    expect(parts[1]).toMatchObject({
      type: "tool-searchWeb",
      state: "output-available",
      output: { provider: "tavily" },
    });
    expect(parts[2]).toMatchObject({
      type: "tool-searchWeb",
      state: "output-error",
      errorText: "all providers failed",
    });
  });
});

describe("rowToChatUIMessage", () => {
  it("folds assistant columns into metadata", () => {
    const message = rowToChatUIMessage(
      row({
        outcome: "failed",
        errorMessage: "model does not exist",
        providerConfigId: "cfg-1",
        modelId: "gpt-4o",
        reasoningMs: 3200,
        usage: {
          inputTokens: 120,
          outputTokens: 45,
          totalTokens: 165,
          cacheReadTokens: 80,
          durationMs: 2500,
          outputMs: 1500,
        },
      }),
    );
    expect(message).toEqual({
      id: "msg-1",
      role: "assistant",
      parts: [{ type: "text", text: "Answer" }],
      metadata: {
        outcome: "failed",
        errorMessage: "model does not exist",
        providerConfigId: "cfg-1",
        modelId: "gpt-4o",
        reasoningMs: 3200,
        usage: {
          inputTokens: 120,
          outputTokens: 45,
          totalTokens: 165,
          cacheReadTokens: 80,
          durationMs: 2500,
          outputMs: 1500,
        },
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    });
  });

  it("omits assistant metadata that legacy rows never had", () => {
    const message = rowToChatUIMessage(row({ id: "msg-2" }));
    expect(message.metadata).toEqual({
      outcome: "completed",
      createdAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("merges version metadata into assistant messages", () => {
    const message = rowToChatUIMessage(row({}), {
      groupId: "grp-1",
      versionIndex: 2,
      versionCount: 3,
      versionIds: ["v1", "v2", "v3"],
    });
    expect(message.metadata).toMatchObject({
      groupId: "grp-1",
      versionIndex: 2,
      versionCount: 3,
      versionIds: ["v1", "v2", "v3"],
    });
  });

  it("derives per-phase reasoningDurations from persisted reasoning parts", () => {
    const message = rowToChatUIMessage(
      row({
        reasoningMs: 2_900,
        parts: [
          { type: "reasoning", text: "first thought", durationMs: 2_000 },
          {
            type: "tool-searchWeb",
            toolCallId: "call-1",
            state: "output-available",
            input: { query: "pika" },
            output: { provider: "tavily", query: "pika", results: [] },
          },
          { type: "reasoning", text: "second thought", durationMs: 900 },
          { type: "text", text: "Answer" },
        ],
      }),
    );

    expect(message.metadata).toMatchObject({
      reasoningMs: 2_900,
      reasoningDurations: [2_000, 900],
    });
  });

  it("omits reasoningDurations when no persisted part carries one", () => {
    const message = rowToChatUIMessage(
      row({
        reasoningMs: 3_200,
        parts: [
          { type: "reasoning", text: "think" },
          { type: "text", text: "Answer" },
        ],
      }),
    );

    expect(message.metadata).toEqual({
      outcome: "completed",
      reasoningMs: 3_200,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("attaches version metadata to user rows too (edit-and-regenerate)", () => {
    const message = rowToChatUIMessage(
      row({ id: "user-1", role: "user", outcome: null }),
      {
        groupId: "user-1",
        versionIndex: 1,
        versionCount: 1,
        versionIds: ["user-1"],
      },
    );
    expect(message.metadata).toEqual({
      createdAt: "2026-01-01T00:00:00.000Z",
      groupId: "user-1",
      versionIndex: 1,
      versionCount: 1,
      versionIds: ["user-1"],
    });
  });

  it("gives user rows a createdAt-only metadata", () => {
    const message = rowToChatUIMessage(
      row({
        id: "user-1",
        role: "user",
        outcome: null,
        parts: [{ type: "text", text: "Hello" }],
        groupId: "user-1",
        createdAt: new Date("2026-01-01T12:34:56.000Z"),
      }),
    );
    expect(message.metadata).toEqual({
      createdAt: "2026-01-01T12:34:56.000Z",
    });
    expect(
      metadataFromRow({
        role: "user",
        outcome: null,
        errorMessage: null,
        providerConfigId: null,
        modelId: null,
        localModelId: null,
        reasoningMs: null,
        translations: null,
        createdAt: new Date("2026-01-01T12:34:56.000Z"),
      }),
    ).toEqual({ createdAt: "2026-01-01T12:34:56.000Z" });
    expect(
      textFromMessage({
        id: "u1",
        role: "user",
        parts: [
          { type: "text", text: "Hello " },
          { type: "text", text: "world" },
        ],
      }),
    ).toBe("Hello world");
  });
});

describe("listTopicMessages", () => {
  beforeEach(() => {
    findTopicContextForActor.mockReset();
    getDb.mockReset();
    findTopicContextForActor.mockReturnValue({ id: "topic-1" });
  });

  it("returns single-version groups in order, one message per row", async () => {
    mockDbSelecting([
      row({
        id: "u1",
        role: "user",
        outcome: null,
        groupId: "u1",
        createdAt: new Date("2026-01-01T00:00:01.000Z"),
      }),
      row({
        id: "a1",
        groupId: "a1",
        modelId: "gpt-4o",
        createdAt: new Date("2026-01-01T00:00:02.000Z"),
      }),
    ]);

    const messages = await listTopicMessages({ topicId: "topic-1" }, actor);

    expect(messages.map((message) => message.id)).toEqual(["u1", "a1"]);
    expect(messages[0]?.metadata).toEqual({
      createdAt: "2026-01-01T00:00:01.000Z",
      groupId: "u1",
      versionIndex: 1,
      versionCount: 1,
      versionIds: ["u1"],
    });
    expect(messages[1]?.metadata).toMatchObject({
      groupId: "a1",
      versionIndex: 1,
      versionCount: 1,
      versionIds: ["a1"],
    });
  });

  it("returns the selected version per group with version metadata", async () => {
    mockDbSelecting([
      row({
        id: "u1",
        role: "user",
        outcome: null,
        groupId: "u1",
        createdAt: new Date("2026-01-01T00:00:01.000Z"),
      }),
      row({
        id: "a1",
        groupId: "a1",
        isSelected: false,
        parts: [{ type: "text", text: "old" }],
        createdAt: new Date("2026-01-01T00:00:02.000Z"),
      }),
      row({
        id: "a2",
        groupId: "a1",
        isSelected: true,
        parts: [{ type: "text", text: "new" }],
        createdAt: new Date("2026-01-01T00:00:03.000Z"),
      }),
      row({
        id: "u2",
        role: "user",
        outcome: null,
        groupId: "u2",
        createdAt: new Date("2026-01-01T00:00:04.000Z"),
      }),
    ]);

    const messages = await listTopicMessages({ topicId: "topic-1" }, actor);

    expect(messages.map((message) => message.id)).toEqual(["u1", "a2", "u2"]);
    expect(messages[1]?.metadata).toMatchObject({
      groupId: "a1",
      versionIndex: 2,
      versionCount: 2,
      versionIds: ["a1", "a2"],
    });
  });

  it("keeps the group position at its earliest version", async () => {
    // a1's group starts before u1 even though its selected version is later.
    mockDbSelecting([
      row({
        id: "a1",
        groupId: "a1",
        isSelected: false,
        createdAt: new Date("2026-01-01T00:00:01.000Z"),
      }),
      row({
        id: "u1",
        role: "user",
        outcome: null,
        groupId: "u1",
        createdAt: new Date("2026-01-01T00:00:02.000Z"),
      }),
      row({
        id: "a2",
        groupId: "a1",
        isSelected: true,
        createdAt: new Date("2026-01-01T00:00:03.000Z"),
      }),
    ]);

    const messages = await listTopicMessages({ topicId: "topic-1" }, actor);

    expect(messages.map((message) => message.id)).toEqual(["a2", "u1"]);
  });

  it("falls back to the latest version when a group has no selection", async () => {
    mockDbSelecting([
      row({
        id: "a1",
        groupId: "a1",
        isSelected: false,
        parts: [{ type: "text", text: "old" }],
        createdAt: new Date("2026-01-01T00:00:01.000Z"),
      }),
      row({
        id: "a2",
        groupId: "a1",
        isSelected: false,
        parts: [{ type: "text", text: "new" }],
        createdAt: new Date("2026-01-01T00:00:02.000Z"),
      }),
    ]);

    const messages = await listTopicMessages({ topicId: "topic-1" }, actor);

    expect(messages.map((message) => message.id)).toEqual(["a2"]);
    expect(messages[0]?.metadata).toMatchObject({
      versionIndex: 2,
      versionCount: 2,
    });
  });
});

describe("appendUserMessage", () => {
  let capturedValues: ChatMessageInsert | undefined;

  beforeEach(() => {
    capturedValues = undefined;
    findTopicContextForActor.mockReset();
    getDb.mockReset();
    findTopicContextForActor.mockReturnValue({ id: "topic-1" });
    getDb.mockImplementation(() => ({
      insert: () => ({
        values: (values: ChatMessageInsert) => {
          capturedValues = values;
          return {
            returning: () => ({
              get: () =>
                row({
                  id: values.id ?? "user-1",
                  role: "user",
                  outcome: null,
                  groupId: values.groupId ?? "user-1",
                }),
            }),
          };
        },
      }),
    }));
  });

  it("writes groupId equal to the message id (single-version group)", async () => {
    const message = await appendUserMessage(
      {
        topicId: "topic-1",
        message: {
          id: "user-9",
          role: "user",
          parts: [{ type: "text", text: "hi" }],
        },
      },
      actor,
    );

    expect(capturedValues).toMatchObject({ id: "user-9", groupId: "user-9" });
    expect(message.id).toBe("user-9");
  });

  it("persists file parts alongside text (attachments ride in the parts JSON)", async () => {
    await appendUserMessage(
      {
        topicId: "topic-1",
        message: {
          id: "user-10",
          role: "user",
          parts: [
            {
              type: "file",
              url: "/api/files/f1",
              mediaType: "application/pdf",
              filename: "a.pdf",
            },
            { type: "text", text: "summarize this" },
          ],
        },
      },
      actor,
    );

    expect(capturedValues?.parts).toEqual([
      {
        type: "file",
        url: "/api/files/f1",
        mediaType: "application/pdf",
        filename: "a.pdf",
      },
      { type: "text", text: "summarize this" },
    ]);
  });
});

describe("appendUserMessageVersion", () => {
  let capturedValues: ChatMessageInsert | undefined;
  let deselectedWhere: unknown;
  let groupRole: string | null;

  beforeEach(() => {
    capturedValues = undefined;
    deselectedWhere = undefined;
    groupRole = "user";
    findTopicContextForActor.mockReset();
    getDb.mockReset();
    findTopicContextForActor.mockReturnValue({ id: "topic-1" });
    getDb.mockImplementation(() => ({
      // Group existence/role lookup.
      select: () => ({
        from: () => ({
          where: () => ({
            limit: () => ({
              get: () =>
                groupRole
                  ? {
                      role: groupRole,
                      groupCreatedAt: new Date("2026-01-01T00:00:00.000Z"),
                    }
                  : undefined,
            }),
          }),
        }),
      }),
      transaction: (
        fn: (tx: {
          update: () => {
            set: (v: unknown) => { where: (w: unknown) => { run: () => void } };
          };
          insert: () => {
            values: (v: ChatMessageInsert) => {
              returning: () => { get: () => ChatMessageRow };
            };
          };
        }) => unknown,
      ) =>
        fn({
          update: () => ({
            set: () => ({
              where: (whereClause: unknown) => ({
                run: () => {
                  deselectedWhere = whereClause;
                },
              }),
            }),
          }),
          insert: () => ({
            values: (values: ChatMessageInsert) => {
              capturedValues = values;
              return {
                returning: () => ({
                  get: () =>
                    row({
                      id: values.id ?? "user-2",
                      role: "user",
                      outcome: null,
                      groupId: values.groupId ?? "g-1",
                    }),
                }),
              };
            },
          }),
        }),
    }));
  });

  const editInput = {
    topicId: "topic-1",
    groupId: "g-1",
    message: {
      id: "user-2",
      role: "user" as const,
      parts: [
        {
          type: "file" as const,
          url: "/api/files/f1",
          mediaType: "application/pdf",
          filename: "a.pdf",
        },
        { type: "text" as const, text: "edited" },
      ],
    },
  };

  it("deselects siblings and inserts the new selected version in one transaction", async () => {
    const message = await appendUserMessageVersion(editInput, actor);

    expect(deselectedWhere).toBeDefined();
    expect(capturedValues).toMatchObject({
      id: "user-2",
      role: "user",
      groupId: "g-1",
      // The version inherits the group's position anchor.
      groupCreatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
    expect(capturedValues?.parts).toEqual(editInput.message.parts);
    expect(message.id).toBe("user-2");
  });

  it("persists the caller-provided createdAt (single app clock)", async () => {
    const createdAt = new Date("2026-01-01T10:00:00.000Z");

    await appendUserMessageVersion({ ...editInput, createdAt }, actor);

    expect(capturedValues?.createdAt).toBe(createdAt);
  });

  it("rejects a group whose role is not user, without any write", () => {
    groupRole = "assistant";

    expect(() => appendUserMessageVersion(editInput, actor)).toThrow(
      expect.objectContaining({ code: "NOT_FOUND", status: 404 }),
    );
    expect(capturedValues).toBeUndefined();
    expect(deselectedWhere).toBeUndefined();
  });

  it("rejects an unknown group, without any write", () => {
    groupRole = null;

    expect(() => appendUserMessageVersion(editInput, actor)).toThrow(
      expect.objectContaining({ code: "NOT_FOUND" }),
    );
    expect(capturedValues).toBeUndefined();
  });
});

describe("appendAssistantMessage", () => {
  const assistantRow = row({
    id: "assistant-1",
    providerConfigId: "cfg-1",
    modelId: "gpt-4o",
    reasoningMs: 3200,
    createdAt: new Date("2026-01-01T10:00:00.000Z"),
  });

  let capturedValues: ChatMessageInsert | undefined;
  let updatedWhere: unknown;

  function mockDbReturning(rowValue: ChatMessageRow): void {
    getDb.mockImplementation(() => ({
      insert: () => ({
        values: (values: ChatMessageInsert) => {
          capturedValues = values;
          return { returning: () => ({ get: () => rowValue }) };
        },
      }),
      transaction: (
        fn: (tx: {
          update: () => {
            set: (v: unknown) => { where: (w: unknown) => { run: () => void } };
          };
          select: () => {
            from: () => {
              where: () => {
                limit: () => { get: () => { groupCreatedAt: Date } };
              };
            };
          };
          insert: () => {
            values: (v: ChatMessageInsert) => {
              returning: () => { get: () => ChatMessageRow };
            };
          };
        }) => unknown,
      ) =>
        fn({
          update: () => ({
            set: () => ({
              where: (whereClause: unknown) => ({
                run: () => {
                  updatedWhere = whereClause;
                },
              }),
            }),
          }),
          // Sibling anchor lookup for group-version inserts.
          select: () => ({
            from: () => ({
              where: () => ({
                limit: () => ({
                  get: () => ({
                    groupCreatedAt: new Date("2026-01-01T00:00:00.000Z"),
                  }),
                }),
              }),
            }),
          }),
          insert: () => ({
            values: (values: ChatMessageInsert) => {
              capturedValues = values;
              return { returning: () => ({ get: () => rowValue }) };
            },
          }),
        }),
    }));
  }

  beforeEach(() => {
    capturedValues = undefined;
    updatedWhere = undefined;
    findTopicContextForActor.mockReset();
    getDb.mockReset();
    findTopicContextForActor.mockReturnValue({ id: "topic-1" });
  });

  const baseInput = {
    topicId: "topic-1",
    message: {
      id: "assistant-1",
      role: "assistant" as const,
      parts: [{ type: "text" as const, text: "Answer" }],
    },
    outcome: "completed" as const,
    providerConfigId: "cfg-1",
    modelId: "gpt-4o",
  };

  it("persists an explicit createdAt so reloads match the live stream", async () => {
    const createdAt = new Date("2026-01-01T10:00:00.000Z");
    mockDbReturning(assistantRow);

    const message = await appendAssistantMessage(
      { ...baseInput, reasoningMs: 3200, createdAt },
      actor,
    );

    expect(capturedValues).toMatchObject({
      reasoningMs: 3200,
      createdAt,
    });
    expect(message.metadata?.createdAt).toBe("2026-01-01T10:00:00.000Z");
  });

  it("omits createdAt so the column defaultNow applies", async () => {
    mockDbReturning(assistantRow);

    await appendAssistantMessage(baseInput, actor);

    // Undefined inputs fall through so the column defaults apply
    // (null / defaultNow()); drizzle omits undefined values entirely.
    expect(capturedValues?.reasoningMs).toBeUndefined();
    expect(capturedValues?.createdAt).toBeUndefined();
  });

  it("starts a single-version group keyed by its own id by default", async () => {
    mockDbReturning(assistantRow);

    await appendAssistantMessage(baseInput, actor);

    expect(capturedValues?.groupId).toBe("assistant-1");
    expect(updatedWhere).toBeUndefined();
  });

  it("anchors a new group to its own createdAt, or to the explicit override", async () => {
    mockDbReturning(assistantRow);
    const createdAt = new Date("2026-01-02T10:00:00.000Z");

    await appendAssistantMessage({ ...baseInput, createdAt }, actor);
    expect(capturedValues?.groupCreatedAt).toEqual(createdAt);

    const anchor = new Date("2026-01-01T08:00:00.000Z");
    await appendAssistantMessage(
      { ...baseInput, createdAt, groupCreatedAt: anchor },
      actor,
    );
    expect(capturedValues?.groupCreatedAt).toEqual(anchor);
  });

  it("joins an existing group inside a transaction that deselects siblings", async () => {
    mockDbReturning(row({ ...assistantRow, id: "assistant-2", groupId: "g-1" }));

    const message = await appendAssistantMessage(
      {
        ...baseInput,
        message: { ...baseInput.message, id: "assistant-2" },
        groupId: "g-1",
      },
      actor,
    );
    expect(updatedWhere).toBeDefined();
    expect(capturedValues).toMatchObject({ id: "assistant-2", groupId: "g-1" });
    // The version inherits the group's position anchor from a sibling row.
    expect(capturedValues?.groupCreatedAt).toEqual(
      new Date("2026-01-01T00:00:00.000Z"),
    );
    expect(message.id).toBe("assistant-2");
  });
});
