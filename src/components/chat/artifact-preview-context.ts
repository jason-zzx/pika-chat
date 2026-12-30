import { createContext } from "react";

import type { PreviewKind } from "@/lib/artifact-preview";

export type ArtifactPreview = { kind: PreviewKind; code: string };

/** Opens the preview panel; `trigger` gets the focus back when the user closes
 * it. Null wherever code must not run, so that every place rendering markdown
 * (public share page, HTML export, image card) starts out without previews. */
export const ArtifactPreviewContext = createContext<
  ((preview: ArtifactPreview, trigger: HTMLElement) => void) | null
>(null);
