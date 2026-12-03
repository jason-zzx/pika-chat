import { describe, expect, it } from "vitest";

import { conversationFileSchema } from "./conversation-file";

const valid = {
  format: "pika-chat.conversation",
  version: 1,
  title: "T",
  messages: [
    {
      id: "u1",
      role: "user",
      parts: [
        { type: "file", url: "files/a.png", mediaType: "image/png" },
        { type: "data-attachment-omitted", data: {} },
        { type: "text", text: "hi" },
      ],
    },
    {
      id: "a1",
      role: "assistant",
      parts: [{ type: "text", text: "yo" }],
      metadata: { modelId: "m" },
    },
  ],
};

describe("conversationFileSchema", () => {
  it("accepts a valid file", () => {
    expect(conversationFileSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects unknown versions", () => {
    expect(
      conversationFileSchema.safeParse({ ...valid, version: 2 }).success,
    ).toBe(false);
  });

  it("rejects file parts outside files/", () => {
    const outside = {
      id: "u1",
      role: "user",
      parts: [{ type: "file", url: "/api/files/x", mediaType: "image/png" }],
    };
    expect(
      conversationFileSchema.safeParse({ ...valid, messages: [outside] }).success,
    ).toBe(false);
  });

  it("rejects reasoning parts, empty messages and duplicate ids", () => {
    const reasoning = {
      id: "a1",
      role: "assistant",
      parts: [{ type: "reasoning", text: "x" }],
    };
    expect(
      conversationFileSchema.safeParse({ ...valid, messages: [reasoning] }).success,
    ).toBe(false);
    expect(
      conversationFileSchema.safeParse({ ...valid, messages: [] }).success,
    ).toBe(false);
    const [first] = valid.messages;
    expect(
      conversationFileSchema.safeParse({ ...valid, messages: [first, first] })
        .success,
    ).toBe(false);
  });
});
