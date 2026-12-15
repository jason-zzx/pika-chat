"use client";

import type { ToolUIPart } from "ai";
import { useTranslations } from "next-intl";
import { use } from "react";

import MemorySourceLink from "@/components/common/MemorySourceLink";
import { Button } from "@/components/ui/button";
import { useMemoryActivity, useMemoryMutation } from "@/hooks/use-memories";
import { apiErrorMessage } from "@/lib/api/error-message";
import { memoryResultSchema, type MemoryResult } from "@/lib/schemas/memory";

import { MessageAvailabilityContext } from "./message-availability";
import ToolCallShell from "./ToolCallShell";
import { outputOf, privateSearchQuery, type ToolStatus } from "./tool-part";

type Activity = Extract<MemoryResult, { status: "found" | "changed" }>;

export default function MemoryToolCall({ part, streaming, messageId }: {
  part: ToolUIPart; streaming: boolean; messageId: string;
}) {
  const t = useTranslations("Chat.Memory");
  const { assistantId, topicId } = use(MessageAvailabilityContext);
  const query = privateSearchQuery(part);
  const output = outputOf(part, memoryResultSchema);
  const activity = output?.status === "found" || output?.status === "changed" ? output : null;
  const incomplete = part.state === "input-streaming" || part.state === "input-available";
  const status: ToolStatus = incomplete ? (streaming ? "running" : "interrupted")
    : activity || output?.status === "empty" ? "done" : output?.status === "budget" ? "limited" : "failed";
  const changeLabel = part.type === "tool-learnMemory" && output?.status === "changed"
    ? t(output.action === "add" ? "learned" : "revised") : t("changed");
  const labels = {
    running: t(part.type === "tool-searchHistory" ? "searching" : part.type === "tool-readHistory" ? "reading" : "changing"),
    interrupted: t("interrupted"),
    failed: t(output?.status ?? "failed"),
    limited: t("budget"),
    // A persisted change might already have been undone or superseded.
    done: output?.status === "changed" ? changeLabel
      : t(output?.status === "empty" ? "empty" : part.type === "tool-readHistory" ? "read" : "found"),
  };
  return (
    <ToolCallShell
      status={status}
      labels={labels}
      headerMode="button"
      middle={query && <span className="wrap-anywhere whitespace-pre-wrap text-muted-foreground">{query}</span>}
      initiallyOpen={streaming && part.type === "tool-changeMemory"}
      lazy
    >
      {activity && assistantId && topicId ? (
        <ActivityDetails assistantId={assistantId} topicId={topicId} messageId={messageId} output={activity} />
      ) : labels[status]}
    </ToolCallShell>
  );
}

function ActivityDetails({ assistantId, topicId, messageId, output }: {
  assistantId: string; topicId: string; messageId: string; output: Activity;
}) {
  const t = useTranslations("Chat.Memory");
  const tErrors = useTranslations("Errors");
  const activity = useMemoryActivity(assistantId, topicId, messageId);
  const undo = useMemoryMutation(assistantId);
  if (activity.isError) {
    return (
      <div role="alert">
        {apiErrorMessage(activity.error, tErrors, "actions.loadMemories")}
        <Button type="button" variant="ghost" onClick={() => void activity.refetch()}>{t("retry")}</Button>
      </div>
    );
  }
  // A paused or pending refetch can still hold an obsolete Undo in cache.
  if (!activity.data || (output.status === "changed" && activity.fetchStatus !== "idle")) {
    return <span role="status">{t("loading")}</span>;
  }
  if (output.status === "found") {
    const { sources } = activity.data;
    return output.messageIds.map((id) => {
      const source = sources.find((row) => row.messageId === id);
      return source ? (
        <MemorySourceLink
          key={id}
          assistantId={assistantId}
          source={source}
          verify={async () => {
            const fresh = await activity.refetch();
            return fresh.isSuccess && fresh.data.sources.some((row) => row.messageId === id);
          }}
        />
      ) : <p key={id}>{t("unavailable")}</p>;
    });
  }
  const change = activity.data.changes.find((row) => row.id === output.changeId);
  return (
    <div className="flex flex-col items-start gap-2">
      {change?.status === "applied" ? (
        <>
          <p className="break-words">{t(change.action === "delete" ? "deleted" : change.action)}</p>
          {change.content ? <p className="max-w-full break-words">{change.content}</p> : null}
          <Button type="button" variant="outline" disabled={undo.isPending}
            onClick={() => undo.mutate({ changeId: change.id })}>
            {t("undo")}
          </Button>
        </>
      ) : <p role="status">{t(change?.status ?? "expired")}</p>}
      {undo.isError ? <p role="alert">{apiErrorMessage(undo.error, tErrors, "actions.changeMemory")}</p> : null}
    </div>
  );
}
