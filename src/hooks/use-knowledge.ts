"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { useAccountUserId } from "@/hooks/use-account-user";
import { demoUsageKeys } from "@/hooks/use-demo-usage";
import { fileKeys } from "@/hooks/use-file-limits";
import { uploadChatFile, uploadChatFileDirect } from "@/lib/api/files";
import { addKnowledge, getKnowledgeSources, listKnowledge, removeKnowledge } from "@/lib/api/knowledge";
import { fileListCategoryOf } from "@/lib/files/media-types";
import { formatBytes } from "@/lib/files/format";
import type { FileLimits } from "@/lib/schemas/file";
import type { AddKnowledge, KnowledgeAnchor, KnowledgeSources } from "@/lib/schemas/knowledge";

export type KnowledgeHitCall = { toolCallId: string; anchors: KnowledgeAnchor[] };
type Source = NonNullable<KnowledgeSources[number]["sources"][number]>;

export const knowledgeKeys = {
  all: (userId: string | null) => ["knowledge", userId] as const,
  assistant: (userId: string | null, id: string) => [...knowledgeKeys.all(userId), id] as const,
  list: (userId: string | null, id: string) => [...knowledgeKeys.assistant(userId, id), "list"] as const,
  sources: (userId: string | null, id: string) => [...knowledgeKeys.assistant(userId, id), "sources"] as const,
  card: (userId: string | null, id: string, topic: string, message: string, calls: KnowledgeHitCall[]) =>
    [...knowledgeKeys.sources(userId, id), topic, message, calls] as const,
};

export function useKnowledge(assistantId: string) {
  const userId = useAccountUserId();
  return useQuery({
    queryKey: knowledgeKeys.list(userId, assistantId),
    queryFn: () => listKnowledge(assistantId),
    enabled: userId !== null,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useKnowledgeSources(assistantId: string, topicId: string, messageId: string, calls: KnowledgeHitCall[]) {
  const userId = useAccountUserId();
  return useQuery({
    // A parallel call may finish between two existing hits. The full group
    // identifies the snapshot; neither the first nor last call alone does.
    queryKey: knowledgeKeys.card(userId, assistantId, topicId, messageId, calls),
    queryFn: async ({ signal }) => {
      const answer = await getKnowledgeSources(topicId, messageId, signal);
      const contexts = new Map<string, Source[]>();
      for (const { toolCallId, anchors } of calls) {
        const sources = answer.find((row) => row.toolCallId === toolCallId)?.sources;
        for (const [i, anchor] of anchors.entries()) {
          const source = sources?.[i];
          if (source?.documentId !== anchor.documentId) {
            contexts.set(anchor.documentId, []);
            continue;
          }
          // Offsets are relative to the excerpt; identical text can occur
          // at multiple absolute positions in the same document.
          const key = `${anchor.documentId}:${anchor.start - source.offset}:${source.text.length}`;
          const group = contexts.get(key);
          if (group) group.push(source);
          else contexts.set(key, [source]);
        }
      }
      return Array.from(contexts, ([key, sources]) => ({ key, sources: sources.sort((a, b) => a.offset - b.offset) }));
    },
    enabled: userId !== null && calls.length > 0,
    refetchOnMount: "always",
    gcTime: 0,
    staleTime: 0,
  });
}

type KnowledgeMutation = AddKnowledge | { file: File; limits: FileLimits } | { remove: string };

export function useKnowledgeMutation(assistantId: string) {
  const client = useQueryClient();
  const userId = useAccountUserId();
  const [uploading, setUploading] = useState(false);
  const mutation = useMutation({
    mutationFn: async (input: KnowledgeMutation) => {
      if ("remove" in input) return removeKnowledge(assistantId, input.remove);
      if (!("file" in input)) return addKnowledge(assistantId, input);
      const { file, limits } = input;
      if (fileListCategoryOf({ filename: file.name, mediaType: file.type }) !== "document") {
        throw { error: { code: "VALIDATION_FAILED", messageKey: "knowledge.unsupported" } };
      }
      if (file.size > limits.maxFileBytes) {
        throw { error: { code: "VALIDATION_FAILED", messageKey: "file.tooLarge", params: { limit: formatBytes(limits.maxFileBytes) } } };
      }
      setUploading(true);
      const upload = limits.directUpload ? uploadChatFileDirect : uploadChatFile;
      const uploaded = await upload(file).finally(() => setUploading(false));
      return addKnowledge(assistantId, { fileId: uploaded.id });
    },
    // A lost response may follow a committed add/remove. Refresh rather than
    // uploading again. Reset already open source cards before re-reading them.
    onSettled: async (_data, _error, input) => {
      if ("file" in input) void client.invalidateQueries({ queryKey: demoUsageKeys.all });
      void client.invalidateQueries({ queryKey: fileKeys.all });
      if ("remove" in input) void client.resetQueries({ queryKey: knowledgeKeys.sources(userId, assistantId) });
      // Invalidation alone joins a pending first load with no cached data.
      // Its snapshot may predate this change, so start a fresh read instead.
      const queryKey = knowledgeKeys.list(userId, assistantId);
      await client.cancelQueries({ queryKey });
      await client.invalidateQueries({ queryKey });
    },
  });
  return { ...mutation, uploading };
}
