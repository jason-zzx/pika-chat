// Not async: a rejected handler promise never reaches the page's
// `worker.onerror`, while a sync throw and `reportError` do.
self.onmessage = (event: MessageEvent<ImageBitmap>) => {
  const canvas = new OffscreenCanvas(event.data.width, event.data.height);
  canvas.getContext("2d")?.drawImage(event.data, 0, 0);
  canvas
    .convertToBlob({ type: "image/png" })
    .then((blob) => self.postMessage(blob), reportError);
};
