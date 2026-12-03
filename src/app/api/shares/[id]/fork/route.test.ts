import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireActor, forkShare } = vi.hoisted(() => ({
  requireActor: vi.fn(),
  forkShare: vi.fn(),
}));

vi.mock("@/server/auth/actor", () => ({ requireActor }));
vi.mock("@/server/services/conversation-import.service", () => ({ forkShare }));

import { AppError } from "@/server/errors";

import { POST } from "./route";

function post(body: unknown) {
  return POST(
    new Request("http://test/api/shares/shr_1/fork", {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id: "shr_1" }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  requireActor.mockResolvedValue({ userId: "u1", role: "user" });
  forkShare.mockResolvedValue({ topicId: "t1", assistantId: "a1" });
});

describe("POST /api/shares/[id]/fork", () => {
  it("answers 401 without a session", async () => {
    requireActor.mockRejectedValue(new AppError("UNAUTHENTICATED", 401, "auth.required"));
    expect((await post({ assistantId: "a1" })).status).toBe(401);
  });

  it("answers 400 without an assistant id", async () => {
    expect((await post({})).status).toBe(400);
  });

  it("creates the topic", async () => {
    const response = await post({ assistantId: "a1" });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ topic: { id: "t1", assistantId: "a1" } });
    expect(forkShare.mock.calls[0]?.[0]).toBe("shr_1");
  });
});
