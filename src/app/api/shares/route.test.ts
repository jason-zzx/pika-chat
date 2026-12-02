import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireActor, createShare, listShares } = vi.hoisted(() => ({
  requireActor: vi.fn(),
  createShare: vi.fn(),
  listShares: vi.fn(),
}));

vi.mock("@/server/auth/actor", () => ({ requireActor }));
vi.mock("@/server/services/share.service", () => ({ createShare, listShares }));

import { AppError } from "@/server/errors";

import { GET, POST } from "./route";

const ACTOR = { userId: "user-1", role: "user" };
const SUMMARY = {
  id: "shr_1",
  title: "T",
  messageCount: 2,
  createdAt: new Date("2026-11-30T00:00:00Z"),
  expiresAt: null,
  visibility: "public",
};
const INPUT = {
  topicId: "tpc_1",
  groupIds: ["g1", "g2"],
  includeAttachments: false,
  expiresIn: "never",
  visibility: "public",
};

function post(body: unknown) {
  return new Request("http://test/api/shares", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  requireActor.mockResolvedValue(ACTOR);
  createShare.mockResolvedValue(SUMMARY);
  listShares.mockResolvedValue([SUMMARY]);
});

describe("POST /api/shares", () => {
  it("creates a share for the actor and answers 201", async () => {
    const response = await POST(post(INPUT), undefined);

    expect(response.status).toBe(201);
    await expect(response.json()).resolves.toEqual({
      share: { ...SUMMARY, createdAt: "2026-11-30T00:00:00.000Z" },
    });
    expect(createShare).toHaveBeenCalledWith(INPUT, ACTOR);
  });

  it.each([
    ["an empty selection", { ...INPUT, groupIds: [] }],
    ["an unknown expiry", { ...INPUT, expiresIn: "1y" }],
    ["an unknown visibility", { ...INPUT, visibility: "friends" }],
    ["a missing visibility", { ...INPUT, visibility: undefined }],
    ["a missing switch", { ...INPUT, includeAttachments: undefined }],
  ])("rejects %s with 400", async (_label, body) => {
    const response = await POST(post(body), undefined);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_FAILED" },
    });
    expect(createShare).not.toHaveBeenCalled();
  });

  it("answers 401 without a session", async () => {
    requireActor.mockRejectedValue(
      new AppError("UNAUTHENTICATED", 401, "auth.required"),
    );

    const response = await POST(post(INPUT), undefined);

    expect(response.status).toBe(401);
    expect(createShare).not.toHaveBeenCalled();
  });
});

describe("GET /api/shares", () => {
  it("lists the actor's shares", async () => {
    const response = await GET(new Request("http://test/api/shares"), undefined);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      shares: [{ id: "shr_1" }],
    });
    expect(listShares).toHaveBeenCalledWith(ACTOR);
  });
});
