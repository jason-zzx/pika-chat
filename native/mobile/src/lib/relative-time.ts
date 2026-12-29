export function formatRelativeTime(
  iso: string,
  locale: "zh" | "en",
  nowMs = Date.now(),
): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";

  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return locale === "zh" ? "刚刚" : "now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;

  // Calendar days, so "昨天" agrees with the Yesterday group of the topic list.
  const date = new Date(ts);
  const now = new Date(nowMs);
  const diffDay = (utcDayStart(now) - utcDayStart(date)) / 86_400_000;
  if (diffDay === 1) return locale === "zh" ? "昨天" : "1d";
  if (diffDay < 30) return `${diffDay}d`;

  const md = `${date.getMonth() + 1}/${date.getDate()}`;
  return date.getFullYear() === now.getFullYear()
    ? md
    : `${date.getFullYear()}/${md}`;
}

/** The local calendar date as a UTC timestamp: every day has 24 hours there. */
function utcDayStart(date: Date): number {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}
