import {
  AUDIO_MEDIA_TYPES,
  IMAGE_MEDIA_TYPES,
  PDF_MEDIA_TYPE,
  VIDEO_MEDIA_TYPES,
} from "@/lib/files/media-types";
import type { FileRecord } from "@/server/files/file.service";
import { getFileStorage } from "@/server/files/storage";

/** Quoted-string fallback: printable ASCII only, quotes and slashes stripped. */
function asciiFallback(filename: string): string {
  const cleaned = filename
    .replace(/["\\\r\n]/g, "_")
    .replace(/[^\x20-\x7e]/g, "_")
    .slice(0, 255);
  return cleaned.length > 0 ? cleaned : "download";
}

/** RFC 5987 percent-encoding, including the characters `encodeURIComponent`
 * leaves bare (`'`, `(`, `)`, `*`). */
function rfc5987(filename: string): string {
  return encodeURIComponent(filename).replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

export function contentDisposition(filename: string, inline: boolean): string {
  const kind = inline ? "inline" : "attachment";
  return `${kind}; filename="${asciiFallback(filename)}"; filename*=UTF-8''${rfc5987(filename)}`;
}

// Media is served inline so it plays in the message's native
// `<audio>`/`<video>` player; everything else is a download. The stored type
// is client-declared and a file can still be accepted by its extension, so a
// prefix match would let `image/svg+xml` uploaded as `x.txt` render as a
// scriptable document on this origin — only exact classified types qualify.
const INLINE_MEDIA_TYPES = new Set<string>([
  ...IMAGE_MEDIA_TYPES,
  ...AUDIO_MEDIA_TYPES,
  ...VIDEO_MEDIA_TYPES,
  PDF_MEDIA_TYPE,
]);

function servesInline(file: FileRecord): boolean {
  return INLINE_MEDIA_TYPES.has(file.mediaType);
}

// The 1h private cache covers originals and thumbnails alike: uploads are
// immutable, so their derivatives are too.
export function baseHeaders(contentType: string, sizeBytes: number): Headers {
  const headers = new Headers();
  headers.set("Content-Type", contentType);
  headers.set("Content-Length", String(sizeBytes));
  headers.set("Cache-Control", "private, max-age=3600");
  // The browser's private cache survives a change of guest session.
  headers.set("Vary", "Cookie");
  headers.set("X-Content-Type-Options", "nosniff");
  return headers;
}

export function contentHeaders(file: FileRecord): Headers {
  const headers = baseHeaders(file.mediaType, file.sizeBytes);
  headers.set(
    "Content-Disposition",
    contentDisposition(file.filename, servesInline(file)),
  );
  return headers;
}

/**
 * Direct access: the bytes never pass through the app. The signed URL
 * overrides the response headers so the redirected object answers with
 * exactly the Content-Type and inline/attachment disposition the relay path
 * would have used — and clients (img/audio/video tags, new tabs) follow the
 * 302 without any client-side branch. `createPresignedGet` is optional only
 * because local disk cannot sign; direct access requires S3 at boot. The
 * redirect cache must expire long before the signed URL does.
 */
export async function presignedDownloadResponse(
  file: FileRecord,
  options = { expiresSec: 3600, cacheMaxAgeSec: 300 },
): Promise<Response> {
  const url = await getFileStorage().createPresignedGet!(file.storageKey, {
    expiresSec: options.expiresSec,
    responseContentType: file.mediaType,
    ...(options.cacheMaxAgeSec === 0 ? { responseCacheControl: "private, no-store" } : {}),
    responseContentDisposition: contentDisposition(
      file.filename,
      servesInline(file),
    ),
  });
  return new Response(null, {
    status: 302,
    headers: {
      Location: url,
      Vary: "Cookie",
      "Cache-Control": options.cacheMaxAgeSec === 0 ? "private, no-store" : `private, max-age=${options.cacheMaxAgeSec}`,
    },
  });
}
