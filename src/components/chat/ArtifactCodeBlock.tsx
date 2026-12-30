"use client";

import { PlayIcon, SaveIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useContext } from "react";
import {
  CodeBlock,
  CodeBlockCopyButton,
  CodeBlockDownloadButton,
  StreamdownContext,
  type CustomRendererProps,
} from "streamdown";

import { previewKind } from "@/lib/artifact-preview";

import { ArtifactPreviewContext } from "./artifact-preview-context";
import { UNCLOSED_FENCE } from "./remark-unclosed-fence";
import { SkillDraftContext } from "./skill-draft-context";

// The label is drawn by CSS: quotes find their place by counting the
// characters of a message's text nodes (quote-range.ts).
const ACTION =
  "flex items-center gap-1 p-1 text-xs text-muted-foreground transition-colors after:content-[attr(aria-label)] hover:text-foreground";

/** Streamdown's code block with a Preview button for finished HTML and SVG, and
 * a Save button for a finished skill. A custom renderer replaces the built-in
 * block, so its controls are rebuilt here. */
export default function ArtifactCodeBlock({
  code,
  language,
  meta,
}: CustomRendererProps) {
  const t = useTranslations("Chat.ArtifactPreview");
  const tSkills = useTranslations("Settings.Skills");
  const openPreview = useContext(ArtifactPreviewContext);
  const openSkillDraft = useContext(SkillDraftContext);
  const { controls } = useContext(StreamdownContext);
  const finished = !meta?.endsWith(UNCLOSED_FENCE);
  const kind = finished ? previewKind(language, code) : null;
  const isSkill = language.toLowerCase() === "skill";
  const shownLanguage = isSkill ? "markdown" : language;

  return (
    <CodeBlock code={code} language={shownLanguage}>
      {controls === false ? null : (
        <>
          {openPreview && kind ? (
            <button
              type="button"
              aria-label={t("preview")}
              className={ACTION}
              onClick={(event) =>
                openPreview({ kind, code }, event.currentTarget)
              }
            >
              <PlayIcon aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
          {openSkillDraft && isSkill && finished ? (
            <button
              type="button"
              aria-label={tSkills("draft")}
              className={ACTION}
              onClick={() => openSkillDraft(code)}
            >
              <SaveIcon aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
          <CodeBlockDownloadButton code={code} language={shownLanguage} />
          <CodeBlockCopyButton />
        </>
      )}
    </CodeBlock>
  );
}
