import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireActor, listFilesForActor, uploadFile, sweepOrphanFiles } =
  vi.hoisted(() => ({
    requireActor: vi.fn(),
    listFilesForActor: vi.fn(),
    uploadFile: vi.fn(),
    sweepOrphanFiles: vi.fn(),
  }));

vi.mock("@/server/auth/actor", () => ({ requireActor }));
vi.mock("@/server/files/file.service", () => ({
  listFilesForActor,
  uploadFile,
  sweepOrphanFiles,
}));

import { FILE_LIST_DEFAULT_LIMIT } from "@/lib/files/constants";
import { AppError } from "@/server/errors";

import { GET, POST } from "./route";

const ACTOR = { userId: "user-1", role: "user" };
const PAGE = { files: [], totalCount: 0, totalBytes: 0 };

function request(query = "") {
  return new Request(`http://test/api/files${query}`);
}

beforeEach(() => {
  vi.clearAllMocks();
  requireActor.mockResolvedValue(ACTOR);
  listFilesForActor.mockResolvedValue(PAGE);
});

describe("GET /api/files", () => {
  it("passes the parsed paging and category through", async () => {
    const response = await GET(
      request("?offset=10&limit=20&category=image"),
      undefined,
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual(PAGE);
    expect(listFilesForActor).toHaveBeenCalledWith(ACTOR, {
      offset: 10,
      limit: 20,
      category: "image",
    });
  });

  it("defaults offset and limit when omitted", async () => {
    await GET(request(), undefined);
    expect(listFilesForActor).toHaveBeenCalledWith(ACTOR, {
      offset: 0,
      limit: FILE_LIST_DEFAULT_LIMIT,
      category: undefined,
    });
  });

  it("falls back for malformed paging instead of failing the list", async () => {
    await GET(request("?limit=nope&offset=-5"), undefined);
    expect(listFilesForActor).toHaveBeenCalledWith(ACTOR, {
      offset: 0,
      limit: FILE_LIST_DEFAULT_LIMIT,
      category: undefined,
    });
  });

  it("rejects an unknown category with 400", async () => {
    const response = await GET(request("?category=bogus"), undefined);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_FAILED" },
    });
    expect(listFilesForActor).not.toHaveBeenCalled();
  });

  it("requires authentication", async () => {
    requireActor.mockRejectedValue(
      new AppError("UNAUTHENTICATED", 401, "auth.required"),
    );
    const response = await GET(request(), undefined);
    expect(response.status).toBe(401);
  });
});

describe("POST /api/files", () => {
  async function multipart(): Promise<{ body: ArrayBuffer; contentType: string }> {
    const form = new FormData();
    form.append("file", new File(["hello"], "a.txt", { type: "text/plain" }));
    const encoded = new Response(form);
    return {
      body: await encoded.arrayBuffer(),
      contentType: encoded.headers.get("content-type") ?? "",
    };
  }

  it("uploads a body whose Content-Length is within the limit", async () => {
    uploadFile.mockResolvedValue({ id: "file-1" });
    const { body, contentType } = await multipart();

    const response = await POST(
      new Request("http://test/api/files", {
        method: "POST",
        headers: { "content-type": contentType, "content-length": String(body.byteLength) },
        body,
      }),
      undefined,
    );

    expect(response.status).toBe(201);
    expect(uploadFile).toHaveBeenCalledOnce();
  });

  it("rejects a body that is not multipart as an unsupported upload", async () => {
    const response = await POST(
      new Request("http://test/api/files", {
        method: "POST",
        headers: { "content-type": "text/plain", "content-length": "5" },
        body: "hello",
      }),
      undefined,
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error.messageKey).toBe("file.unsupportedType");
    expect(uploadFile).not.toHaveBeenCalled();
  });

  it.each([
    ["no Content-Length (chunked)", undefined],
    ["a Content-Length over the limit", String(1024 ** 3)],
  ])("rejects %s before reading the body", async (_name, contentLength) => {
    const { body, contentType } = await multipart();
    const headers = new Headers({ "content-type": contentType });
    if (contentLength !== undefined) {
      headers.set("content-length", contentLength);
    }

    const response = await POST(
      new Request("http://test/api/files", { method: "POST", headers, body }),
      undefined,
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error.messageKey).toBe("file.tooLarge");
    expect(uploadFile).not.toHaveBeenCalled();
  });
});
