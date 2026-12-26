import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";

import {
  deleteAssistant,
  deleteTopic,
  getDemoUsage,
  listActiveGenerations,
  listAssistants,
  listFavoriteTopics,
  listTopicPage,
  renameTopic,
  setTopicFavorite,
  type AssistantSummary,
  type GenerationSummary,
} from "../../lib/api";

export const hubKeys = {
  all: (origin: string, userId: string) => ["hub", origin, userId] as const,
  assistants: (origin: string, userId: string) =>
    ["hub", origin, userId, "assistants"] as const,
  favorites: (origin: string, userId: string, assistantId: string) =>
    ["hub", origin, userId, "favorites", assistantId] as const,
  topics: (origin: string, userId: string, assistantId: string) =>
    ["hub", origin, userId, "topics", assistantId] as const,
  activeGenerations: (origin: string, userId: string) =>
    ["hub", origin, userId, "generations"] as const,
  demoUsage: (origin: string, userId: string) =>
    ["hub", origin, userId, "demo-usage"] as const,
};

export function useHubData(params: {
  origin: string;
  userId: string;
  isGuest: boolean;
  selectedAssistantId: string | null;
  hubOpen: boolean;
}) {
  const { origin, userId, isGuest, selectedAssistantId, hubOpen } = params;
  const queryClient = useQueryClient();

  const assistantsQuery = useQuery({
    queryKey: hubKeys.assistants(origin, userId),
    queryFn: () => listAssistants(origin),
    staleTime: 10_000,
  });

  const assistants: AssistantSummary[] =
    assistantsQuery.data?.assistants ?? [];
  const effectiveAssistantId =
    (selectedAssistantId &&
    assistants.some((a) => a.id === selectedAssistantId)
      ? selectedAssistantId
      : assistants[0]?.id) ?? null;

  const favoritesQuery = useQuery({
    queryKey: hubKeys.favorites(origin, userId, effectiveAssistantId ?? ""),
    queryFn: () => listFavoriteTopics(origin, effectiveAssistantId ?? ""),
    enabled: effectiveAssistantId !== null,
  });

  const topicsQuery = useInfiniteQuery({
    queryKey: hubKeys.topics(origin, userId, effectiveAssistantId ?? ""),
    queryFn: ({ pageParam }) =>
      listTopicPage(origin, effectiveAssistantId ?? "", pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: effectiveAssistantId !== null,
  });

  const activeGenerationsQuery = useQuery({
    queryKey: hubKeys.activeGenerations(origin, userId),
    queryFn: () => listActiveGenerations(origin),
    refetchInterval: (query) =>
      hubOpen && (query.state.data?.generations.length ?? 0) > 0
        ? 15_000
        : false,
  });

  const demoUsageQuery = useQuery({
    queryKey: hubKeys.demoUsage(origin, userId),
    queryFn: () => getDemoUsage(origin),
    enabled: isGuest,
  });

  const invalidateCurrentAssistant = () => {
    if (!effectiveAssistantId) return;
    void queryClient.invalidateQueries({
      queryKey: hubKeys.favorites(origin, userId, effectiveAssistantId),
    });
    void queryClient.invalidateQueries({
      queryKey: hubKeys.topics(origin, userId, effectiveAssistantId),
    });
  };

  // Refresh Hub queries every time Hub slides open.
  const prevHubOpenRef = useRef(hubOpen);
  useEffect(() => {
    const justOpened = hubOpen && !prevHubOpenRef.current;
    prevHubOpenRef.current = hubOpen;
    if (!justOpened) return;
    void queryClient.invalidateQueries({
      queryKey: hubKeys.all(origin, userId),
    });
  }, [hubOpen, origin, userId, queryClient]);

  // When an active generation finishes while polling, refresh topics & favorites.
  const prevActiveIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const generations = activeGenerationsQuery.data?.generations;
    if (!generations) return;
    const nextIds = new Set(generations.map((g) => g.id));
    const anyFinished = [...prevActiveIdsRef.current].some(
      (id) => !nextIds.has(id),
    );
    prevActiveIdsRef.current = nextIds;
    if (!anyFinished) return;
    invalidateCurrentAssistant();
    if (isGuest) {
      void queryClient.invalidateQueries({
        queryKey: hubKeys.demoUsage(origin, userId),
      });
    }
  }, [
    activeGenerationsQuery.data,
    effectiveAssistantId,
    origin,
    userId,
    isGuest,
    queryClient,
  ]);

  const generationByTopic = useMemo(() => {
    const map = new Map<string, GenerationSummary>();
    for (const gen of activeGenerationsQuery.data?.generations ?? []) {
      if (gen.topicId) {
        map.set(gen.topicId, gen);
      }
    }
    return map;
  }, [activeGenerationsQuery.data]);

  const favoriteMutation = useMutation({
    mutationFn: ({ topicId, favorite }: { topicId: string; favorite: boolean }) =>
      setTopicFavorite(origin, topicId, favorite),
    onSuccess: invalidateCurrentAssistant,
  });

  const renameMutation = useMutation({
    mutationFn: ({ topicId, title }: { topicId: string; title: string }) =>
      renameTopic(origin, topicId, title),
    onSuccess: invalidateCurrentAssistant,
  });

  const deleteTopicMutation = useMutation({
    mutationFn: (topicId: string) => deleteTopic(origin, topicId),
    onSuccess: () => {
      invalidateCurrentAssistant();
      void queryClient.invalidateQueries({
        queryKey: hubKeys.assistants(origin, userId),
      });
    },
  });

  const deleteAssistantMutation = useMutation({
    mutationFn: (assistantId: string) => deleteAssistant(origin, assistantId),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: hubKeys.assistants(origin, userId),
      });
    },
  });

  const recentTopics = useMemo(
    () => topicsQuery.data?.pages.flatMap((p) => p.topics) ?? [],
    [topicsQuery.data],
  );

  return {
    assistants,
    effectiveAssistantId,
    assistantsQuery,
    favorites: favoritesQuery.data?.topics ?? [],
    recentTopics,
    topicsQuery,
    generationByTopic,
    demoUsage: demoUsageQuery.data ?? null,
    favoriteMutation,
    renameMutation,
    deleteTopicMutation,
    deleteAssistantMutation,
    refreshAll: () =>
      queryClient.refetchQueries({
        queryKey: hubKeys.all(origin, userId),
        type: "active",
      }),
  };
}
