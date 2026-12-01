import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireActor, getPublicShare, revokeShare } = vi.hoisted(() => ({
  requireActor: vi.fn(),
  getPublicShare: vi.fn(),
  revokeShare: vi.fn(),
}));

vi.mock("@/server/auth/actor", () => ({ requireActor }));
vi.mock("@/server/services/share.service", () => ({
  getPublicShare,
  revokeShare,
}));

import { AppError } from "@/server/errors";

import { DELETE, GET } from "./route";

const ACTOR = { userId: "user-1", role: "user" };

function context(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  requireActor.mockResolvedValue(ACTOR);
  revokeShare.mockResolvedValue(undefined);
});

describe("GET /api/shares/[id]", () => {
  it("serves a live share without a session, marked noindex", async () => {
    getPublicShare.mockReturnValue({ id: "shr_1", title: "T", messages: [] });

    const response = await GET(
      new Request("http://test/api/shares/shr_1"),
      context("shr_1"),
    );

    expect(response.status).toBe(200);
    expect(requireActor).not.toHaveBeenCalled();
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    await expect(response.json()).resolves.toMatchObject({
      share: { id: "shr_1" },
    });
  });

  it("404s a missing, revoked or expired share", async () => {
    getPublicShare.mockReturnValue(null);

    const response = await GET(
      new Request("http://test/api/shares/shr_x"),
      context("shr_x"),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "NOT_FOUND", messageKey: "share.notFound" },
    });
  });
});

describe("DELETE /api/shares/[id]", () => {
  it("revokes as the actor and answers 204", async () => {
    const response = await DELETE(
      new Request("http://test/api/shares/shr_1", { method: "DELETE" }),
      context("shr_1"),
    );

    expect(response.status).toBe(204);
    expect(revokeShare).toHaveBeenCalledWith("shr_1", ACTOR);
  });

  it("answers 401 without a session", async () => {
    requireActor.mockRejectedValue(
      new AppError("UNAUTHENTICATED", 401, "auth.required"),
    );

    const response = await DELETE(
      new Request("http://test/api/shares/shr_1", { method: "DELETE" }),
      context("shr_1"),
    );

    expect(response.status).toBe(401);
    expect(revokeShare).not.toHaveBeenCalled();
  });
});
