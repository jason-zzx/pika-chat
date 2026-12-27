import PikaWebViewModule from "../../modules/pika-webview";
import {
  addKnowledge,
  ApiError,
  completeFileUpload,
  deleteFile,
  notifyUnauthorized,
  parseApiErrorBody,
  presignFileUpload,
  type FileLimits,
  type KnowledgeDocument,
  type UploadedFile,
} from "./api";

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}

/** Rejects obvious images, audio, and video on-device; lets the server validate all document formats. */
export function isBlockedNonDocument(mimeType: string): boolean {
  return /^(image|audio|video)\//i.test(mimeType);
}

export type KnowledgeUploadPhase =
  | { stage: "uploading"; progress: number | null }
  | { stage: "extracting" };

type MultipartUploadCall = {
  url: string;
  headers?: Record<string, string>;
  parameters?: Record<string, string>;
  mimeType?: string;
  onProgress?: (progress: { bytesSent: number; totalBytes: number }) => void;
};

export type MultipartUploader = (
  call: MultipartUploadCall,
) => Promise<{ status: number; body: string }>;

function uploadError(
  messageKey: string,
  params?: Record<string, string>,
): ApiError {
  return new ApiError({ status: 400, messageKey, params, message: messageKey });
}

export async function uploadKnowledgeDocument(input: {
  origin: string;
  assistantId: string;
  file: { name: string; mimeType: string; sizeBytes: number };
  limits: FileLimits;
  onPhase?: (phase: KnowledgeUploadPhase) => void;
  uploadMultipart: MultipartUploader;
}): Promise<KnowledgeDocument> {
  const { origin, assistantId, file, limits, onPhase, uploadMultipart } = input;

  if (isBlockedNonDocument(file.mimeType)) {
    throw uploadError("knowledge.unsupported");
  }
  if (file.sizeBytes <= 0) {
    throw uploadError("knowledge.empty");
  }
  if (file.sizeBytes > limits.maxFileBytes) {
    throw uploadError("file.tooLarge", {
      limit: formatBytes(limits.maxFileBytes),
    });
  }

  const reportProgress = (p: { bytesSent: number; totalBytes: number }) => {
    const pct =
      p.totalBytes > 0
        ? Math.min(100, Math.round((p.bytesSent * 100) / p.totalBytes))
        : null;
    onPhase?.({ stage: "uploading", progress: pct });
  };

  onPhase?.({ stage: "uploading", progress: 0 });
  let uploaded: UploadedFile;

  if (limits.directUpload) {
    const presigned = await presignFileUpload(origin, {
      filename: file.name,
      mediaType: file.mimeType || "application/octet-stream",
      sizeBytes: file.sizeBytes,
    });
    try {
      const s3Res = await uploadMultipart({
        url: presigned.post.url,
        parameters: presigned.post.fields,
        mimeType: file.mimeType || undefined,
        onProgress: reportProgress,
      });
      if (s3Res.status < 200 || s3Res.status >= 300) {
        throw uploadError("file.uploadFailed");
      }
      uploaded = await completeFileUpload(origin, presigned.fileId);
    } catch (err) {
      await deleteFile(origin, presigned.fileId).catch(() => {});
      throw err;
    }
  } else {
    const cookie = await PikaWebViewModule.getCookie(origin);
    const res = await uploadMultipart({
      url: `${origin}/api/files`,
      headers: {
        accept: "application/json",
        origin,
        ...(cookie ? { cookie } : undefined),
      },
      mimeType: file.mimeType || undefined,
      onProgress: reportProgress,
    });
    if (res.status === 401) notifyUnauthorized(origin);
    if (res.status < 200 || res.status >= 300) {
      throw parseApiErrorBody(res.status, res.body, "/api/files");
    }
    uploaded = JSON.parse(res.body) as UploadedFile;
  }

  onPhase?.({ stage: "extracting" });
  return addKnowledge(origin, assistantId, uploaded.id);
}
