import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireActor, importConversation } = vi.hoisted(() => ({
  requireActor: vi.fn(),
  importConversation: vi.fn(),
}));

vi.mock("@/server/auth/actor", () => ({ requireActor }));
vi.mock("@/server/services/conversation-import.service", () => ({
  importConversation,
}));

import { AppError } from "@/server/errors";

import { POST } from "./route";

const conversation = {
  format: "pika-chat.conversation",
  version: 1,
  title: "T",
  messages: [
    {
      id: "m1",
      role: "user",
      parts: [
        { type: "file", url: "files/a.png", mediaType: "image/png" },
        { type: "text", text: "hi" },
      ],
    },
  ],
};

function post(text: string | null, uploads: string[]) {
  const form = new FormData();
  if (text !== null) {
    form.append("conversation", text);
  }
  for (const name of uploads) {
    form.append("files", new File(["x"], name));
  }
  return POST(
    new Request("http://test/api/assistants/a1/topics/import", {
      method: "POST",
      body: form,
    }),
    { params: Promise.resolve({ id: "a1" }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  requireActor.mockResolvedValue({ userId: "u1", role: "user" });
  importConversation.mockResolvedValue({ topicId: "t1", assistantId: "a1" });
});

describe("POST /api/assistants/[id]/topics/import", () => {
  it("answers 401 without a session", async () => {
    requireActor.mockRejectedValue(new AppError("UNAUTHENTICATED", 401, "auth.required"));
    expect((await post(JSON.stringify(conversation), ["files/a.png"])).status).toBe(401);
  });

  it("creates the topic and keeps the archive path as the file name", async () => {
    const response = await post(JSON.stringify(conversation), ["files/a.png"]);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ topic: { id: "t1", assistantId: "a1" } });
    expect([...importConversation.mock.calls[0]?.[2].keys()]).toEqual(["files/a.png"]);
  });

  it.each([
    ["malformed JSON", "{", []],
    ["unknown version", JSON.stringify({ ...conversation, version: 2 }), ["files/a.png"]],
    ["no conversation field", null, []],
  ])("rejects %s as import.invalidFile", async (_name, text, uploads) => {
    const response = await post(text, uploads);
    expect(response.status).toBe(400);
    expect((await response.json()).error.messageKey).toBe("import.invalidFile");
    expect(importConversation).not.toHaveBeenCalled();
  });
});
