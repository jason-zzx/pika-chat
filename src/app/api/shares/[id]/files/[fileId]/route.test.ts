import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSharedFile, isS3DirectAccessEnabled, getFileStorage, resolveActor } =
  vi.hoisted(() => ({
    getSharedFile: vi.fn(),
    isS3DirectAccessEnabled: vi.fn(),
    getFileStorage: vi.fn(),
    resolveActor: vi.fn(),
  }));

vi.mock("@/server/auth/actor", () => ({ resolveActor }));
// The real visibility rule, running against the mocked `resolveActor`.
vi.mock("@/server/services/share.service", async (importOriginal) => ({
  canViewShare: (
    await importOriginal<typeof import("@/server/services/share.service")>()
  ).canViewShare,
  getSharedFile,
}));
vi.mock("@/server/files/limits", () => ({
  isS3DirectAccessEnabled,
  maxFileBytes: vi.fn(),
}));
vi.mock("@/server/files/storage", () => ({ getFileStorage }));

import { GET } from "./route";

const FILE = {
  id: "file-1",
  userId: "user-1",
  filename: "a.png",
  mediaType: "image/png",
  sizeBytes: 3,
  storageKey: "user-1/file-1",
};

function context(id: string, fileId: string) {
  return { params: Promise.resolve({ id, fileId }) };
}

const storageGet = vi.fn();
const createPresignedGet = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  getSharedFile.mockReturnValue({ file: FILE, visibility: "public" });
  resolveActor.mockResolvedValue(null);
  isS3DirectAccessEnabled.mockReturnValue(false);
  storageGet.mockResolvedValue(Buffer.from("png"));
  createPresignedGet.mockResolvedValue("https://s3.test/signed-get");
  getFileStorage.mockReturnValue({ get: storageGet, createPresignedGet });
});

describe("GET /api/shares/[id]/files/[fileId]", () => {
  it("relays a file the share references, without a session, marked noindex", async () => {
    const response = await GET(
      new Request("http://test/api/shares/shr_1/files/file-1"),
      context("shr_1", "file-1"),
    );

    expect(response.status).toBe(200);
    expect(getSharedFile).toHaveBeenCalledWith("shr_1", "file-1");
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    expect(Buffer.from(await response.arrayBuffer()).toString()).toBe("png");
  });

  it("404s a file outside the share (or a dead share) without touching storage", async () => {
    getSharedFile.mockReturnValue(null);

    const response = await GET(
      new Request("http://test/api/shares/shr_1/files/file-2"),
      context("shr_1", "file-2"),
    );

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "NOT_FOUND", messageKey: "share.notFound" },
    });
    expect(storageGet).not.toHaveBeenCalled();
    expect(createPresignedGet).not.toHaveBeenCalled();
  });

  it("answers 401 for an instance share without a session, storage untouched", async () => {
    getSharedFile.mockReturnValue({ file: FILE, visibility: "instance" });

    const response = await GET(
      new Request("http://test/api/shares/shr_1/files/file-1"),
      context("shr_1", "file-1"),
    );

    expect(response.status).toBe(401);
    expect(storageGet).not.toHaveBeenCalled();
    expect(createPresignedGet).not.toHaveBeenCalled();
  });

  it("serves an instance share file to a signed-in session", async () => {
    getSharedFile.mockReturnValue({ file: FILE, visibility: "instance" });
    resolveActor.mockResolvedValue({ userId: "user-2", role: "user" });

    const response = await GET(
      new Request("http://test/api/shares/shr_1/files/file-1"),
      context("shr_1", "file-1"),
    );

    expect(response.status).toBe(200);
  });

  it("redirects to a presigned GET under direct access", async () => {
    isS3DirectAccessEnabled.mockReturnValue(true);

    const response = await GET(
      new Request("http://test/api/shares/shr_1/files/file-1"),
      context("shr_1", "file-1"),
    );

    expect(response.status).toBe(302);
    expect(response.headers.get("Location")).toBe("https://s3.test/signed-get");
    expect(response.headers.get("X-Robots-Tag")).toBe("noindex");
    // Short-lived so a revoked share stops serving within minutes.
    expect(response.headers.get("Cache-Control")).toBe("private, max-age=60");
    expect(createPresignedGet).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ expiresSec: 300 }),
    );
    expect(storageGet).not.toHaveBeenCalled();
  });
});
