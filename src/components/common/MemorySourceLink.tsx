"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState } from "react";

import { useAppNavigation } from "@/components/providers/NavigationProvider";
import { assistantTopicHref } from "@/lib/assistant-path";
import type { MemorySource } from "@/lib/schemas/memory";
import { displayTimeZone } from "@/lib/time-zone";

/** A group alone isn't a durable reference: a different version may have
 * become selected while this popover was open. Revalidate before navigating. */
export default function MemorySourceLink({
  assistantId, source, verify, onNavigate,
}: {
  assistantId: string;
  source: MemorySource;
  verify: () => Promise<boolean>;
  onNavigate?: () => void;
}) {
  const t = useTranslations("Chat.Memory");
  const format = useFormatter();
  const nav = useAppNavigation();
  const [status, setStatus] = useState<"idle" | "checking" | "unavailable">("idle");
  async function navigate(button: HTMLButtonElement) {
    setStatus("checking");
    const valid = await verify();
    setStatus(valid ? "idle" : "unavailable");
    // Cancelling a refetch on close can resolve it with the previous successful snapshot.
    if (!valid || !button.isConnected || button.closest("[inert]")) return;
    const { topicId, groupId, messageId } = source;
    const params = new URLSearchParams({ m: groupId, v: messageId });
    onNavigate?.();
    nav.openTopic(assistantId, topicId, `${assistantTopicHref(assistantId, topicId)}?${params}`);
  }
  if (status === "unavailable") return <span role="status">{t("unavailable")}</span>;
  return (
    <button
      type="button"
      className="w-full py-1 text-left text-sm break-words text-muted-foreground underline underline-offset-2 hover:text-foreground disabled:opacity-50"
      disabled={status === "checking"}
      onClick={(event) => void navigate(event.currentTarget)}
    >
      {t("source", {
        title: source.title,
        role: t(source.role),
        date: format.dateTime(source.createdAt, { dateStyle: "medium", timeStyle: "short", timeZone: displayTimeZone() }),
      })}
    </button>
  );
}
