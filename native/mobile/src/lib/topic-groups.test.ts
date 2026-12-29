import { describe, expect, it } from "vitest";

import { groupTopicsByTime } from "./topic-groups";

type Stub = { id: string; updatedAt: string };

function localIso(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
): string {
  return new Date(year, month - 1, day, hour, minute, second, ms).toISOString();
}

describe("groupTopicsByTime", () => {
  const now = new Date(2026, 11, 28, 15, 30, 0);

  it("returns empty array for no topics", () => {
    expect(groupTopicsByTime([], now)).toEqual([]);
  });

  it("partitions topics across local midnight boundaries", () => {
    const items: Stub[] = [
      { id: "future", updatedAt: localIso(2026, 12, 28, 16, 0, 0) },
      { id: "today-start", updatedAt: localIso(2026, 12, 28, 0, 0, 0, 0) },
      {
        id: "yesterday-end",
        updatedAt: localIso(2026, 12, 27, 23, 59, 59, 999),
      },
      { id: "yesterday-start", updatedAt: localIso(2026, 12, 27, 0, 0, 0, 0) },
      {
        id: "earlier-end",
        updatedAt: localIso(2026, 12, 26, 23, 59, 59, 999),
      },
      { id: "old", updatedAt: localIso(2026, 1, 5, 12, 0, 0) },
    ];

    const grouped = groupTopicsByTime(items, now);
    expect(grouped.map((g) => g.bucket)).toEqual([
      "today",
      "yesterday",
      "earlier",
    ]);
    expect(grouped[0]?.items.map((x) => x.id)).toEqual([
      "future",
      "today-start",
    ]);
    expect(grouped[1]?.items.map((x) => x.id)).toEqual([
      "yesterday-end",
      "yesterday-start",
    ]);
    expect(grouped[2]?.items.map((x) => x.id)).toEqual(["earlier-end", "old"]);
  });

  it("omits empty buckets", () => {
    const items: Stub[] = [
      { id: "t1", updatedAt: localIso(2026, 12, 28, 9, 0, 0) },
      { id: "e1", updatedAt: localIso(2026, 12, 20, 9, 0, 0) },
    ];
    const grouped = groupTopicsByTime(items, now);
    expect(grouped.map((g) => g.bucket)).toEqual(["today", "earlier"]);
  });
});
