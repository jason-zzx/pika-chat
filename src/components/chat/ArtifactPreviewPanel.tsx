"use client";

import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  RefreshCwIcon,
  XIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";

import { Button } from "@/components/ui/button";
import { SharedTooltip } from "@/components/ui/tooltip";
import { useInstanceMode } from "@/hooks/use-instance-mode";
import { buildPreviewDocument } from "@/lib/artifact-preview";
import { copyTextToClipboard } from "@/lib/clipboard";
import { saveBlob } from "@/lib/share/delivery";
import { cn } from "@/lib/utils";

import type { ArtifactPreview } from "./artifact-preview-context";

const COPY_RESET_MS = 2_000;

const WIDTH_KEY = "pika.artifactPreviewWidth";
/** What the preview and the chat each keep at least. */
const MIN_WIDTH_PX = 384;
const KEY_STEP_PX = 32;

const MIME_TYPES = { html: "text/html", svg: "image/svg+xml" };

type ArtifactPreviewPanelProps = {
  ref: Ref<HTMLElement>;
  preview: ArtifactPreview;
  /** Counts the runs; a new value starts the code over. */
  run: number;
  closing: boolean;
  onRefresh: () => void;
  onClose: () => void;
  /** The panel has slid out and can be removed. */
  onClosed: () => void;
};

/** Runs a code block in a sandboxed iframe. The app and the iframe exchange no
 * messages. Covers the chat below `xl` and shares its width from there on, by
 * CSS alone: moving the iframe in the DOM would reload it. */
export default function ArtifactPreviewPanel({
  ref,
  preview,
  run,
  closing,
  onRefresh,
  onClose,
  onClosed,
}: ArtifactPreviewPanelProps) {
  const t = useTranslations("Chat.ArtifactPreview");
  const tCommon = useTranslations("Common");
  const { embedded } = useInstanceMode();
  const [copyLabel, setCopyLabel] = useState<"copy" | "copied" | "copyFailed">(
    "copy",
  );
  const resetTimeoutRef = useRef<number>(undefined);
  const [width, setWidth] = useState(() =>
    Number(localStorage.getItem(WIDTH_KEY) ?? 50),
  );
  const title = t("title", { kind: preview.kind.toUpperCase() });

  async function handleCopy() {
    setCopyLabel(
      (await copyTextToClipboard(preview.code)) ? "copied" : "copyFailed",
    );
    window.clearTimeout(resetTimeoutRef.current);
    resetTimeoutRef.current = window.setTimeout(
      () => setCopyLabel("copy"),
      COPY_RESET_MS,
    );
  }

  /** Starts from the width on screen: this window may have no room for the stored
   * one. The CSS has the same limits, for when the window gets smaller. */
  function widen(separator: HTMLElement, pixels: number) {
    const panel = separator.parentElement;
    if (!panel?.parentElement) {
      return;
    }
    const total = panel.parentElement.clientWidth;
    const wanted = Math.min(panel.offsetWidth + pixels, total - MIN_WIDTH_PX);
    const next = (Math.max(MIN_WIDTH_PX, wanted) / total) * 100;
    setWidth(next);
    try {
      localStorage.setItem(WIDTH_KEY, String(next));
    } catch {
      // Storage can be full: the width applies, but is not remembered.
    }
  }

  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- Escape from anywhere inside, and Back through overlay-dismiss; the close button does the same
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={title}
      data-pika-overlay={closing ? undefined : "open"}
      inert={closing}
      style={
        {
          "--preview-width": `clamp(${MIN_WIDTH_PX}px, ${width}%, 100% - ${MIN_WIDTH_PX}px)`,
        } as CSSProperties
      }
      // Without motion the animation takes no time but still has to run: its end
      // removes the panel.
      className={cn(
        "absolute inset-0 z-20 flex flex-col bg-background outline-none motion-reduce:animation-duration-0 xl:relative xl:w-(--preview-width) xl:border-l",
        closing ? "animate-artifact-preview-out" : "animate-artifact-preview-in",
      )}
      onAnimationEnd={closing ? onClosed : undefined}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
      }}
    >
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- a separator that takes the focus is a widget (ARIA window splitter) */}
      <div
        role="separator"
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- as above
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={t("width")}
        aria-valuenow={Math.round(width)}
        className="peer absolute inset-y-0 -left-1 hidden w-3 cursor-col-resize touch-none outline-none select-none after:absolute after:inset-y-0 after:left-0.5 after:w-[3px] hover:after:bg-ring/50 focus-visible:after:bg-ring active:after:bg-ring xl:block"
        // WebKitGTK selects the chat's text during a drag, despite select-none.
        onMouseDown={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          if (event.button === 0) {
            event.currentTarget.setPointerCapture(event.pointerId);
          }
        }}
        onPointerMove={(event) => {
          // Escape can close the panel in the middle of a drag, and the pointer
          // stays captured while the edge slides away from it.
          if (
            !closing &&
            event.currentTarget.hasPointerCapture(event.pointerId)
          ) {
            const box = event.currentTarget.getBoundingClientRect();
            widen(
              event.currentTarget,
              box.left + box.width / 2 - event.clientX,
            );
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            widen(event.currentTarget, KEY_STEP_PX);
          }
          if (event.key === "ArrowRight") {
            widen(event.currentTarget, -KEY_STEP_PX);
          }
        }}
      />
      <div
        className={cn(
          "flex shrink-0 items-center gap-1 border-b px-3 py-1",
          embedded
            ? "min-h-15 border-border/35"
            : "min-h-13 max-md:border-sidebar-border max-md:bg-sidebar md:min-h-12 md:px-5",
        )}
      >
        <h2 className="min-w-0 flex-1 truncate text-[17px] font-semibold tracking-tight md:text-base">
          {title}
        </h2>
        <ToolbarButton label={t("refresh")} onClick={onRefresh}>
          <RefreshCwIcon aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton
          label={t(copyLabel)}
          onClick={() => void handleCopy()}
        >
          {copyLabel === "copied" ? (
            <CheckIcon aria-hidden="true" />
          ) : (
            <CopyIcon aria-hidden="true" />
          )}
        </ToolbarButton>
        <ToolbarButton
          label={t("download")}
          onClick={() =>
            void saveBlob(
              `preview.${preview.kind}`,
              new Blob([preview.code], { type: MIME_TYPES[preview.kind] }),
            )
          }
        >
          <DownloadIcon aria-hidden="true" />
        </ToolbarButton>
        <ToolbarButton label={tCommon("close")} onClick={onClose}>
          <XIcon aria-hidden="true" />
        </ToolbarButton>
      </div>
      {/* Never add allow-same-origin: a srcdoc document has the app's origin, so
          the code could read the session, the chats and this page. White in
          both themes, because generated pages expect a white background. */}
      <iframe
        key={run}
        title={title}
        sandbox="allow-scripts allow-forms"
        srcDoc={buildPreviewDocument(preview.kind, preview.code)}
        // The iframe would swallow the pointer while the separator is dragged.
        className="min-h-0 w-full flex-1 bg-white scheme-light peer-active:pointer-events-none"
      />
    </section>
  );
}

function ToolbarButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <SharedTooltip
      payload={label}
      render={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          // Matches InsetHeader, which the bar covers or continues.
          className="size-9 hover:bg-sidebar-accent md:size-7 dark:hover:bg-sidebar-accent [&_svg]:size-5 md:[&_svg]:size-4"
          aria-label={label}
          onClick={onClick}
        />
      }
    >
      {children}
    </SharedTooltip>
  );
}
