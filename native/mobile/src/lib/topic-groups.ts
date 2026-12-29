type TopicTimeBucket = "today" | "yesterday" | "earlier";

type TopicTimeGroup<T extends { updatedAt: string }> = {
  bucket: TopicTimeBucket;
  items: T[];
};

/** Partitions topics into local-calendar Today / Yesterday / Earlier buckets, omitting empty groups. */
export function groupTopicsByTime<T extends { updatedAt: string }>(
  topics: readonly T[],
  now: Date = new Date(),
): TopicTimeGroup<T>[] {
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startOfYesterday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
  ).getTime();

  const bucketOf = (topic: T): TopicTimeBucket => {
    const ts = Date.parse(topic.updatedAt);
    if (ts >= startOfToday) return "today";
    return ts >= startOfYesterday ? "yesterday" : "earlier";
  };

  return (["today", "yesterday", "earlier"] as const)
    .map((bucket) => ({
      bucket,
      items: topics.filter((topic) => bucketOf(topic) === bucket),
    }))
    .filter((group) => group.items.length > 0);
}
