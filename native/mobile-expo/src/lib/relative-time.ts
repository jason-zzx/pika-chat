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
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay === 1) return locale === "zh" ? "昨天" : "1d";
  if (diffDay < 30) return `${diffDay}d`;

  const date = new Date(ts);
  const md = `${date.getMonth() + 1}/${date.getDate()}`;
  return date.getFullYear() === new Date(nowMs).getFullYear()
    ? md
    : `${date.getFullYear()}/${md}`;
}
