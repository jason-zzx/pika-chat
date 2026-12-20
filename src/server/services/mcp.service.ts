import "server-only";

import { and, eq, inArray, notInArray } from "drizzle-orm";

import { newId } from "@/lib/id";
import type { McpFields, McpGrants, McpServer } from "@/lib/schemas/mcp";
import { errorLogFields } from "@/server/ai/diagnostics";
import { discoverMcp, excludedMcpFormats, mcpFailure, type McpTool } from "@/server/ai/mcp-client";
import type { McpCandidate } from "@/server/ai/mcp-tools";
import type { Actor } from "@/server/auth/actor";
import { decryptSecret, encryptSecret } from "@/server/crypto";
import { getDb, type DbExecutor } from "@/server/db/client";
import { assistants, assistantMcpTools as grants, mcpServers as servers } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { logger } from "@/server/logger";

type ServerRow = typeof servers.$inferSelect;
const owned = (id: string, actor: Actor) => and(eq(servers.ownerId, actor.userId), eq(servers.id, id));
const bindings = (id: string, actor: Actor) => and(eq(grants.ownerId, actor.userId), eq(grants.assistantId, id));
const notFound = () => new AppError("NOT_FOUND", 404, "mcp.notFound");
const stale = () => new AppError("CONFLICT", 409, "mcp.stale");

function requireServer(id: string, actor: Actor, db: DbExecutor = getDb()) {
  const row = db.select().from(servers).where(owned(id, actor)).get();
  if (!row) throw notFound();
  return row;
}

function requireAssistant(db: DbExecutor, id: string, actor: Actor) {
  if (!db.select({ id: assistants.id }).from(assistants)
    .where(and(eq(assistants.ownerId, actor.userId), eq(assistants.id, id))).get()) {
    throw new AppError("NOT_FOUND", 404, "assistant.notFound");
  }
}

function toolSummary(tool: McpTool) {
  return { name: tool.name, description: tool.description, readOnly: tool.annotations?.readOnlyHint,
    excludedFormats: [...excludedMcpFormats(tool)] };
}

function summary(row: ServerRow): McpServer {
  return { id: row.id, name: row.name, url: row.url, configured: row.encryptedHeaders !== null,
    revision: row.updatedAt.getTime(), tools: row.catalog.map(toolSummary) };
}

export function listMcpServers(actor: Actor) {
  return getDb().select().from(servers).where(eq(servers.ownerId, actor.userId)).orderBy(servers.name).all().map(summary);
}

function headers(encrypted: string | null): Record<string, string> | undefined {
  return encrypted === null ? undefined : JSON.parse(decryptSecret(encrypted));
}

async function discover({ url, auth }: McpFields, actor: Actor, previous?: ServerRow) {
  const started = Date.now();
  try {
    const values = auth === undefined && previous?.url === url ? headers(previous.encryptedHeaders)
      : !auth ? undefined : "token" in auth ? { Authorization: `Bearer ${auth.token}` }
      : Object.fromEntries(auth.headers.map(({ name, value }) => [name, value]));
    return { catalog: await discoverMcp({ url, headers: values }), values };
  } catch (error) {
    logger[error instanceof AppError ? "error" : "warn"]({
      phase: "discovery", userId: actor.userId, serverId: previous?.id, durationMs: Math.max(0, Date.now() - started),
      ...errorLogFields(error), ...mcpFailure(error).codes,
    }, "MCP discovery failed");
    if (error instanceof AppError) throw error;
    throw new AppError("PROVIDER_ERROR", 502, "mcp.connection");
  }
}

export async function testMcpServer(input: McpFields & { id?: string }, actor: Actor) {
  const previous = input.id ? requireServer(input.id, actor) : undefined;
  return (await discover(input, actor, previous)).catalog.map(toolSummary);
}

/** Complete discovery before taking the write lock. A slow refresh cannot
 * overwrite a concurrent edit or bring a deleted service back to life. */
export async function saveMcpServer(input: McpFields | { id: string; fields?: McpFields }, actor: Actor) {
  const { previous, draft } = "id" in input
    ? { previous: requireServer(input.id, actor), draft: input.fields }
    : { previous: undefined, draft: input };
  const fields = previous ? draft ?? { name: previous.name, url: previous.url } : draft;
  const { name, url } = fields;
  const { catalog, values } = await discover(fields, actor, previous);
  const encryptedHeaders = values ? encryptSecret(JSON.stringify(values)) : null;
  try {
    return getDb().transaction((tx) => {
      const changes = { name, url, encryptedHeaders, catalog };
      if (!previous) {
        return summary(tx.insert(servers).values({ ...changes, id: newId(), ownerId: actor.userId }).returning().get());
      }
      const revision = previous.updatedAt.getTime();
      const updatedAt = new Date(Math.max(Date.now(), revision + 1));
      const row = tx.update(servers).set({ ...changes, updatedAt })
        .where(and(owned(previous.id, actor), eq(servers.updatedAt, previous.updatedAt))).returning().get();
      if (!row) throw stale();
      const next = new Map(catalog.map((tool) => [tool.name, tool]));
      const keep = previous.url !== url ? [] : previous.catalog.flatMap((tool) => {
        const current = next.get(tool.name);
        return current && (tool.annotations?.readOnlyHint !== true || current.annotations?.readOnlyHint === true)
          ? [tool.name] : [];
      });
      tx.delete(grants).where(and(eq(grants.ownerId, actor.userId), eq(grants.serverId, previous.id),
        notInArray(grants.toolName, keep))).run();
      return summary(row);
    }, { behavior: "immediate" });
  } catch (error) {
    if (error instanceof AppError) throw error;
    // Never log a Drizzle failure carrying private query parameters.
    throw new AppError("INTERNAL", 500, "unexpected");
  }
}

export function deleteMcpServer(id: string, actor: Actor) {
  if (!getDb().delete(servers).where(owned(id, actor)).run().changes) throw notFound();
}

export function listMcpGrants(assistantId: string, actor: Actor): McpGrants[] {
  const db = getDb();
  requireAssistant(db, assistantId, actor);
  const rows = db.select({ serverId: grants.serverId, name: grants.toolName }).from(grants)
    .where(bindings(assistantId, actor)).all();
  const entries = Map.groupBy(rows, (row) => row.serverId);
  return db.select({ serverId: servers.id, updatedAt: servers.updatedAt }).from(servers)
    .where(eq(servers.ownerId, actor.userId)).all().map(({ serverId, updatedAt }) => ({
      serverId, revision: updatedAt.getTime(), names: entries.get(serverId)?.map(({ name }) => name) ?? [],
    }));
}

export function setMcpGrants(assistantId: string, { serverId, revision, names }: McpGrants, actor: Actor) {
  getDb().transaction((tx) => {
    requireAssistant(tx, assistantId, actor);
    const row = requireServer(serverId, actor, tx);
    const available = new Set(row.catalog.map(({ name }) => name));
    if (row.updatedAt.getTime() !== revision || names.some((name) => !available.has(name))) throw stale();
    tx.delete(grants).where(and(bindings(assistantId, actor), eq(grants.serverId, serverId), notInArray(grants.toolName, names))).run();
    if (names.length) {
      tx.insert(grants).values(names.map((toolName) => ({
        id: newId(), ownerId: actor.userId, assistantId, serverId, toolName,
      }))).onConflictDoNothing().run();
    }
  }, { behavior: "immediate" });
}

export function enabledMcpGrants(db: DbExecutor, assistantId: string, actor: Actor) {
  return db.select({ id: grants.id }).from(grants).where(bindings(assistantId, actor)).all().map(({ id }) => id);
}

/** Read each local catalog only once, not once per grant. Never decrypt on a greeting. */
export function mcpCandidates(assistantId: string, allowed: readonly string[], actor: Actor, readOnly: boolean): McpCandidate[] {
  const db = getDb();
  const ids = new Set(allowed);
  const selected = db.select().from(grants).where(bindings(assistantId, actor)).all().filter(({ id }) => ids.has(id));
  const grouped = Map.groupBy(selected, (row) => row.serverId);
  return db.select({ id: servers.id, name: servers.name, catalog: servers.catalog }).from(servers)
    .where(and(eq(servers.ownerId, actor.userId), inArray(servers.id, [...grouped.keys()]))).all().flatMap((row) => {
      const enabled = new Map(grouped.get(row.id)?.map((item) => [item.toolName, item.id]));
      return row.catalog.flatMap((tool) => {
        const grantId = enabled.get(tool.name);
        if (!grantId || (readOnly && tool.annotations?.readOnlyHint !== true)) return [];
        return [{ serverId: row.id, serviceName: row.name, tool, grantId }];
      });
    });
}

/** A refresh revokes every downgraded read-only grant in the same transaction.
 * Check again after initialization: it can span a delete or permission change. */
export function mcpGranted(assistantId: string, entry: McpCandidate, actor: Actor) {
  return !!getDb().select({ id: grants.id }).from(grants).where(and(bindings(assistantId, actor),
    eq(grants.id, entry.grantId), eq(grants.serverId, entry.serverId), eq(grants.toolName, entry.tool.name))).get();
}

export function mcpConnection(id: string, actor: Actor) {
  const row = getDb().select({ url: servers.url, encrypted: servers.encryptedHeaders }).from(servers)
    .where(owned(id, actor)).get();
  if (!row) throw notFound();
  return { url: row.url, headers: headers(row.encrypted) };
}
