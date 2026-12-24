import { truncateForHost } from "@/lib/truncate-for-host";

/** How exported files and share links leave the page. Inside a native shell
 * only the `pikaNative` bridge counts: Android WebView has no Web Share and
 * the desktop shell cannot rely on it. */

async function toNativeFile(name: string, blob: Blob) {
  return { name, type: blob.type, data: await blob.arrayBuffer() };
}

async function webShare(data: ShareData) {
  try {
    await navigator.share(data);
  } catch (error) {
    // The user dismissed the system sheet.
    if (!(error instanceof DOMException && error.name === "AbortError")) {
      throw error;
    }
  }
}

export async function saveBlob(name: string, blob: Blob): Promise<void> {
  const native = window.pikaNative;
  if (native?.saveFile) {
    native.saveFile(await toNativeFile(name, blob));
    return;
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  // Safari and Firefox read the blob after `click()` returns; revoking
  // synchronously can cancel the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function canShareLink(): boolean {
  return window.pikaNative
    ? !!window.pikaNative.shareLink
    : typeof navigator.share === "function";
}

export async function shareLink(input: {
  title: string;
  url: string;
}): Promise<void> {
  if (window.pikaNative) {
    // The native hosts reject titles over 500 and drop the whole share.
    window.pikaNative.shareLink?.({
      ...input,
      title: truncateForHost(input.title, 500),
    });
    return;
  }
  await webShare(input);
}

export function canShareFile(file: File): boolean {
  return window.pikaNative
    ? !!window.pikaNative.shareFile
    : navigator.canShare?.({ files: [file] }) === true;
}

/** Needs a fresh user activation in browsers: call it from a button click. */
export async function shareFile(file: File): Promise<void> {
  if (window.pikaNative) {
    window.pikaNative.shareFile?.(await toNativeFile(file.name, file));
    return;
  }
  await webShare({ files: [file] });
}
