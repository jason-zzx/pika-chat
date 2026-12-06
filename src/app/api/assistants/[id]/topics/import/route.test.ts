import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireMember, importConversation, assertUploadQuota } = vi.hoisted(() => ({
  requireMember: vi.fn(),
  importConversation: vi.fn(),
  assertUploadQuota: vi.fn(),
}));

vi.mock("@/server/auth/actor", () => ({ requireMember }));
vi.mock("@/server/files/quota", () => ({ assertUploadQuota }));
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

async function post(
  text: string | null,
  uploads: string[],
  options: { contentLength: boolean } = { contentLength: true },
) {
  const form = new FormData();
  if (text !== null) {
    form.append("conversation", text);
  }
  for (const name of uploads) {
    form.append("files", new File(["x"], name));
  }
  // A real client announces the multipart length; a constructed Request does not.
  const encoded = new Response(form);
  const body = await encoded.arrayBuffer();
  const headers = new Headers({
    "content-type": encoded.headers.get("content-type") ?? "",
  });
  if (options.contentLength) {
    headers.set("content-length", String(body.byteLength));
  }
  return POST(
    new Request("http://test/api/assistants/a1/topics/import", {
      method: "POST",
      headers,
      body,
    }),
    { params: Promise.resolve({ id: "a1" }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  requireMember.mockResolvedValue({ userId: "u1", role: "user" });
  importConversation.mockResolvedValue({ topicId: "t1", assistantId: "a1" });
});

describe("POST /api/assistants/[id]/topics/import", () => {
  it("answers 401 without a session", async () => {
    requireMember.mockRejectedValue(new AppError("UNAUTHENTICATED", 401, "auth.required"));
    expect((await post(JSON.stringify(conversation), ["files/a.png"])).status).toBe(401);
  });

  it("refuses a body without Content-Length before reading it", async () => {
    const response = await post(JSON.stringify(conversation), ["files/a.png"], {
      contentLength: false,
    });
    expect(response.status).toBe(400);
    expect((await response.json()).error.messageKey).toBe("import.invalidFile");
    expect(assertUploadQuota).not.toHaveBeenCalled();
    expect(importConversation).not.toHaveBeenCalled();
  });

  it("refuses a body that cannot fit the storage quota before reading it", async () => {
    assertUploadQuota.mockRejectedValueOnce(
      new AppError("QUOTA_EXCEEDED", 413, "file.quotaExceeded"),
    );
    const response = await post(JSON.stringify(conversation), ["files/a.png"]);
    expect(response.status).toBe(413);
    expect(importConversation).not.toHaveBeenCalled();
  });

  it("creates the topic and keeps the archive path as the file name", async () => {
    const response = await post(JSON.stringify(conversation), ["files/a.png"]);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ topic: { id: "t1", assistantId: "a1" } });
    expect([...importConversation.mock.calls[0]?.[2].keys()]).toEqual(["files/a.png"]);
  });

  it("rejects a body that is not multipart as import.invalidFile", async () => {
    const response = await POST(
      new Request("http://test/api/assistants/a1/topics/import", {
        method: "POST",
        headers: { "content-type": "application/json", "content-length": "2" },
        body: "{}",
      }),
      { params: Promise.resolve({ id: "a1" }) },
    );
    expect(response.status).toBe(400);
    expect((await response.json()).error.messageKey).toBe("import.invalidFile");
    expect(importConversation).not.toHaveBeenCalled();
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
