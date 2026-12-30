import { createContext } from "react";

/** Opens the skill editor with the SKILL.md of a code block. Null wherever
 * nothing can be saved, like ArtifactPreviewContext. */
export const SkillDraftContext = createContext<((entry: string) => void) | null>(null);
