"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { apiErrorCode, apiErrorMessage } from "@/lib/api/error-message";
import { decideMcpApproval, getMcpApproval } from "@/lib/api/generation";
import type { McpApprovalDecision } from "@/lib/schemas/generation";

type Detail =
  | { state: "loadingArguments" | "submitting" | "decisionSent" }
  | { state: "failed"; error: unknown }
  | { state: "ready"; text: string };

/** Full arguments live only in this expanded, approval-keyed card. Don't put
 * them in the chat store, query cache or a mutation's variables. */
export default function McpApproval({ generationId, approvalId }: { generationId: string; approvalId: string }) {
  const t = useTranslations("Chat.Extension");
  const tErrors = useTranslations("Errors");
  const [detail, setDetail] = useState<Detail>({ state: "loadingArguments" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void getMcpApproval(generationId, approvalId, controller.signal).then((response) => {
      if (!controller.signal.aborted) setDetail({ state: "ready", text: JSON.stringify(response.arguments, null, 2) });
    }).catch((error: unknown) => {
      if (!controller.signal.aborted) setDetail({ state: "failed", error });
    });
    return () => controller.abort();
  }, [generationId, approvalId, attempt]);

  async function decide(decision: McpApprovalDecision) {
    setDetail({ state: "submitting" });
    try {
      await decideMcpApproval(generationId, approvalId, decision);
      setDetail({ state: "decisionSent" });
    } catch (error) {
      // A lost response might have committed. Read again, never replay a POST.
      setDetail({ state: "failed", error });
    }
  }

  function retry() {
    setDetail({ state: "loadingArguments" });
    setAttempt((value) => value + 1);
  }
  const approve = () => decide("approve");
  const reject = () => decide("reject");

  if (detail.state === "failed") return (
    <div role="alert" className="flex flex-col items-start gap-2">
      <p>{apiErrorMessage(detail.error, tErrors, "mcp.approvalFailed")}</p>
      {apiErrorCode(detail.error) !== "NOT_FOUND" && (
        <Button type="button" size="sm" variant="outline" onClick={retry}>{t("retryApproval")}</Button>
      )}
    </div>
  );
  if (detail.state !== "ready") return <p role="status">{t(detail.state)}</p>;
  return (
    <>
      <p>{t("approvalHint")}</p>
      <pre aria-label={t("approvalArguments")} className="thin-scrollbar max-h-64 overflow-y-auto rounded-md border border-border bg-muted/60 p-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap text-foreground">
        {detail.text}
      </pre>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={approve}>{t("approve")}</Button>
        <Button type="button" size="sm" variant="outline" onClick={reject}>{t("reject")}</Button>
      </div>
    </>
  );
}
