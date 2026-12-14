/** Requests need the current IANA zone, even if the tab stayed open. */
export const localTimeZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;

let cached: string | undefined;

/** Share one Intl lookup across rows in a synchronous render batch only. */
export function displayTimeZone() {
  if (cached === undefined) {
    cached = localTimeZone();
    queueMicrotask(() => {
      cached = undefined;
    });
  }
  return cached;
}
