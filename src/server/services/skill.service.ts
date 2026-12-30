import "server-only";

import { and, eq, exists, isNotNull } from "drizzle-orm";

import { newId } from "@/lib/id";
import type { CreateSkill, SkillBinding, UpdateSkill } from "@/lib/schemas/skill";
import type { Actor } from "@/server/auth/actor";
import { getDb, type DbExecutor } from "@/server/db/client";
import { assistants, assistantSkills, skillResources, skills } from "@/server/db/schema";
import { isUniqueViolation } from "@/server/db/unique-violation";
import { AppError } from "@/server/errors";
import { serializeSkillEntry } from "@/server/files/skill-archive";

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
  return getDb().select({ ...summary, updatedAt: skills.updatedAt }).from(skills)
    .where(eq(skills.ownerId, actor.userId)).orderBy(skills.name).all()
    .map(({ updatedAt, ...skill }) => ({ ...skill, revision: updatedAt.getTime() }));
}

const resourceOwner = (id: string, actor: Actor) => and(eq(skillResources.ownerId, actor.userId), eq(skillResources.skillId, id));
const stale = () => new AppError("CONFLICT", 409, "skill.stale");

function resourcePaths(id: string, actor: Actor) {
  return getDb().select({ path: skillResources.path }).from(skillResources).where(resourceOwner(id, actor))
    .orderBy(skillResources.path).all().map(({ path }) => path);
}

export function skillImportTarget(name: string, actor: Actor) {
  const row = getDb().select({ id: skills.id, updatedAt: skills.updatedAt }).from(skills)
    .where(and(eq(skills.ownerId, actor.userId), eq(skills.name, name))).get();
  if (!row) return;
  return { id: row.id, revision: row.updatedAt.getTime(), paths: resourcePaths(row.id, actor) };
}

export function getSkill(id: string, actor: Actor, db: DbExecutor = getDb()) {
  const row = db.select({ ...summary, body: skills.body, updatedAt: skills.updatedAt }).from(skills).where(owned(id, actor)).get();
  if (!row) throw notFound();
  const resources = db.select({ path: skillResources.path, text: skillResources.text }).from(skillResources)
    .where(resourceOwner(id, actor)).orderBy(skillResources.path).all();
  const { updatedAt, ...skill } = row;
  return { ...skill, revision: updatedAt.getTime(), ...(resources.length && { resources }) };
}

const nextUpdatedAt = (revision: number) => new Date(Math.max(Date.now(), revision + 1));

function writeSkill<T>(write: (tx: DbExecutor) => T) {
  try {
    return getDb().transaction(write, { behavior: "immediate" });
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (isUniqueViolation(error)) throw new AppError("CONFLICT", 409, "skill.duplicate");
    // Drizzle's error includes the SQL parameters (the entire private body).
    throw new AppError("INTERNAL", 500, "unexpected");
  }
}

export function saveSkill(
  { assistantId, name, description, body }: CreateSkill, actor: Actor, resources: { path: string; text: string }[] = [],
  target?: { id: string; revision: number },
) {
  return writeSkill((tx) => {
    if (assistantId) checkAssistant(tx, assistantId, actor);
    const row = target
      ? tx.update(skills).set({ description, body, updatedAt: nextUpdatedAt(target.revision) })
        .where(and(owned(target.id, actor), eq(skills.name, name), eq(skills.updatedAt, new Date(target.revision))))
        .returning(summary).get()
      : tx.insert(skills).values({ id: newId(), ownerId: actor.userId, name, description, body }).returning(summary).get();
    if (!row) throw stale();
    if (target) tx.delete(skillResources).where(resourceOwner(row.id, actor)).run();
    if (resources.length) {
      tx.insert(skillResources).values(resources.map(({ path, text }) => ({
        ownerId: actor.userId, skillId: row.id, path, text,
      }))).run();
    }
    if (assistantId) {
      tx.insert(assistantSkills).values({ ownerId: actor.userId, assistantId, skillId: row.id }).run();
    }
    return row;
  });
}

export function updateSkill(id: string, { resources, revision, ...fields }: UpdateSkill, actor: Actor) {
  return writeSkill((tx) => {
    const current = getSkill(id, actor, tx);
    if (current.revision !== revision) throw stale();
    for (const { path, text } of resources ?? []) {
      const file = current.resources?.find((item) => item.path === path);
      if (!file) throw notFound();
      file.text = text;
      tx.update(skillResources).set({ text }).where(and(resourceOwner(id, actor), eq(skillResources.path, path))).run();
    }
    serializeSkillEntry({ ...current, ...fields });
    return tx.update(skills).set({ ...fields, updatedAt: nextUpdatedAt(revision) }).where(owned(id, actor)).returning(summary).get();
  });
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

export function ownsSkill(db: DbExecutor, id: string, actor: Actor) {
  return !!db.select({ id: skills.id }).from(skills).where(owned(id, actor)).get();
}

export function setSkillBinding(assistantId: string, { skillId, enabled }: SkillBinding, actor: Actor) {
  getDb().transaction((tx) => {
    checkAssistant(tx, assistantId, actor);
    if (!ownsSkill(tx, skillId, actor)) throw notFound();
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

const skillText = { name: skills.name, body: skills.body };
const resourceText = { path: skillResources.path, text: skillResources.text };

function withManifest(skill: Pick<CreateSkill, "name" | "body"> | undefined, id: string, actor: Actor) {
  if (!skill) return;
  const resources = resourcePaths(id, actor);
  return { ...skill, ...(resources.length && { resources }) };
}

/** A turn's explicit ID needs ownership, not a binding. The resource FK is
 * owner-scoped and cascades on deletion, so the original ID cannot be reused. */
export function readSelectedSkill(id: string, actor: Actor) {
  const skill = getDb().select(skillText).from(skills).where(owned(id, actor)).get();
  return withManifest(skill, id, actor);
}

export function readSelectedSkillResource(id: string, path: string, actor: Actor) {
  return getDb().select(resourceText).from(skillResources)
    .where(and(resourceOwner(id, actor), eq(skillResources.path, path))).get();
}

/** Automatic loads must recheck the binding in the same query as the read. */
export function readBoundSkill(assistantId: string, id: string, actor: Actor) {
  const skill = getDb().select(skillText).from(assistantSkills)
    .innerJoin(skills, eq(skills.id, assistantSkills.skillId))
    .where(and(bindings(assistantId, actor), owned(id, actor))).get();
  return withManifest(skill, id, actor);
}

export function readBoundSkillResource(assistantId: string, id: string, path: string, actor: Actor) {
  return getDb().select(resourceText).from(skillResources)
    .innerJoin(assistantSkills, eq(assistantSkills.skillId, skillResources.skillId))
    .where(and(bindings(assistantId, actor), resourceOwner(id, actor), eq(skillResources.path, path))).get();
}
