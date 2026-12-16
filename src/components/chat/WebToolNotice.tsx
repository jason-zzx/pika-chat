import type { ToolUIPart } from "ai";
import { useTranslations } from "next-intl";

import { searchProviderLabel } from "@/components/search/provider-meta";
import type { SearchProvider } from "@/lib/schemas/search-provider";

import type { ToolStatus } from "./tool-part";

export default function WebToolNotice({ part, status, attemptedProviders }: {
  part: ToolUIPart;
  status: ToolStatus;
  attemptedProviders?: SearchProvider[];
}) {
  const t = useTranslations("Chat.Tools");
  const tool = part.type === "tool-searchWeb" ? "search" : "fetch";
  if (status === "running") return <p>{t(`${tool}BodyRunning`)}</p>;
  if (status === "interrupted") return <p>{t(`${tool}InterruptedBody`)}</p>;
  if (part.state === "output-error" || part.state === "output-denied") {
    const error = part.state === "output-error" ? part.errorText : t(`${tool}Declined`);
    return <p className="text-destructive" role="alert">{error}</p>;
  }
  if (!attemptedProviders) return <p>{t(`${tool}NoOutput`)}</p>;
  if (status === "limited") return <p>{t("searchLimitReachedBody")}</p>;
  const providers = attemptedProviders.map(searchProviderLabel).join(", ");
  return <p>{providers ? t(`${tool}FailedWithProviders`, { providers }) : t(`${tool}Failed`)}</p>;
}
