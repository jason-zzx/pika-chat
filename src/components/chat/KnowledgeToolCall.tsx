"use client";

import type { ToolUIPart } from "ai";
import { LibraryIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { use, useState } from "react";

import HighlightedText from "@/components/common/HighlightedText";
import KnowledgeOriginal from "@/components/common/KnowledgeOriginal";
import { Button } from "@/components/ui/button";
import { useKnowledgeSources, type KnowledgeHitCall } from "@/hooks/use-knowledge";
import { apiErrorMessage } from "@/lib/api/error-message";
import { knowledgeResultSchema, type KnowledgeLocation } from "@/lib/schemas/knowledge";

import { MessageAvailabilityContext } from "./message-availability";
import ToolCallShell from "./ToolCallShell";
import { outputOf, privateSearchQuery, toolPartFinished, type ToolStatus } from "./tool-part";

export default function KnowledgeToolCall({ parts, streaming, messageId }: {
  parts: ToolUIPart[]; streaming: boolean; messageId: string;
}) {
  const t = useTranslations("Chat.Knowledge");
  const { assistantId, topicId } = use(MessageAvailabilityContext);
  const calls: KnowledgeHitCall[] = [];
  const queries: string[] = [];
  const warnings = new Set<string>();
  let pending: ToolUIPart | undefined;
  let error: ToolStatus | undefined;
  for (const part of parts) {
    const query = privateSearchQuery(part);
    if (query) queries.push(query);
    if (!toolPartFinished(part)) {
      pending = part;
      continue;
    }
    const output = outputOf(part, knowledgeResultSchema);
    if (output?.status === "found") {
      calls.push({ toolCallId: part.toolCallId, anchors: output.anchors });
    } else if (output?.status !== "empty") {
      warnings.add(t(output?.status ?? (part.state === "output-denied" ? "denied" : "failed")));
      if (error !== "failed") error = output?.status === "budget" ? "limited" : "failed";
    }
  }
  if (pending && !streaming) warnings.add(t("interrupted"));
  const status: ToolStatus = pending && streaming ? "running" : error ?? (pending ? "interrupted" : "done");
  const runningLabel = status === "running"
    ? t(pending?.type === "tool-readKnowledge" ? "reading" : "searching") : undefined;
  const details = [...warnings];
  if (calls.length) {
    const anchors = calls.flatMap((call) => call.anchors);
    details.unshift(t("found", {
      documents: new Set(anchors.map((a) => a.documentId)).size,
      matches: new Set(anchors.map((a) => `${a.documentId}:${a.start}:${a.length}`)).size,
    }));
  } else if (status === "done") {
    details.push(t("empty"));
  }
  const summary = details.join(" · ");
  return (
    <ToolCallShell
      icon={LibraryIcon}
      status={status}
      label={runningLabel ?? t(calls.length ? "read" : "title")}
      middle={
        <>
          {summary && <span className="wrap-anywhere">{summary}</span>}{" "}
          {queries.length ? (
            <span className="wrap-anywhere whitespace-pre-wrap">{queries.join(" · ")}</span>
          ) : null}
        </>
      }
      lazy
    >
      {calls.length && assistantId && topicId ? (
        <Sources assistantId={assistantId} topicId={topicId} messageId={messageId} calls={calls} runningLabel={runningLabel} />
      ) : runningLabel ?? summary}
    </ToolCallShell>
  );
}

function Sources({ assistantId, topicId, messageId, calls, runningLabel }: {
  assistantId: string; topicId: string; messageId: string; calls: KnowledgeHitCall[]; runningLabel?: string;
}) {
  const t = useTranslations("Chat.Knowledge");
  const tErrors = useTranslations("Errors");
  // The shell auto-opens while running. Only a manually expanded result
  // should stay subscribed as more calls start and finish in the group.
  const [openedWhileRunning] = useState(runningLabel !== undefined);
  const [revealed, setRevealed] = useState(false);
  const waiting = openedWhileRunning && runningLabel;
  const query = useKnowledgeSources(assistantId, topicId, messageId, waiting ? [] : calls);
  if (waiting) return waiting;
  if (query.isError) {
    return (
      <div role="alert">
        {apiErrorMessage(query.error, tErrors, "actions.loadKnowledge")}
        <Button type="button" variant="ghost" onClick={() => void query.refetch()}>{t("retry")}</Button>
      </div>
    );
  }
  // Only keep the layout of a list shown during this opening. Document removal
  // resets the query's fetch counts, so isFetchedAfterMount can't track this.
  const refreshing = query.fetchStatus !== "idle";
  if (!query.data || (!revealed && refreshing)) {
    return <span role="status" className="step-loading motion-safe:sr-only">{t("loading")}</span>;
  }
  if (!revealed) setRevealed(true);
  function locationLabel(location: KnowledgeLocation) {
    if ("page" in location) return t("page", { number: location.page });
    if ("slide" in location) return t("slide", { number: location.slide });
    if ("sheet" in location) return t("sheet", { name: location.sheet });
    return t("heading", { name: location.heading });
  }
  return (
    <div className="relative">
      {refreshing && <span role="status" className="absolute">{t("loading")}</span>}
      <ul
        inert={refreshing}
        className="thin-scrollbar max-h-[50dvh] divide-y overflow-y-auto overscroll-contain wrap-anywhere [&[inert]]:invisible"
      >
        {query.data.map(({ key, sources }) => {
          const source = sources[0];
          if (!source) return <li key={key}>{t("unavailable")}</li>;
          const labels = new Set(sources.flatMap((s) => s.locations.map(locationLabel)));
          const matches = sources.map(({ offset, length }) => ({ start: offset, end: offset + length }));
          return (
            <li key={key} className="space-y-1 py-2">
              <p className="font-medium">{[source.filename, ...labels].join(" · ")}</p>
              <p className="text-xs">{t(source.coverage)}</p>
              <p className="whitespace-pre-wrap">
                {source.clippedBefore ? "…" : null}
                <HighlightedText text={source.text} matches={matches} className="bg-primary/15 text-inherit" />
                {source.clippedAfter ? "…" : null}
              </p>
              <KnowledgeOriginal assistantId={assistantId} documentId={source.documentId} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
