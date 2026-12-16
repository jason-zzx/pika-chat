"use client";

import { ExternalLinkIcon } from "lucide-react";
import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button";
import { SharedTooltip } from "@/components/ui/tooltip";
import { knowledgeFileUrl } from "@/lib/api/knowledge";
import { cn } from "@/lib/utils";

const TARGET = "_blank";
const REL = "noreferrer noopener";

/** Never retain a file URL or signed redirect: this route checks the exact
 * library entry again, even if a different device has since removed it. */
export default function KnowledgeOriginal({ assistantId, documentId, iconOnly }: {
  assistantId: string; documentId: string; iconOnly?: boolean;
}) {
  const t = useTranslations("Chat.Knowledge");
  const label = t("open");
  const link = (
    <a href={knowledgeFileUrl(assistantId, documentId)} target={TARGET} rel={REL}
      aria-label={iconOnly ? label : undefined}
      className={iconOnly
        ? cn(buttonVariants({ variant: "ghost", size: "icon" }), "size-11 md:size-8")
        : "inline-flex min-h-10 items-center gap-1 underline decoration-muted-foreground/40 underline-offset-4 hover:decoration-current md:min-h-8"}>
      {iconOnly ? null : label}
      <ExternalLinkIcon aria-hidden="true" className={iconOnly ? "size-4" : "size-3.5"} />
    </a>
  );
  return iconOnly ? <SharedTooltip payload={label} render={link} /> : link;
}
