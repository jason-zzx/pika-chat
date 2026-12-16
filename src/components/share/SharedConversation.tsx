"use client";

import { useFormatter, useTranslations } from "next-intl";

import MessageItem from "@/components/chat/MessageItem";
import { DEFAULT_CHAT_SIZE } from "@/lib/chat-size";
import type { ChatUIMessage } from "@/lib/schemas/chat";

type SharedConversationProps = {
  title: string;
  assistantName: string;
  assistantIcon: string;
  sharedAt: Date;
  variant?: "page" | "card";
  messages: ChatUIMessage[];
};

/** Read-only transcript used by the public share page and the HTML export:
 * only `message` and the assistant identity reach `MessageItem`, so every
 * interactive affordance stays off. */
export default function SharedConversation({
  title,
  assistantName,
  assistantIcon,
  sharedAt,
  variant = "page",
  messages,
}: SharedConversationProps) {
  const t = useTranslations("Chat.Share");
  const format = useFormatter();
  return (
    <div
      data-chat-size={DEFAULT_CHAT_SIZE}
      className="mx-auto flex w-full max-w-[52.5rem] flex-col gap-6 px-4 py-6"
    >
      <header className="flex flex-col gap-1 border-b border-border pb-4">
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">
          {assistantIcon} {assistantName}
          {variant === "card"
            ? null
            : ` · ${t("sharedOn", {
                date: format.dateTime(sharedAt, { dateStyle: "medium" }),
              })}`}
        </p>
      </header>
      <div className="flex flex-col gap-5 md:gap-4">
        {messages.map((message) => (
          <MessageItem
            key={message.id}
            message={message}
            assistantName={assistantName}
            assistantIcon={assistantIcon}
            hideActions
          />
        ))}
      </div>
      {variant === "card" ? (
        <footer className="border-t border-border pt-3 text-center text-xs text-muted-foreground">
          {t("cardFooter")}
        </footer>
      ) : null}
    </div>
  );
}
