let cached: string | undefined;

/** Browser IANA zone, e.g. "Asia/Shanghai". Resolved once: building an
 * `Intl.DateTimeFormat` per call is measurable across a long message list. */
export const localTimeZone = () => {
  cached ??= Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  return cached;
};
