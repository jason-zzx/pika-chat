"use client";

import type { ToolUIPart } from "ai";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { z } from "zod";

import { searchProviderLabel } from "@/components/search/provider-meta";
import {
  fetchPageToolOutputSchema,
  type FetchPageToolOutput,
} from "@/lib/schemas/search-provider";

import ExternalLinkDialog from "./ExternalLinkDialog";
import ToolCallShell from "./ToolCallShell";
import {
  hostnameOf,
  outputOf,
  toolErrorText,
  toolStatus,
  type ToolStatus,
} from "./tool-part";

/** A `tool-fetchPage` part as it arrives from useChat / persisted history. */
export type FetchPageToolPart = ToolUIPart;

/** The expanded body shows a preview only — never the full page text. */
const PREVIEW_LENGTH = 500;

const partialInputSchema = z.object({ url: z.string().optional() });

function urlOf(input: unknown): string | undefined {
  const parsed = partialInputSchema.safeParse(input);
  return parsed.success ? parsed.data.url : undefined;
}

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
  const page = output && "content" in output ? output : undefined;
  const pageUrl = page?.url ?? urlOf(part.input);

  return (
    <ToolCallShell
      status={status}
      labels={{
        running: t("fetchRunning"),
        interrupted: t("fetchInterrupted"),
        failed: t("fetchFailedTitle"),
        limited: t("searchLimitReached"),
        done: page?.truncated ? t("fetchPartial") : t("fetchDone"),
      }}
      headerMode="overlay"
      toggleAriaLabel={t("fetchToggle")}
      middle={
        <>
          {pageUrl ? (
            <button
              type="button"
              className="pointer-events-auto min-w-0 flex-1 truncate rounded-md text-left text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
              onClick={() => setLinkDialogOpen(true)}
            >
              {page?.title || hostnameOf(pageUrl)}
            </button>
          ) : (
            <span className="flex-1" />
          )}
          {page ? (
            <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 text-sm font-medium text-foreground md:text-xs">
              {searchProviderLabel(page.provider)}
            </span>
          ) : null}
        </>
      }
      footer={
        pageUrl ? (
          <ExternalLinkDialog
            url={pageUrl}
            open={linkDialogOpen}
            onOpenChange={setLinkDialogOpen}
          />
        ) : null
      }
    >
      <FetchToolBody
        status={status}
        output={output}
        errorText={toolErrorText(part, t("fetchDeclined"))}
      />
    </ToolCallShell>
  );
}

function FetchToolBody({
  status,
  output,
  errorText,
}: {
  status: ToolStatus;
  output: FetchPageToolOutput | undefined;
  errorText: string | undefined;
}) {
  const t = useTranslations("Chat.Tools");
  if (status === "running") {
    return <p className="text-muted-foreground">{t("fetchBodyRunning")}</p>;
  }
  if (status === "interrupted") {
    return (
      <p className="text-muted-foreground">{t("fetchInterruptedBody")}</p>
    );
  }
  if (errorText !== undefined) {
    return (
      <p className="text-destructive" role="alert">
        {errorText}
      </p>
    );
  }
  if (output === undefined) {
    return <p className="text-muted-foreground">{t("fetchNoOutput")}</p>;
  }
  if ("error" in output) {
    if (status === "limited") {
      return (
        <p className="text-muted-foreground">{t("searchLimitReachedBody")}</p>
      );
    }
    const attempted = output.attemptedProviders
      .map((provider) => searchProviderLabel(provider))
      .join(", ");
    return (
      <p className="text-muted-foreground">
        {attempted.length > 0
          ? t("fetchFailedWithProviders", { providers: attempted })
          : t("fetchFailed")}
      </p>
    );
  }
  const preview =
    output.content.length > PREVIEW_LENGTH
      ? `${output.content.slice(0, PREVIEW_LENGTH)}…`
      : output.content;
  return (
    <div className="flex flex-col gap-2">
      {status === "failed" ? (
        <p className="text-muted-foreground">{t("fetchNoText")}</p>
      ) : (
        <p className="whitespace-pre-wrap break-words leading-relaxed text-muted-foreground md:leading-5">
          {preview}
        </p>
      )}
      {output.truncated ? (
        <p className="text-sm text-muted-foreground md:text-xs">{t("fetchTruncated")}</p>
      ) : null}
    </div>
  );
}
