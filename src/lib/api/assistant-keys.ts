export const assistantKeys = {
  all: ["assistants"] as const,
  tree: (userId: string | null) => [...assistantKeys.all, "tree", userId] as const,
  toggle: (userId: string | null, assistantId: string | undefined, field: string) =>
    [...assistantKeys.all, "toggle", userId, assistantId, field] as const,
  topics: (assistantId: string) =>
    [...assistantKeys.all, "topics", assistantId] as const,
  topicPages: (assistantId: string) =>
    [...assistantKeys.topics(assistantId), "pages"] as const,
  favoriteTopics: (assistantId: string) =>
    [...assistantKeys.topics(assistantId), "favorites"] as const,
};
