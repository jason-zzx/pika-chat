import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getCookieMock = vi.hoisted(() => vi.fn(async () => "sid=abc"));
const setCookiesMock = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("../../modules/pika-webview", () => ({
  default: {
    getCookie: getCookieMock,
    setCookies: setCookiesMock,
  },
}));

import {
  ApiError,
  setUnauthorizedHandler,
  type FileLimits,
  type KnowledgeDocument,
} from "./api";
import {
  isBlockedNonDocument,
  uploadKnowledgeDocument,
  type MultipartUploader,
} from "./knowledge-upload";

const ORIGIN = "https://chat.example.com";

const LIMITS: FileLimits = {
  maxFileBytes: 20 * 1024 * 1024,
  directUpload: false,
};

const DOC: KnowledgeDocument = {
  id: "doc-1",
  filename: "年度报告.pdf",
  sizeBytes: 1024,
  createdAt: "2026-12-26T00:00:00.000Z",
  coverage: "text",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("knowledge-upload", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
    getCookieMock.mockResolvedValue("sid=abc");
    setUnauthorizedHandler(null);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setUnauthorizedHandler(null);
  });

  it("blocks images, audio, video, and oversized files before uploading", async () => {
    expect(isBlockedNonDocument("image/jpeg")).toBe(true);
    expect(isBlockedNonDocument("audio/mpeg")).toBe(true);
    expect(isBlockedNonDocument("video/mp4")).toBe(true);
    expect(isBlockedNonDocument("application/pdf")).toBe(false);
    expect(isBlockedNonDocument("")).toBe(false);

    const uploadMultipart = vi.fn();
    await expect(
      uploadKnowledgeDocument({
        origin: ORIGIN,
        assistantId: "a1",
        file: { name: "pic.png", mimeType: "image/png", sizeBytes: 100 },
        limits: LIMITS,
        uploadMultipart,
      }),
    ).rejects.toMatchObject({ messageKey: "knowledge.unsupported" });

    await expect(
      uploadKnowledgeDocument({
        origin: ORIGIN,
        assistantId: "a1",
        file: {
          name: "huge.pdf",
          mimeType: "application/pdf",
          sizeBytes: LIMITS.maxFileBytes + 1,
        },
        limits: LIMITS,
        uploadMultipart,
      }),
    ).rejects.toMatchObject({ messageKey: "file.tooLarge" });
    expect(uploadMultipart).not.toHaveBeenCalled();
  });

  it("uploads via proxy when directUpload is false and triggers 401 handler", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(DOC));
    const uploadMultipart = vi.fn(async () => ({
      status: 201,
      body: JSON.stringify({
        id: "file-1",
        url: "/api/files/file-1",
        filename: "年度报告.pdf",
        mediaType: "application/pdf",
        sizeBytes: 1024,
      }),
    }));
    const phases: string[] = [];

    const doc = await uploadKnowledgeDocument({
      origin: ORIGIN,
      assistantId: "a1",
      file: {
        name: "年度报告.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1024,
      },
      limits: LIMITS,
      onPhase: (p) => phases.push(p.stage),
      uploadMultipart,
    });

    expect(doc).toEqual(DOC);
    expect(uploadMultipart).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `${ORIGIN}/api/files`,
        headers: expect.objectContaining({
          cookie: "sid=abc",
          origin: ORIGIN,
        }),
      }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      `${ORIGIN}/api/assistants/a1/knowledge`,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ fileId: "file-1" }),
      }),
    );
    expect(phases).toEqual(["uploading", "extracting"]);

    const onUnauthorized = vi.fn();
    setUnauthorizedHandler(onUnauthorized);
    await expect(
      uploadKnowledgeDocument({
        origin: ORIGIN,
        assistantId: "a1",
        file: { name: "a.pdf", mimeType: "application/pdf", sizeBytes: 100 },
        limits: LIMITS,
        uploadMultipart: vi.fn(async () => ({
          status: 401,
          body: JSON.stringify({
            error: { code: "UNAUTHENTICATED", messageKey: "auth.required" },
          }),
        })),
      }),
    ).rejects.toBeInstanceOf(ApiError);
    expect(onUnauthorized).toHaveBeenCalledWith(ORIGIN);
  });

  it("uploads via S3 presigned POST without cookies, passes fields, and cleans up on failure", async () => {
    const presignBody = {
      fileId: "file-s3",
      post: {
        url: "https://s3.example.com/bucket",
        fields: { key: "k1", policy: "p1" },
      },
    };
    const uploadedBody = {
      id: "file-s3",
      url: "/api/files/file-s3",
      filename: "年度报告.pdf",
      mediaType: "application/pdf",
      sizeBytes: 1024,
    };

    // Happy path: presign -> S3 POST -> complete -> addKnowledge
    fetchMock
      .mockResolvedValueOnce(jsonResponse(presignBody))
      .mockResolvedValueOnce(jsonResponse(uploadedBody))
      .mockResolvedValueOnce(jsonResponse(DOC));
    const uploadMultipart = vi.fn<MultipartUploader>(async () => ({
      status: 204,
      body: "",
    }));

    await uploadKnowledgeDocument({
      origin: ORIGIN,
      assistantId: "a1",
      file: {
        name: "年度报告.pdf",
        mimeType: "application/pdf",
        sizeBytes: 1024,
      },
      limits: { ...LIMITS, directUpload: true },
      uploadMultipart,
    });

    expect(uploadMultipart).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "https://s3.example.com/bucket",
        parameters: { key: "k1", policy: "p1" },
      }),
    );
    expect(uploadMultipart.mock.calls[0]?.[0]?.headers).toBeUndefined();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${ORIGIN}/api/files/presign`,
      `${ORIGIN}/api/files/complete`,
      `${ORIGIN}/api/assistants/a1/knowledge`,
    ]);

    // S3 failure triggers best-effort DELETE /api/files/<id>.
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(jsonResponse(presignBody))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(
      uploadKnowledgeDocument({
        origin: ORIGIN,
        assistantId: "a1",
        file: { name: "a.pdf", mimeType: "application/pdf", sizeBytes: 100 },
        limits: { ...LIMITS, directUpload: true },
        uploadMultipart: vi.fn(async () => ({ status: 403, body: "<Error/>" })),
      }),
    ).rejects.toMatchObject({ messageKey: "file.uploadFailed" });
    expect(fetchMock).toHaveBeenLastCalledWith(
      `${ORIGIN}/api/files/file-s3`,
      expect.objectContaining({ method: "DELETE" }),
    );

    // /complete failure also triggers best-effort DELETE /api/files/<id>.
    fetchMock.mockReset();
    fetchMock
      .mockResolvedValueOnce(jsonResponse(presignBody))
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { code: "VALIDATION_FAILED", messageKey: "file.uploadFailed" } },
          400,
        ),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(
      uploadKnowledgeDocument({
        origin: ORIGIN,
        assistantId: "a1",
        file: { name: "a.pdf", mimeType: "application/pdf", sizeBytes: 100 },
        limits: { ...LIMITS, directUpload: true },
        uploadMultipart: vi.fn(async () => ({ status: 204, body: "" })),
      }),
    ).rejects.toMatchObject({ messageKey: "file.uploadFailed" });
    expect(fetchMock).toHaveBeenLastCalledWith(
      `${ORIGIN}/api/files/file-s3`,
      expect.objectContaining({ method: "DELETE" }),
    );
  });
});
