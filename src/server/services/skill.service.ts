import "server-only";

import { and, eq, exists, isNotNull } from "drizzle-orm";

import { newId } from "@/lib/id";
import type { CreateSkill, SkillBinding, UpdateSkill } from "@/lib/schemas/skill";
import type { Actor } from "@/server/auth/actor";
import { getDb, type DbExecutor } from "@/server/db/client";
import { assistants, assistantSkills, skillResources, skills } from "@/server/db/schema";
import { isUniqueViolation } from "@/server/db/unique-violation";
import { AppError } from "@/server/errors";

const summary = { id: skills.id, name: skills.name, description: skills.description };
const owned = (id: string, actor: Actor) => and(eq(skills.ownerId, actor.userId), eq(skills.id, id));
const bindings = (assistantId: string, actor: Actor) => and(
  eq(assistantSkills.ownerId, actor.userId), eq(assistantSkills.assistantId, assistantId),
);
const notFound = () => new AppError("NOT_FOUND", 404, "skill.notFound");

function checkAssistant(db: DbExecutor, id: string, actor: Actor) {
  const row = db.select({ id: assistants.id }).from(assistants)
    .where(and(eq(assistants.ownerId, actor.userId), eq(assistants.id, id))).get();
  if (!row) throw new AppError("NOT_FOUND", 404, "assistant.notFound");
}

export function listSkills(actor: Actor) {
  return getDb().select(summary).from(skills).where(eq(skills.ownerId, actor.userId)).orderBy(skills.name).all();
}

export function getSkill(id: string, actor: Actor) {
  const db = getDb();
  const row = db.select({ ...summary, body: skills.body }).from(skills).where(owned(id, actor)).get();
  if (!row) throw notFound();
  const resources = db.select({ path: skillResources.path }).from(skillResources)
    .where(and(eq(skillResources.ownerId, actor.userId), eq(skillResources.skillId, id)))
    .orderBy(skillResources.path).all().map(({ path }) => path);
  return { ...row, ...(resources.length && { resources }) };
}

function writeSkill<T>(write: () => T) {
  try {
    return write();
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (isUniqueViolation(error)) throw new AppError("CONFLICT", 409, "skill.duplicate");
    // Drizzle's error includes the SQL parameters (the entire private body).
    throw new AppError("INTERNAL", 500, "unexpected");
  }
}

export function createSkill(
  { assistantId, name, description, body }: CreateSkill, actor: Actor, resources: { path: string; text: string }[] = [],
) {
  return writeSkill(() => getDb().transaction((tx) => {
    if (assistantId) checkAssistant(tx, assistantId, actor);
    const row = tx.insert(skills).values({ id: newId(), ownerId: actor.userId, name, description, body })
      .returning(summary).get();
    if (resources.length) {
      tx.insert(skillResources).values(resources.map(({ path, text }) => ({
        ownerId: actor.userId, skillId: row.id, path, text,
      }))).run();
    }
    if (assistantId) {
      tx.insert(assistantSkills).values({ ownerId: actor.userId, assistantId, skillId: row.id }).run();
    }
    return row;
  }, { behavior: "immediate" }));
}

export function updateSkill(id: string, { name, description, body }: UpdateSkill, actor: Actor) {
  const row = writeSkill(() => getDb().update(skills).set({ name, description, body, updatedAt: new Date() })
    .where(owned(id, actor)).returning(summary).get());
  if (!row) throw notFound();
  return row;
}

export function deleteSkill(id: string, actor: Actor) {
  if (!getDb().delete(skills).where(owned(id, actor)).run().changes) throw notFound();
}

export function listAssistantSkills(assistantId: string, actor: Actor) {
  const db = getDb();
  checkAssistant(db, assistantId, actor);
  return db.select({ ...summary, enabled: isNotNull(assistantSkills.skillId).mapWith(Boolean) }).from(skills)
    .leftJoin(assistantSkills, and(eq(assistantSkills.skillId, skills.id), bindings(assistantId, actor)))
    .where(eq(skills.ownerId, actor.userId)).orderBy(skills.name).all();
}

export function setSkillBinding(assistantId: string, { skillId, enabled }: SkillBinding, actor: Actor) {
  getDb().transaction((tx) => {
    checkAssistant(tx, assistantId, actor);
    if (!tx.select({ id: skills.id }).from(skills).where(owned(skillId, actor)).get()) throw notFound();
    if (enabled) {
      tx.insert(assistantSkills).values({ ownerId: actor.userId, assistantId, skillId }).onConflictDoNothing().run();
    } else {
      tx.delete(assistantSkills).where(and(bindings(assistantId, actor), eq(assistantSkills.skillId, skillId))).run();
    }
  }, { behavior: "immediate" });
}

/** Admission freezes only IDs. No body, description or future grants belong to this receipt. */
export function enabledSkillIds(db: DbExecutor, assistantId: string, actor: Actor) {
  return db.select({ id: assistantSkills.skillId }).from(assistantSkills)
    .where(bindings(assistantId, actor)).all().map(({ id }) => id);
}

export function skillCatalog(assistantId: string, allowed: ReadonlySet<string>, actor: Actor) {
  const db = getDb();
  const hasResources = exists(db.select({ path: skillResources.path }).from(skillResources)
    .where(and(eq(skillResources.ownerId, actor.userId), eq(skillResources.skillId, skills.id)))).mapWith(Boolean);
  return db.select({ ...summary, hasResources }).from(assistantSkills).innerJoin(skills, eq(skills.id, assistantSkills.skillId))
    .where(and(bindings(assistantId, actor), eq(skills.ownerId, actor.userId)))
    .orderBy(skills.name).all().filter(({ id }) => allowed.has(id));
}

/** Recheck the grant and read the latest text in one query. A guessed name
 * or a replacement skill with the same name never confers access. */
export function readBoundSkill(assistantId: string, id: string, actor: Actor) {
  const db = getDb();
  const skill = db.select({ name: skills.name, body: skills.body }).from(assistantSkills)
    .innerJoin(skills, eq(skills.id, assistantSkills.skillId))
    .where(and(bindings(assistantId, actor), owned(id, actor))).get();
  if (!skill) return;
  const resources = db.select({ path: skillResources.path }).from(skillResources)
    .where(and(eq(skillResources.ownerId, actor.userId), eq(skillResources.skillId, id)))
    .orderBy(skillResources.path).all().map(({ path }) => path);
  return { ...skill, ...(resources.length && { resources }) };
}

export function readBoundSkillResource(assistantId: string, id: string, path: string, actor: Actor) {
  return getDb().select({ path: skillResources.path, text: skillResources.text }).from(skillResources)
    .innerJoin(assistantSkills, eq(assistantSkills.skillId, skillResources.skillId))
    .where(and(bindings(assistantId, actor), eq(skillResources.ownerId, actor.userId),
      eq(skillResources.skillId, id), eq(skillResources.path, path))).get();
}
