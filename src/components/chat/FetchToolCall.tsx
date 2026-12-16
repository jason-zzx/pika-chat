"use client";

import type { ToolUIPart } from "ai";
import { BookOpenIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { z } from "zod";

import { searchProviderLabel } from "@/components/search/provider-meta";
import { fetchPageToolOutputSchema } from "@/lib/schemas/search-provider";

import ExternalLinkDialog from "./ExternalLinkDialog";
import ToolCallShell from "./ToolCallShell";
import WebToolNotice from "./WebToolNotice";
import { hostnameOf, outputOf, toolStatus } from "./tool-part";

/** A `tool-fetchPage` part as it arrives from useChat / persisted history. */
export type FetchPageToolPart = ToolUIPart;

/** The expanded body shows a preview only — never the full page text. */
const PREVIEW_LENGTH = 500;

const partialInputSchema = z.object({ url: z.string().optional() });

type FetchToolCallProps = {
  part: FetchPageToolPart;
  /** A persisted incomplete call is interrupted unless the message is live. */
  streaming?: boolean;
};

export default function FetchToolCall({
  part,
  streaming = false,
}: FetchToolCallProps) {
  const t = useTranslations("Chat.Tools");
  const [linkDialogOpen, setLinkDialogOpen] = useState(false);
  const output = outputOf(part, fetchPageToolOutputSchema);
  const status = toolStatus(part, streaming, output);
  const hasPage = output !== undefined && "content" in output;
  const pageUrl = hasPage ? output.url : partialInputSchema.safeParse(part.input).data?.url;
  const labels = {
    running: "fetchRunning",
    interrupted: "fetchInterrupted",
    failed: "fetchFailedTitle",
    limited: "searchLimitReached",
    done: hasPage && output.truncated ? "fetchPartial" : "fetchDone",
  } as const;

  return (
    <ToolCallShell
      icon={BookOpenIcon}
      status={status}
      label={t(labels[status])}
      overlayLabel={t("fetchToggle")}
      middle={pageUrl && (
        <span className="flex min-w-0 max-w-max grow basis-36 items-baseline gap-2">
          <button
            type="button"
            className="pointer-events-auto truncate rounded-sm text-left underline decoration-muted-foreground/35 underline-offset-2 hover:text-foreground hover:decoration-current focus-visible:ring-3 focus-visible:ring-ring/50"
            onClick={() => setLinkDialogOpen(true)}
          >
            {(hasPage && output.title) || hostnameOf(pageUrl)}
          </button>
          {hasPage && (
            <span className="shrink-0 rounded-md bg-muted px-1.5 text-sm md:text-xs">
              {searchProviderLabel(output.provider)}
            </span>
          )}
          <ExternalLinkDialog url={pageUrl} open={linkDialogOpen} onOpenChange={setLinkDialogOpen} />
        </span>
      )}
    >
      {hasPage ? (
        <div className="flex flex-col gap-2">
          {status === "failed" ? (
            <p>{t("fetchNoText")}</p>
          ) : (
            <p className="whitespace-pre-wrap">
              {output.content.slice(0, PREVIEW_LENGTH)}{output.content.length > PREVIEW_LENGTH && "…"}
            </p>
          )}
          {output.truncated && <p className="text-xs">{t("fetchTruncated")}</p>}
        </div>
      ) : (
        <WebToolNotice part={part} status={status} attemptedProviders={output?.attemptedProviders} />
      )}
    </ToolCallShell>
  );
}
