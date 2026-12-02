import type { ReactNode } from "react";

/** Invisible stage for export renders. It sits inside the viewport, shrunk
 * to 1 %, because Streamdown renders Mermaid only once an IntersectionObserver
 * reports it near the viewport and skips `content-visibility: auto` blocks far
 * off-screen; a `-10000px` stage would export empty diagrams. The transform
 * does not affect layout, so measured sizes stay at full scale. */
export default function ExportStage({ children }: { children: ReactNode }) {
  return (
    <div
      aria-hidden="true"
      inert
      className="pointer-events-none fixed top-0 left-0 origin-top-left scale-[0.01] opacity-0"
    >
      {children}
    </div>
  );
}
