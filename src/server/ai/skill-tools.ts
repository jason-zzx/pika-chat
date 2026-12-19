import "server-only";

import { tool } from "ai";
import { z } from "zod";

import { SKILL_NAME_LIMIT } from "@/lib/schemas/skill";
import type { Actor } from "@/server/auth/actor";
import type { ChatGenerationInput } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { readBoundSkill, skillCatalog } from "@/server/services/skill.service";
import type { TurnExtensions } from "./memory-tools";
import type { ToolBudget } from "./tool-budget";

/** A name is a turn-local handle, not a lookup across the user's library. */
export function skillExtensions(input: ChatGenerationInput, actor: Actor, budget: ToolBudget): TurnExtensions {
  const { assistantId, skillId } = input;
  if (skillId) {
    const loaded = readBoundSkill(assistantId, skillId, actor);
    if (!loaded) throw new AppError("NOT_FOUND", 404, "skill.unavailable");
    // The planner charges the full delimited text in includeInitial. An
    // explicit selection never falls back to another skill or the catalog.
    return { skills: { loaded } };
  }
  const entries = skillCatalog(assistantId, new Set(input.skillIds), actor);
  if (!entries.length) return {};
  return {
    skills: {
      catalog: entries.map(({ name, description }) => ({ name, description })),
      loadSkill: tool({
        description: "Load the method for a relevant skill by exact catalog name, only when needed.",
        inputSchema: z.object({ name: z.string().min(1).max(SKILL_NAME_LIMIT) }),
        execute: ({ name }) => {
          const entry = entries.find((item) => item.name === name);
          const skill = entry && readBoundSkill(assistantId, entry.id, actor);
          if (!skill) return { name: entry?.name, status: "not-executed", model: { status: "unavailable" } };
          const model = { status: "success", ...skill };
          return budget.spend(model) ? { name: skill.name, status: "success", model }
            : { name: skill.name, status: "budget", model: { status: "budget" } };
        },
      }),
    },
  };
}
