"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { PlainLinksContext } from "@/components/chat/Markdown";
import { useStableCallback } from "@/hooks/use-stable-callback";
import type { ChatUIMessage } from "@/lib/schemas/chat";

import { serializeExportHtml } from "./export-html";
import ExportStage from "./ExportStage";
import SharedConversation from "./SharedConversation";

export type HtmlExportJob = {
  title: string;
  assistantName: string;
  assistantIcon: string;
  messages: ChatUIMessage[];
};

/** Renders the transcript on the invisible export stage inside the app's
 * providers so the live components (Shiki, KaTeX, Mermaid) produce the
 * markup, then serializes it. */
export default function HtmlExportHost({
  job,
  onHtml,
  onError,
}: {
  job: HtmlExportJob;
  onHtml: (html: string) => void;
  onError: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useStableCallback(onHtml);
  const failed = useStableCallback(onError);
  useEffect(() => {
    const container = ref.current;
    if (!container) {
      return;
    }
    let cancelled = false;
    void serializeExportHtml(container, job.title).then(
      (html) => {
        if (!cancelled) {
          done(html);
        }
      },
      () => {
        if (!cancelled) {
          failed();
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [job, done, failed]);
  return createPortal(
    <ExportStage>
      <div ref={ref} className="w-[960px]">
        <PlainLinksContext.Provider value>
          <SharedConversation {...job} sharedAt={new Date()} />
        </PlainLinksContext.Provider>
      </div>
    </ExportStage>,
    document.body,
  );
}
