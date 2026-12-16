"use client";

import type { ToolUIPart } from "ai";
import { SearchIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";
import { z } from "zod";

import { searchProviderLabel } from "@/components/search/provider-meta";
import {
  searchWebToolOutputSchema,
  type SearchProvider,
  type SearchWebResult,
} from "@/lib/schemas/search-provider";
import { displayTimeZone } from "@/lib/time-zone";

import ExternalLinkDialog from "./ExternalLinkDialog";
import ToolCallShell from "./ToolCallShell";
import WebToolNotice from "./WebToolNotice";
import { hostnameOf, outputOf, toolStatus } from "./tool-part";

/** A `tool-searchWeb` part as it arrives from useChat / persisted history. */
export type SearchWebToolPart = ToolUIPart;

const partialInputSchema = z.object({ query: z.string().optional() });

/**
 * Short display date for a provider-reported publishedDate. Date-only
 * strings parse as local calendar days; unparseable values hide.
 */
function formatPublishedDate(
  raw: string | undefined,
  format: ReturnType<typeof useFormatter>,
): string | undefined {
  if (!raw) {
    return undefined;
  }
  // A datetime string without an offset parses in the local zone, so a
  // date-only value ("2025-02-09") stays the same calendar day everywhere.
  const date = new Date(raw.length === 10 ? `${raw}T00:00:00` : raw);
  if (Number.isNaN(date.getTime())) {
    return undefined;
  }
  return format.dateTime(date, {
    year: "numeric",
    month: "short",
    day: "numeric",
    // Browser-local zone (same contract as MessageTimestamp).
    timeZone: displayTimeZone(),
  });
}

type SearchToolCallProps = {
  part: SearchWebToolPart;
  /** A persisted incomplete call is interrupted unless the message is live. */
  streaming?: boolean;
};

export default function SearchToolCall({
  part,
  streaming = false,
}: SearchToolCallProps) {
  const t = useTranslations("Chat.Tools");
  const query = partialInputSchema.safeParse(part.input).data?.query;
  const output = outputOf(part, searchWebToolOutputSchema);
  const status = toolStatus(part, streaming, output);
  const succeeded = output !== undefined && "results" in output;
  const labels = {
    running: "searchRunning",
    interrupted: "searchInterrupted",
    failed: "searchFailedTitle",
    limited: "searchLimitReached",
    done: succeeded && output.results.length === 0 ? "searchEmpty" : "searchDone",
  } as const;

  return (
    <ToolCallShell
      icon={SearchIcon}
      status={status}
      label={t(labels[status])}
      middle={query && <span className="min-w-0 flex-1 truncate">{query}</span>}
    >
      {succeeded ? (
        <SearchResults provider={output.provider} results={output.results} />
      ) : (
        <WebToolNotice part={part} status={status} attemptedProviders={output?.attemptedProviders} />
      )}
    </ToolCallShell>
  );
}

function SearchResults({ provider, results }: { provider: SearchProvider; results: SearchWebResult[] }) {
  const t = useTranslations("Chat.Tools");
  const format = useFormatter();
  const [dialogUrl, setDialogUrl] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-2 text-xs">
        {t("searchVia")}
        <span className="rounded-md bg-muted px-1.5 py-0.5 font-medium">
          {searchProviderLabel(provider)}
        </span>
      </p>
      {results.length === 0 ? (
        <p>{t("searchNoResults")}</p>
      ) : (
        <ul className="flex flex-col">
          {results.map((result) => {
            const host = hostnameOf(result.url);
            const published = formatPublishedDate(result.publishedDate, format);
            return (
              <li key={result.url}>
                <a
                  href={result.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 rounded-md px-1 py-1.5 hover:bg-accent/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:py-1"
                  onClick={(event) => {
                    event.preventDefault();
                    setDialogUrl(result.url);
                    setDialogOpen(true);
                  }}
                >
                  <span
                    aria-hidden="true"
                    className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-muted px-1 text-xs font-medium tabular-nums"
                  >
                    {result.num ?? (host || result.title).charAt(0).toUpperCase()}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{result.title}</span>
                    <span className="block truncate text-xs">
                      {host}
                      {published ? ` · ${published}` : ""}
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
      <ExternalLinkDialog
        url={dialogUrl}
        open={dialogOpen}
        onOpenChange={setDialogOpen}
      />
    </div>
  );
}
