import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  requireActor,
  resolveActor,
  getPublicShare,
  revokeShare,
  setShareVisibility,
} = vi.hoisted(() => ({
  requireActor: vi.fn(),
  resolveActor: vi.fn(),
  getPublicShare: vi.fn(),
  revokeShare: vi.fn(),
  setShareVisibility: vi.fn(),
}));

vi.mock("@/server/auth/actor", () => ({ requireActor, resolveActor }));
// The real visibility rule, running against the mocked `resolveActor`.
vi.mock("@/server/services/share.service", async (importOriginal) => ({
  canViewShare: (
    await importOriginal<typeof import("@/server/services/share.service")>()
  ).canViewShare,
  getPublicShare,
  revokeShare,
  setShareVisibility,
}));

import { AppError } from "@/server/errors";

import { DELETE, GET, PATCH } from "./route";

const ACTOR = { userId: "user-1", role: "user" };

function context(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  requireActor.mockResolvedValue(ACTOR);
  resolveActor.mockResolvedValue(null);
  revokeShare.mockResolvedValue(undefined);
});

describe("GET /api/shares/[id]", () => {
  it("serves a live share without a session, marked noindex", async () => {
    getPublicShare.mockReturnValue({
      id: "shr_1",
      title: "T",
      messages: [],
      visibility: "public",
    });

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

  it("answers 401 for an instance share without a session", async () => {
    getPublicShare.mockReturnValue({
      id: "shr_1",
      title: "T",
      messages: [],
      visibility: "instance",
    });

    const response = await GET(
      new Request("http://test/api/shares/shr_1"),
      context("shr_1"),
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: { messageKey: "share.signInRequired" },
    });
  });

  it("serves an instance share to any signed-in session", async () => {
    resolveActor.mockResolvedValue(ACTOR);
    getPublicShare.mockReturnValue({
      id: "shr_1",
      title: "T",
      messages: [],
      visibility: "instance",
    });

    const response = await GET(
      new Request("http://test/api/shares/shr_1"),
      context("shr_1"),
    );

    expect(response.status).toBe(200);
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

describe("PATCH /api/shares/[id]", () => {
  function patch(body: unknown) {
    return new Request("http://test/api/shares/shr_1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("changes visibility as the actor", async () => {
    setShareVisibility.mockResolvedValue({ id: "shr_1", visibility: "instance" });

    const response = await PATCH(patch({ visibility: "instance" }), context("shr_1"));

    expect(response.status).toBe(200);
    expect(setShareVisibility).toHaveBeenCalledWith("shr_1", "instance", ACTOR);
  });

  it("rejects an unknown visibility with 400", async () => {
    const response = await PATCH(patch({ visibility: "x" }), context("shr_1"));

    expect(response.status).toBe(400);
    expect(setShareVisibility).not.toHaveBeenCalled();
  });

  it("answers 401 without a session", async () => {
    requireActor.mockRejectedValue(
      new AppError("UNAUTHENTICATED", 401, "auth.required"),
    );

    const response = await PATCH(patch({ visibility: "public" }), context("shr_1"));

    expect(response.status).toBe(401);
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
