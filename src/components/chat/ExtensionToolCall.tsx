"use client";

import { BookOpenIcon, SearchIcon, WrenchIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  extensionErrorSchema, loadSkillCardSchema, mcpCallCardSchema, mcpCallInputSchema,
  readSkillResourceCardSchema, searchMcpToolsCardSchema, type ExtensionPart, type ToolPreview,
} from "@/lib/schemas/extension-tools";

import ToolCallShell from "./ToolCallShell";
import { outputOf, toolPartFinished, type ToolStatus } from "./tool-part";

const cards = {
  "tool-loadSkill": { icon: BookOpenIcon, label: "loadSkill", schema: loadSkillCardSchema },
  "tool-readSkillResource": { icon: BookOpenIcon, label: "readSkillResource", schema: readSkillResourceCardSchema },
  "tool-searchMcpTools": { icon: SearchIcon, label: "searchMcpTools", schema: searchMcpToolsCardSchema },
  "tool-mcpCall": { icon: WrenchIcon, label: "mcpCall", schema: mcpCallCardSchema },
} as const;

export default function ExtensionToolCall({ part, streaming }: { part: ExtensionPart; streaming: boolean }) {
  const t = useTranslations("Chat.Extension");
  const card = cards[part.type];
  const output = outputOf(part, card.schema);
  const tool = part.type === "tool-mcpCall" ? mcpCallInputSchema.safeParse(part.input).data : undefined;
  const name = tool ? `${tool.serviceName} · ${tool.toolName}`
    : output && "name" in output ? output.name : undefined;
  const error = part.state === "output-error" ? extensionErrorSchema.safeParse(part.errorText).data : undefined;
  const state = !toolPartFinished(part) ? (streaming ? "running" : "interrupted") : output?.status ?? error ?? "failed";
  const status: ToolStatus = state === "running" || state === "interrupted" ? state
    : state === "success" ? "done" : state === "budget" ? "limited" : "failed";
  return (
    <ToolCallShell
      icon={card.icon}
      label={`${t(card.label)} · ${t(state)}`}
      middle={name && <span className="truncate">{name}</span>}
      status={status}
      lazy
    >
      {name && <p>{name}</p>}
      {output && "path" in output && <p>{output.path}</p>}
      {output && "count" in output && <p>{t("matches", { count: output.count })}</p>}
      {output && "durationMs" in output && <>
        <p>{t("duration", { ms: output.durationMs })}</p>
        {output.arguments && <Preview label={t("arguments")} value={output.arguments} />}
        {output.result && <Preview label={t("result")} value={output.result} />}
      </>}
      {state === "unknown" || (state === "interrupted" && part.type === "tool-mcpCall")
        ? <p>{t("verify")}</p> : !name && !(output && "count" in output) && <p>{t(state)}</p>}
    </ToolCallShell>
  );
}

function Preview({ label, value }: { label: string; value: ToolPreview }) {
  const t = useTranslations("Chat.Extension");
  return (
    <div className="mt-2">
      <p>{label}{value.truncated && ` · ${t("truncated")}`}</p>
      <pre className="mt-1 rounded-md bg-muted p-2 text-xs wrap-anywhere whitespace-pre-wrap text-foreground">{value.text}</pre>
    </div>
  );
}
