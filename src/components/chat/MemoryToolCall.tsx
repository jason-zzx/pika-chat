"use client";

import type { ToolUIPart } from "ai";
import { BookmarkIcon, HistoryIcon } from "lucide-react";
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
  const proactive = part.type === "tool-learnMemory";
  const changeLabels = {
    add: proactive ? "learned" : "add",
    update: proactive ? "revised" : "update",
    delete: "changed",
  } as const;
  const labels = {
    running: part.type === "tool-searchHistory" ? "searching" : part.type === "tool-readHistory" ? "reading" : "changing",
    interrupted: "interrupted",
    failed: output?.status ?? "failed",
    limited: "budget",
    done: output?.status === "changed" ? changeLabels[output.action]
      : output?.status === "empty" ? "empty" : part.type === "tool-readHistory" ? "read" : "found",
  } as const;
  const label = t(labels[status]);
  return (
    <ToolCallShell
      icon={part.type === "tool-searchHistory" || part.type === "tool-readHistory" ? HistoryIcon : BookmarkIcon}
      status={status}
      label={label}
      middle={query && <span className="wrap-anywhere whitespace-pre-wrap">{query}</span>}
      initiallyOpen={streaming && part.type === "tool-changeMemory"}
      lazy
    >
      {activity && assistantId && topicId ? (
        <ActivityDetails
          assistantId={assistantId} topicId={topicId} messageId={messageId} toolCallId={part.toolCallId} output={activity}
        />
      ) : label}
    </ToolCallShell>
  );
}

function ActivityDetails({ assistantId, topicId, messageId, toolCallId, output }: {
  assistantId: string; topicId: string; messageId: string; toolCallId: string; output: Activity;
}) {
  const t = useTranslations("Chat.Memory");
  const tErrors = useTranslations("Errors");
  const activity = useMemoryActivity(assistantId, topicId, messageId, toolCallId);
  const undo = useMemoryMutation(assistantId);
  const change = output.status === "changed" ? activity.data?.changes.find((row) => row.id === output.changeId) : null;
  if (activity.isError && change?.status !== "undone") {
    return (
      <div role="alert">
        {apiErrorMessage(activity.error, tErrors, "actions.loadMemories")}
        <Button type="button" variant="ghost" onClick={() => void activity.refetch()}>{t("retry")}</Button>
      </div>
    );
  }
  // Verify each opening without collapsing existing details on background refresh.
  if (!activity.data || !activity.isFetchedAfterMount) {
    return <span role="status" className="step-loading motion-safe:sr-only">{t("loading")}</span>;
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
  const status = change?.status ?? "expired";
  return (
    <div className="flex flex-col items-start gap-2">
      {status === "applied" || status === "expired" ? (
        <>
          {status === "applied" && output.action === "delete" && <p>{t("deleted")}</p>}
          {change?.content && <p>{change.content}</p>}
          <Button
            type="button"
            variant="outline"
            className={status === "expired" ? "text-xs font-normal disabled:opacity-100" : undefined}
            disabled={status === "expired" || undo.isPending || activity.fetchStatus !== "idle"}
            onClick={() => undo.mutate({ changeId: output.changeId })}
          >
            {t(status === "applied" ? "undo" : "expired")}
          </Button>
        </>
      ) : <p role="status">{t(status)}</p>}
      {undo.isError ? <p role="alert">{apiErrorMessage(undo.error, tErrors, "actions.changeMemory")}</p> : null}
    </div>
  );
}
