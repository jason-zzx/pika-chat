import { describe, expect, it } from "vitest";

import type { ChatUIMessage } from "@/lib/schemas/chat";

import {
  absoluteFileHref,
  buildShareMessages,
  isShareable,
  sharesToMarkdown,
} from "./content";

const searchPart = {
  type: "tool-searchWeb",
  toolCallId: "s1",
  state: "output-available",
  input: { query: "q" },
  output: {
    provider: "tavily",
    query: "q",
    results: [
      { title: "Alpha", url: "https://a.test", snippet: "x", num: 1 },
    ],
  },
} as ChatUIMessage["parts"][number];

const fetchPart = {
  type: "tool-fetchPage",
  toolCallId: "f1",
  state: "output-available",
  input: { url: "https://b.test" },
  output: {
    provider: "tavily",
    url: "https://b.test",
    title: "Beta",
    content: "secret page body",
    truncated: false,
    num: 2,
  },
} as ChatUIMessage["parts"][number];

const file = {
  type: "file",
  url: "/api/files/f1",
  mediaType: "image/png",
  filename: "a.png",
} as const;

const user: ChatUIMessage = {
  id: "u1",
  role: "user",
  parts: [
    file,
    { type: "data-quote", data: { messageKey: "k", text: "q1\nq2", offset: 0 } },
    { type: "text", text: "hello" },
  ],
  metadata: { createdAt: "2026-01-01T00:00:00Z", groupId: "u1" },
};

const assistant: ChatUIMessage = {
  id: "a1",
  role: "assistant",
  parts: [
    { type: "step-start" },
    { type: "reasoning", text: "thinking" },
    searchPart,
    fetchPart,
    { type: "text", text: "answer [1] [2]" },
    { ...file, url: "/api/files/gen" },
  ],
  metadata: {
    modelId: "m1",
    outcome: "completed",
    usage: { inputTokens: 3 },
    errorMessage: "boom",
    translations: { fr: "x" },
    groupId: "a1",
  },
};

describe("buildShareMessages", () => {
  it("drops reasoning, empties fetched content, keeps nums, reduces metadata", () => {
    const [, out] = buildShareMessages([user, assistant], {
      includeAttachments: true,
    });
    expect(out?.parts.map((part) => part.type)).toEqual([
      "tool-searchWeb",
      "tool-fetchPage",
      "text",
      "file",
    ]);
    const fetched = out?.parts.find((part) => part.type === "tool-fetchPage");
    expect(fetched).toMatchObject({
      output: { content: "", num: 2, url: "https://b.test", title: "Beta" },
    });
    expect(out?.metadata).toEqual({ modelId: "m1" });
  });

  it("drops a fetchPage output it cannot read rather than leak the page body", () => {
    const unreadable = {
      ...fetchPart,
      output: { content: "secret page body" },
    } as ChatUIMessage["parts"][number];
    const [out] = buildShareMessages(
      [{ ...assistant, parts: [unreadable, { type: "text", text: "x" }] }],
      { includeAttachments: true },
    );
    expect(out?.parts.map((part) => part.type)).toEqual(["text"]);
  });

  it("does not mutate the input", () => {
    buildShareMessages([assistant], { includeAttachments: false });
    expect(assistant.parts).toHaveLength(6);
    expect(assistant.metadata?.usage).toBeDefined();
  });

  it("keeps user files only when attachments are included", () => {
    const [withFiles] = buildShareMessages([user], { includeAttachments: true });
    expect(withFiles?.parts[0]).toMatchObject({ type: "file" });
    expect(withFiles?.metadata).toBeUndefined();
    const [without] = buildShareMessages([user], { includeAttachments: false });
    expect(without?.parts[0]).toEqual({
      type: "data-attachment-omitted",
      data: {},
    });
  });

  it("uses the version-group key as the snapshot id and keeps stored omitted parts", () => {
    const regenerated: ChatUIMessage = {
      ...assistant,
      id: "a1-v2",
      metadata: { ...assistant.metadata, groupId: "a1" },
    };
    const omitted: ChatUIMessage = {
      id: "u3",
      role: "user",
      parts: [{ type: "data-attachment-omitted", data: {} }],
    };
    const out = buildShareMessages([regenerated, omitted], {
      includeAttachments: true,
    });
    expect(out.map((m) => m.id)).toEqual(["a1", "u3"]);
    expect(out[1]?.parts).toEqual([{ type: "data-attachment-omitted", data: {} }]);
  });

  it("keeps assistant images regardless of the attachments switch", () => {
    const [out] = buildShareMessages([assistant], { includeAttachments: false });
    expect(out?.parts.some((part) => part.type === "file")).toBe(true);
  });

  it("drops rows with nothing displayable", () => {
    const failed: ChatUIMessage = {
      id: "a2",
      role: "assistant",
      parts: [{ type: "reasoning", text: "x" }, { type: "text", text: "" }],
      metadata: { outcome: "failed", errorMessage: "e" },
    };
    expect(buildShareMessages([failed], { includeAttachments: true })).toEqual(
      [],
    );
    expect(isShareable(failed)).toBe(false);
    expect(isShareable(assistant)).toBe(true);
    expect(
      isShareable({
        id: "u2",
        role: "user",
        parts: [file],
      }),
    ).toBe(true);
  });
});

describe("sharesToMarkdown", () => {
  it("renders title, roles, quote, images, omitted placeholder and sources", () => {
    const messages = buildShareMessages([user, assistant], {
      includeAttachments: false,
    });
    const md = sharesToMarkdown({
      title: "T",
      assistantName: "Bot",
      messages,
      fileHref: absoluteFileHref("https://x.test"),
      labels: { you: "You", sources: "Sources", attachmentOmitted: "Omitted" },
    });
    expect(md).toBe(
      [
        "# T",
        "",
        "**You**",
        "",
        "*Omitted*",
        "",
        "> q1\n> q2",
        "",
        "hello",
        "",
        "---",
        "",
        "**Bot** · `m1`",
        "",
        "answer [1] [2]",
        "",
        "![a.png](https://x.test/api/files/gen)",
        "",
        "Sources:\n1. [Alpha](https://a.test)\n2. [Beta](https://b.test)",
      ].join("\n"),
    );
  });
});
