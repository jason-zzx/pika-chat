import { parseDocument } from "yaml";

import { skillFieldsSchema } from "@/lib/schemas/skill";

const MAX_FRONT_MATTER = 8192;

/** The fields of a SKILL.md, or undefined when its front matter is missing,
 * malformed or outside the limits. */
export function parseSkillEntry(text: string) {
  const front = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n/.exec(text);
  if (!front?.[1] || front[1].length > MAX_FRONT_MATTER) return;
  const doc = parseDocument(front[1], { stringKeys: true, resolveKnownTags: false, prettyErrors: false });
  if (doc.errors.length || doc.warnings.length) return;
  // Read only two scalars, never resolve aliases, merge maps or interpret
  // other metadata (including allowed-tools) as configuration.
  return skillFieldsSchema.safeParse({
    name: doc.get("name"), description: doc.get("description"), body: text.slice(front[0].length),
  }).data;
}
