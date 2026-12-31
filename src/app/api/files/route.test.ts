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
  const HELLO = new File(["hello"], "a.txt", { type: "text/plain" });

  async function multipart(
    entries: [string, string | File][] = [["file", HELLO]],
  ): Promise<{ body: ArrayBuffer; contentType: string }> {
    const form = new FormData();
    for (const [name, value] of entries) form.append(name, value);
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

  it.each([
    [
      "content that looks like part headers and boundaries",
      "报告 \"x\"\r\n;=é.txt",
      "a\r\n\r\nb\r\n--c\r\n------formdata-undici-0\r\n--\r\n\0é\r\n",
    ],
    ["an empty file", "a.txt", ""],
  ])("hands over bytes, name and type of %s", async (_name, filename, content) => {
    uploadFile.mockResolvedValue({ id: "file-1" });
    const { body, contentType } = await multipart([
      ["file", new File([content], filename, { type: "text/x-test" })],
      ["ignored", "after the file"],
    ]);

    const response = await POST(
      new Request("http://test/api/files", {
        method: "POST",
        headers: { "content-type": contentType, "content-length": String(body.byteLength) },
        body,
      }),
      undefined,
    );

    expect(response.status).toBe(201);
    expect(uploadFile).toHaveBeenCalledExactlyOnceWith(
      { filename, mediaType: "text/x-test", data: Buffer.from(content) },
      ACTOR,
    );
  });

  it.each([
    ["a body that ends inside the file", 42, () => multipart()],
    ["a field before an empty file", 0, () => multipart([["note", "x"], ["file", new File([], "a.txt")]])],
    ["a file under another name", 0, () => multipart([["other", HELLO]])],
    ["a large field after the file", 0, () => multipart([["file", HELLO], ["note", "x".repeat(64 * 1024)]])],
    [
      // The first line is empty then, and the file would be cut at its own first line.
      "a line break before the first boundary",
      0,
      async () => {
        const { body, contentType } = await multipart([["file", new File(["a\r\nb"], "a.txt")]]);
        return { body: await new Blob(["\r\n", body]).arrayBuffer(), contentType };
      },
    ],
    [
      // Searching the content for all of this line would take over a minute.
      "a first line far longer than a boundary",
      0,
      async () => {
        const line = "-".repeat(64 * 1024);
        const content = `\r\n${line.slice(1)}x`.repeat(12) + "-".repeat(4 * 1024 ** 2);
        return {
          body: await new Blob([`${line}\r\n\r\n${content}`]).arrayBuffer(),
          contentType: "multipart/form-data; boundary=x",
        };
      },
    ],
  ])("rejects %s as an unsupported upload", async (_name, missingBytes, build) => {
    const { body, contentType } = await build();

    const response = await POST(
      new Request("http://test/api/files", {
        method: "POST",
        headers: { "content-type": contentType, "content-length": String(body.byteLength) },
        body: body.slice(0, body.byteLength - missingBytes),
      }),
      undefined,
    );

    expect(response.status).toBe(400);
    expect((await response.json()).error.messageKey).toBe("file.unsupportedType");
    expect(uploadFile).not.toHaveBeenCalled();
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
