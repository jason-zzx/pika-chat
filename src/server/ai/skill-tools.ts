import "server-only";

import { tool } from "ai";
import { z } from "zod";

import { SKILL_CREATOR, SKILL_NAME_LIMIT, SKILL_PATH_LIMIT } from "@/lib/schemas/skill";
import type { Actor } from "@/server/auth/actor";
import type { ChatGenerationInput } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { logger } from "@/server/logger";
import {
  readBoundSkill, readBoundSkillResource, readSelectedSkill, readSelectedSkillResource, skillCatalog,
} from "@/server/services/skill.service";
import { errorLogFields } from "./diagnostics";
import type { LoadedSkill } from "./instructions";
import type { TurnExtensions } from "./memory-tools";
import { SKILL_CREATOR_BODY } from "./skill-creator";
import type { ToolBudget } from "./tool-budget";

const skillName = z.string().min(1).max(SKILL_NAME_LIMIT);
const unavailable = { status: "not-executed", model: { status: "unavailable" } };
const limited = { status: "budget", model: { status: "budget" } };
type Grant = { id: string; name: string; paths: string[] };

/** A name is a turn-local handle, not a lookup across the user's library. */
export function skillExtensions(input: ChatGenerationInput, actor: Actor, budget: ToolBudget, generationId: string): TurnExtensions {
  const { assistantId, skillId } = input;
  const grants = new Map<string, Grant>();
  const readSkillResource = tool({
    description: "Read one listed UTF-8 resource of an already loaded skill by exact name and relative path.",
    inputSchema: z.object({ name: skillName, path: z.string().min(1).max(SKILL_PATH_LIMIT) }),
    execute: ({ name, path }) => {
      const grant = grants.get(name);
      if (!grant?.paths.includes(path)) return unavailable;
      // The loaded skill's name may differ from the catalog handle.
      const card = { name: grant.name, path };
      try {
        const resource = grant.id === skillId
          ? readSelectedSkillResource(grant.id, path, actor)
          : readBoundSkillResource(assistantId, grant.id, path, actor);
        if (!resource) return unavailable;
        const model = { status: "success", name, ...resource };
        return budget.spend(model) ? { ...card, status: "success", model } : { ...card, ...limited };
      } catch (error) {
        logger.error({ generationId, skillId: grant.id, ...errorLogFields(error) }, "skill resource read failed");
        return { ...card, status: "failed", model: { status: "failed" } };
      }
    },
  });
  if (skillId) {
    const loaded: LoadedSkill | undefined = skillId === SKILL_CREATOR.id
      ? { name: SKILL_CREATOR.name, body: SKILL_CREATOR_BODY } : readSelectedSkill(skillId, actor);
    if (!loaded) throw new AppError("NOT_FOUND", 404, "skill.unavailable");
    // The planner charges the full delimited text in includeInitial. An
    // explicit selection never falls back to another skill or the catalog.
    if (!loaded.resources) return { skills: { loaded } };
    grants.set(loaded.name, { id: skillId, name: loaded.name, paths: loaded.resources });
    return { skills: { loaded, readSkillResource } };
  }
  const entries = skillCatalog(assistantId, new Set(input.skillIds), actor);
  if (!entries.length) return {};
  const pending = new Map<string, Grant>();
  return {
    skills: {
      catalog: entries.map(({ name, description }) => ({ name, description })),
      readSkillResource: entries.some((entry) => entry.hasResources) ? readSkillResource : undefined,
      commitLoads() {
        for (const [name, grant] of pending) grants.set(name, grant);
        pending.clear();
      },
      loadSkill: tool({
        description: "Load the method for a relevant skill by exact catalog name, only when needed.",
        inputSchema: z.object({ name: skillName }),
        execute: ({ name }) => {
          const entry = entries.find((item) => item.name === name);
          if (!entry) return unavailable;
          try {
            const skill = readBoundSkill(assistantId, entry.id, actor);
            if (!skill) return { name: entry.name, ...unavailable };
            // Keep the catalog handle stable across renames. Only successful
            // loads can expose their manifest to the next model step.
            const model = { status: "success", ...skill, name: entry.name };
            if (!budget.spend(model)) return { name: skill.name, ...limited };
            if (skill.resources) pending.set(entry.name, { id: entry.id, name: skill.name, paths: skill.resources });
            return { name: skill.name, status: "success", model };
          } catch (error) {
            logger.error({ generationId, skillId: entry.id, ...errorLogFields(error) }, "skill body read failed");
            return { name: entry.name, status: "failed", model: { status: "failed" } };
          }
        },
      }),
    },
  };
}
