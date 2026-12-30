"use client";

import { PlayIcon } from "lucide-react";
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

/** Streamdown's code block with a Preview button for finished HTML and SVG.
 * A custom renderer replaces the built-in block, so its controls are rebuilt
 * here. */
export default function ArtifactCodeBlock({
  code,
  language,
  meta,
}: CustomRendererProps) {
  const t = useTranslations("Chat.ArtifactPreview");
  const openPreview = useContext(ArtifactPreviewContext);
  const { controls } = useContext(StreamdownContext);
  const kind = meta?.endsWith(UNCLOSED_FENCE)
    ? null
    : previewKind(language, code);

  return (
    <CodeBlock code={code} language={language}>
      {controls === false ? null : (
        <>
          {openPreview && kind ? (
            <button
              type="button"
              aria-label={t("preview")}
              // The label is drawn by CSS: quotes find their place by counting
              // the characters of a message's text nodes (quote-range.ts).
              className="flex items-center gap-1 p-1 text-xs text-muted-foreground transition-colors after:content-[attr(aria-label)] hover:text-foreground"
              onClick={(event) =>
                openPreview({ kind, code }, event.currentTarget)
              }
            >
              <PlayIcon aria-hidden="true" className="size-3.5" />
            </button>
          ) : null}
          <CodeBlockDownloadButton code={code} language={language} />
          <CodeBlockCopyButton />
        </>
      )}
    </CodeBlock>
  );
}
