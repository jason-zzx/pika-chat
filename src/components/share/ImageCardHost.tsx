"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

import { PlainLinksContext } from "@/components/chat/Markdown";
import { useStableCallback } from "@/hooks/use-stable-callback";

import { collectFontCss, settle } from "./export-html";
import ExportStage from "./ExportStage";
import { IMAGE_CARD_WIDTH, imageCardScale } from "./image-card";
import type { HtmlExportJob } from "./HtmlExportHost";
import SharedConversation from "./SharedConversation";

function inlinePadding(element: Element): number {
  const style = getComputedStyle(element);
  return parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
}

/** Renders the transcript as a fixed-width card on the invisible export stage
 * and captures it to a PNG. Code, tables, diagrams and display math are
 * forced to wrap or scale so nothing is cut at the card edge. */
export default function ImageCardHost({
  job,
  onBlob,
  onTooLong,
  onError,
}: {
  job: HtmlExportJob;
  onBlob: (blob: Blob) => void;
  onTooLong: () => void;
  onError: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useStableCallback(onBlob);
  const tooLong = useStableCallback(onTooLong);
  const failed = useStableCallback(onError);
  useEffect(() => {
    const node = ref.current;
    if (!node) {
      return;
    }
    let cancelled = false;
    void (async () => {
      await settle(node);
      // After settling: math widths below need the KaTeX fonts, whose loading
      // starts with the render and mutates nothing.
      await document.fonts.ready;
      // Math that cannot wrap (a matrix, one long fraction) shrinks to the
      // width it has. Left wider, it would be cut and, through the width floors
      // below, stretch the message's whole text past the card edge.
      for (const math of node.querySelectorAll<HTMLElement>(".katex")) {
        let box = math.parentElement!;
        // Inline boxes report a `clientWidth` of 0.
        while (box.clientWidth === 0) {
          box = box.parentElement!;
        }
        const room = box.clientWidth - inlinePadding(box);
        const needed =
          Math.max(
            ...Array.from(
              math.querySelectorAll<HTMLElement>(".katex-html > .katex-base"),
              (base) => base.offsetWidth,
            ),
          ) + inlinePadding(math.querySelector(".katex-html")!);
        if (needed > room) {
          // 5 % spare for browsers that set text a little wider in the capture.
          const scale = (room / needed) * 0.95;
          math.style.fontSize = `${parseFloat(getComputedStyle(math).fontSize) * scale}px`;
        }
      }
      const height = node.scrollHeight;
      const scale = imageCardScale(height);
      if (scale < 1) {
        return tooLong();
      }
      const { domToCanvas } = await import("modern-screenshot");
      // Explicit size: the wrapper's transform would shrink the measured box.
      const canvas = await domToCanvas(node, {
        width: IMAGE_CARD_WIDTH,
        height,
        scale,
        backgroundColor: getComputedStyle(node).backgroundColor,
        // The library resolves relative font URLs through a temporary `<base>`,
        // which the app's `base-uri 'none'` CSP blocks.
        font: { cssText: await collectFontCss(node) },
        // Every clone gets its live box width inline. Some browsers set text
        // a little wider inside the SVG than on the page, so a shrink-to-fit
        // box (user bubble, assistant name) would re-wrap at its copied
        // width. Keep the live width as a floor so such boxes grow instead.
        // KaTeX positions glyphs with exact box sizes, and tables, SVGs
        // (Mermaid labels included) and images size themselves, so those keep
        // their widths.
        onCloneNode: (root) => {
          if (!(root instanceof HTMLElement)) {
            return;
          }
          for (const element of root.querySelectorAll("*")) {
            if (
              !(element instanceof HTMLElement) ||
              !element.style.width ||
              element.closest(".katex, table, svg, img, video, canvas")
            ) {
              continue;
            }
            element.style.minWidth = element.style.width;
            element.style.removeProperty("width");
            element.style.removeProperty("inline-size");
          }
        },
      });
      // A main-thread PNG `toBlob` encodes only in idle periods, which Android
      // WebView rarely grants a static page, so Chromium forces it after 4–13 s.
      // `convertToBlob` in a worker encodes right away.
      const bitmap = await createImageBitmap(canvas);
      const worker = new Worker(
        new URL("./encode-png.worker.ts", import.meta.url),
      );
      worker.postMessage(bitmap, [bitmap]);
      const blob = await new Promise<Blob>((resolve, reject) => {
        worker.onmessage = (event: MessageEvent<Blob>) => resolve(event.data);
        worker.onerror = reject;
      }).finally(() => worker.terminate());
      if (!cancelled) {
        done(blob);
      }
    })().catch(() => {
      if (!cancelled) {
        failed();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [job, done, tooLong, failed]);
  // `!` overrides beat Streamdown's inline max-height / content-visibility and
  // the unlayered math rules (KaTeX's own, `.chat-markdown` in globals.css).
  // Display math wraps at its operators, clear of an equation number;
  // geometricPrecision keeps glyph widths proportional when math shrinks.
  return createPortal(
    <ExportStage>
      <div
        ref={ref}
        style={{ width: IMAGE_CARD_WIDTH }}
        className="bg-background text-foreground [&_[data-streamdown='code-block']]:[content-visibility:visible]! [&_[data-streamdown='code-block-body']]:max-h-none! [&_[data-streamdown='code-block-body']]:overflow-visible [&_[data-streamdown='code-block-body']_.block]:before:hidden [&_pre]:[overflow-wrap:anywhere] [&_pre]:whitespace-pre-wrap [&_[data-streamdown='table-wrapper']>div]:max-h-none! [&_[data-streamdown='table-wrapper']>div]:overflow-visible [&_[data-streamdown='table']]:table-fixed [&_[data-streamdown='table']]:[overflow-wrap:anywhere] [&_th]:whitespace-normal [&_.katex]:[text-rendering:geometricPrecision]! [&_.katex-display]:overflow-visible! [&_.katex-display>.katex]:whitespace-normal! [&_.katex-display_.katex-base]:mb-[0.5em]! [&_.katex-html:has(>.katex-tag)]:px-[3em]! [&_[data-streamdown='mermaid-block']_svg]:h-auto [&_[data-streamdown='mermaid-block']_svg]:max-w-full [&_img]:max-w-full"
      >
        <PlainLinksContext.Provider value>
          <SharedConversation {...job} sharedAt={new Date()} variant="card" />
        </PlainLinksContext.Provider>
      </div>
    </ExportStage>,
    document.body,
  );
}
