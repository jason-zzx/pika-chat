"use client";

import { BookOpenIcon, SearchIcon, WrenchIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { usePikaNative } from "@/hooks/use-pika-native";
import {
  extensionErrorSchema, loadSkillCardSchema, mcpCallCardSchema, mcpCallInputSchema,
  readSkillResourceCardSchema, searchMcpToolsCardSchema, type ExtensionPart, type ToolPreview,
} from "@/lib/schemas/extension-tools";

import McpApproval from "./McpApproval";
import ToolCallShell from "./ToolCallShell";
import { outputOf, toolPartFinished, type ToolStatus } from "./tool-part";

const MCP_SETTINGS_HREF = "/settings/extensions?tab=mcp";

const cards = {
  "tool-loadSkill": { icon: BookOpenIcon, label: "loadSkill", schema: loadSkillCardSchema },
  "tool-readSkillResource": { icon: BookOpenIcon, label: "readSkillResource", schema: readSkillResourceCardSchema },
  "tool-searchMcpTools": { icon: SearchIcon, label: "searchMcpTools", schema: searchMcpToolsCardSchema },
  "tool-mcpCall": { icon: WrenchIcon, label: "mcpCall", schema: mcpCallCardSchema },
} as const;

export default function ExtensionToolCall({ part, streaming }: { part: ExtensionPart; streaming: boolean }) {
  const t = useTranslations("Chat.Extension");
  const isNative = usePikaNative() !== null;
  const card = cards[part.type];
  const output = outputOf(part, card.schema);
  const tool = part.type === "tool-mcpCall" ? mcpCallInputSchema.safeParse(part.input).data : undefined;
  const name = tool ? `${tool.serviceName} · ${tool.toolName}`
    : output && "name" in output ? output.name : undefined;
  const error = part.state === "output-error" ? extensionErrorSchema.safeParse(part.errorText).data : undefined;
  const approval = streaming && tool && output?.status === "awaiting-approval" ? output : undefined;
  const progress = approval ? "awaiting-approval" : output?.status === "executing" ? "executing" : "running";
  const state = !toolPartFinished(part) ? (streaming ? progress : "interrupted")
    : output?.status === "not-executed" && "reason" in output ? output.reason : output?.status ?? error ?? "failed";
  const status: ToolStatus = state === "awaiting-approval" ? "waiting" : state === "executing" ? "running"
    : state === "running" || state === "interrupted" ? state
    : state === "success" || state === "rejected" ? "done" : state === "budget" ? "limited" : "failed";
  const call = output && "durationMs" in output ? output : undefined;
  const http = call?.httpStatus;
  const diagnostic = [
    call?.status === "failed" && call.reason && t(call.reason),
    http && `HTTP ${http}`,
    call?.rpcCode !== undefined && `RPC ${call.rpcCode}`,
  ].filter(Boolean).join(" · ");
  const hint = state === "unknown" || (state === "interrupted" && part.type === "tool-mcpCall") ? "verify"
    : http === 401 ? "authentication" : http === 403 ? "permission" : http === 429 ? "rateLimit"
    : http && http >= 500 ? "serverError" : undefined;
  const needsReauthorize = call?.status === "failed" && call.reason === "reauthorize";
  const showNameOnly = Boolean(name) && !call && !(output && "path" in output) && !(output && "count" in output) && !hint;

  return (
    <ToolCallShell
      key={approval?.approvalId}
      initiallyOpen={!!approval}
      icon={card.icon}
      label={`${t(card.label)} · ${t(needsReauthorize ? "authorizationRequired" : state)}`}
      middle={name && <span className="truncate">{name}</span>}
      status={status}
      lazy
    >
      <div className="flex flex-col gap-2 text-xs">
        {showNameOnly && <p className="font-medium text-foreground">{name}</p>}
        {approval && <McpApproval generationId={approval.generationId} approvalId={approval.approvalId} />}
        {output && "path" in output && (
          <p className="font-mono text-foreground">{output.path}</p>
        )}
        {output && "count" in output && <p>{t("matches", { count: output.count })}</p>}
        {call && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {diagnostic && (
              <span className={call.status === "failed" ? "text-destructive" : undefined}>
                {diagnostic}
              </span>
            )}
            <span className="tabular-nums">{t("duration", { ms: call.durationMs })}</span>
          </div>
        )}
        {hint && (
          <p className="rounded-md border border-border bg-muted/40 px-2.5 py-1.5 text-foreground">
            {t(hint)}
          </p>
        )}
        {needsReauthorize && (
          <Link
            href={MCP_SETTINGS_HREF}
            replace={isNative}
            className="w-fit font-medium text-foreground underline underline-offset-2"
          >
            {t("openSettings")}
          </Link>
        )}
        {call?.arguments && <Preview label={t("arguments")} value={call.arguments} />}
        {call?.result && <Preview label={t("result")} value={call.result} />}
        {!hint && !name && !(output && "count" in output) && <p>{t(state)}</p>}
      </div>
    </ToolCallShell>
  );
}

function Preview({ label, value }: { label: string; value: ToolPreview }) {
  const t = useTranslations("Chat.Extension");
  return (
    <div className="flex flex-col gap-1">
      <p className="font-medium">{label}{value.truncated && ` · ${t("truncated")}`}</p>
      <pre className="thin-scrollbar max-h-48 overflow-y-auto rounded-md border border-border bg-muted/60 p-2 font-mono text-xs wrap-anywhere whitespace-pre-wrap text-foreground">
        {value.text}
      </pre>
    </div>
  );
}
