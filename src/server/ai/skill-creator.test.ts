import { expect, it } from "vitest";

import { parseSkillEntry } from "@/lib/skill-entry";
import { SKILL_CREATOR_BODY } from "./skill-creator";

it("shows the model a form that the editor can read", () => {
  const example = /````skill\n([\s\S]*?)````/.exec(SKILL_CREATOR_BODY)?.[1] ?? "";
  expect(parseSkillEntry(example)).toEqual({
    name: "Short name", description: "What it does, when to use it and when not to.", body: "Markdown body\n",
  });
  // The usual text of a description breaks the plain form of a YAML string.
  const text = 'Use for reports: when the user says "weekly report"';
  expect(parseSkillEntry(example.replace(/What it does.*/, text))?.description).toBe(text);
  expect(parseSkillEntry(`---\nname: x\ndescription: ${text}\n---\nbody`)).toBeUndefined();
});
