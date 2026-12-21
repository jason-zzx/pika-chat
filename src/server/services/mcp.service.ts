import "server-only";

import { aborted } from "node:util";

import { and, eq, inArray, notInArray } from "drizzle-orm";

import { newId } from "@/lib/id";
import type { McpFields, McpGrants, McpServer } from "@/lib/schemas/mcp";
import { errorLogFields } from "@/server/ai/diagnostics";
import { connectMcp, discoverMcp, excludedMcpFormats, mcpFailure, type McpConnection, type McpTool } from "@/server/ai/mcp-client";
import type { McpCandidate } from "@/server/ai/mcp-tools";
import type { Actor } from "@/server/auth/actor";
import { decryptSecret, encryptSecret } from "@/server/crypto";
import { getDb, type DbExecutor } from "@/server/db/client";
import { assistants, assistantMcpTools as grants, mcpServers as servers } from "@/server/db/schema";
import { AppError } from "@/server/errors";
import { logger } from "@/server/logger";
import { bearerChallenge, issueOAuthTokens, readOAuth, reauthorize, type OAuthCredentials } from "./mcp-oauth";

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

export function mcpOAuthTarget(input: { id?: string; revision?: number }, actor: Actor) {
  if (!input.id) return;
  const row = requireServer(input.id, actor);
  if (row.updatedAt.getTime() !== input.revision) throw stale();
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
  return { id: row.id, name: row.name, url: row.url, configured: row.encryptedHeaders !== null || row.encryptedOAuth !== null,
    ...(row.oauthStatus && { oauthStatus: row.oauthStatus }), revision: row.updatedAt.getTime(), tools: row.catalog.map(toolSummary) };
}

export function listMcpServers(actor: Actor) {
  return getDb().select().from(servers).where(eq(servers.ownerId, actor.userId)).orderBy(servers.name).all().map(summary);
}

async function discover({ url, auth }: McpFields, actor: Actor, previous?: ServerRow, oauth?: OAuthCredentials) {
  const started = Date.now();
  let challenged = false;
  try {
    if (oauth) {
      const catalog = await discoverMcp({ url, headers: { Authorization: `Bearer ${oauth.tokens.access_token}` } });
      return { catalog, credentials: { encryptedHeaders: null, encryptedOAuth: encryptSecret(JSON.stringify(oauth)), oauthStatus: "connected" as const } };
    }
    const reuse = auth === undefined && previous?.url === url;
    if (reuse && previous.encryptedOAuth) {
      // A catalog-only edit must not write back a superseded refresh token.
      return { catalog: await discoverMcp(mcpConnection(previous.id, actor)), credentials: {} };
    }
    const encrypted = reuse ? previous.encryptedHeaders : null;
    const values: Record<string, string> | undefined = encrypted ? JSON.parse(decryptSecret(encrypted))
      : !auth ? undefined : "token" in auth ? { Authorization: `Bearer ${auth.token}` }
      : Object.fromEntries(auth.headers.map(({ name, value }) => [name, value]));
    const catalog = await discoverMcp({ url, headers: values, onUnauthorized: values ? undefined : (header) => {
      challenged = !!bearerChallenge(header);
    } });
    const encryptedHeaders = values ? encrypted ?? encryptSecret(JSON.stringify(values)) : null;
    return { catalog, credentials: { encryptedHeaders, encryptedOAuth: null, oauthStatus: null } };
  } catch (error) {
    if (challenged) throw new AppError("MCP_OAUTH_CHALLENGE", 422, "mcp.oauthChallenge");
    logger[error instanceof AppError && error.code === "INTERNAL" ? "error" : "warn"]({
      phase: "discovery", userId: actor.userId, serverId: previous?.id, durationMs: Math.max(0, Date.now() - started),
      ...errorLogFields(error), ...mcpFailure(error).codes,
    }, "MCP discovery failed");
    if (error instanceof AppError) throw error;
    throw new AppError("PROVIDER_ERROR", 502, oauth ? "mcp.oauthTools" : "mcp.connection");
  }
}

export async function testMcpServer(input: McpFields & { id?: string }, actor: Actor) {
  const previous = input.id ? requireServer(input.id, actor) : undefined;
  return (await discover(input, actor, previous)).catalog.map(toolSummary);
}

/** Complete discovery before taking the write lock. A slow refresh cannot
 * overwrite a concurrent edit or bring a deleted service back to life. */
export async function saveMcpServer(input: McpFields | { id: string; fields?: McpFields } |
  { id?: string; revision?: number; fields: McpFields; oauth: OAuthCredentials }, actor: Actor) {
  const { previous, draft, oauth } = "oauth" in input
    ? { previous: mcpOAuthTarget(input, actor), draft: input.fields, oauth: input.oauth }
    : "id" in input
      ? { previous: requireServer(input.id, actor), draft: input.fields }
      : { previous: undefined, draft: input };
  const fields = previous ? draft ?? { name: previous.name, url: previous.url } : draft;
  const { name, url } = fields;
  const { catalog, credentials } = await discover(fields, actor, previous, oauth);
  try {
    return getDb().transaction((tx) => {
      const changes = { name, url, ...credentials, catalog };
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

type Renewal = { encrypted: string; task: Promise<void> };
const shared = globalThis as { mcpRenewals?: Map<string, Renewal> };
const renewals = shared.mcpRenewals ??= new Map<string, Renewal>();

/** A refresh may outlive its caller, a reauthorization or even the server.
 * Only its own credential generation can change; catalog revisions stay put. */
async function refreshOAuth(id: string, actor: Actor, url: string, encrypted: string, current: OAuthCredentials) {
  const condition = and(owned(id, actor), eq(servers.encryptedOAuth, encrypted), eq(servers.oauthStatus, "connected"));
  try {
    const next = await issueOAuthTokens(url, current);
    getDb().update(servers).set({ encryptedOAuth: encryptSecret(JSON.stringify(next)) }).where(condition).run();
  } catch (error) {
    if (!(error instanceof AppError && error.code === "MCP_REAUTHORIZE")) throw error;
    getDb().update(servers).set({ oauthStatus: "reauthorize" }).where(condition).run();
  }
}

export function mcpConnection(id: string, actor: Actor): McpConnection {
  const row = getDb().select({ url: servers.url, headers: servers.encryptedHeaders, encrypted: servers.encryptedOAuth }).from(servers)
    .where(owned(id, actor)).get();
  if (!row) throw notFound();
  const { url } = row;
  if (!row.encrypted) return { url, headers: row.headers === null ? undefined : JSON.parse(decryptSecret(row.headers)) };

  function latest() {
    const current = getDb().select({ url: servers.url, encrypted: servers.encryptedOAuth, status: servers.oauthStatus })
      .from(servers).where(owned(id, actor)).get();
    if (!current) throw notFound();
    if (!current.encrypted || current.url !== url) throw stale();
    if (current.status === "reauthorize") throw reauthorize();
    return { encrypted: current.encrypted, credentials: readOAuth(current.encrypted) };
  }

  return async (signal) => {
    async function renew({ encrypted, credentials }: ReturnType<typeof latest>, retry = false) {
      signal.throwIfAborted();
      if (retry || !credentials.tokens.refresh_token) {
        getDb().update(servers).set({ oauthStatus: "reauthorize" })
          .where(and(owned(id, actor), eq(servers.encryptedOAuth, encrypted))).run();
        return latest();
      }
      let pending = renewals.get(id);
      if (pending?.encrypted !== encrypted) {
        const task = refreshOAuth(id, actor, url, encrypted, credentials).finally(() => {
          if (renewals.get(id)?.task === task) renewals.delete(id);
        });
        pending = { encrypted, task };
        renewals.set(id, pending);
      }
      // Stopping one turn must not cancel another topic's rotating refresh.
      await Promise.race([pending.task, aborted(signal, pending.task)]);
      signal.throwIfAborted();
      return latest();
    }

    let current = latest();
    const { expiresAt, tokens } = current.credentials;
    if (expiresAt !== undefined && expiresAt <= Date.now() + (tokens.refresh_token ? 30_000 : 0)) {
      current = await renew(current);
    }
    for (let attempt = 0; ; attempt++) {
      let rejected = false;
      try {
        return await connectMcp({ url, headers: { Authorization: `Bearer ${current.credentials.tokens.access_token}` },
          onUnauthorized: () => { rejected = true; } }, signal);
      } catch (error) {
        if (!rejected || signal.aborted) throw error;
        const next = latest();
        current = next.encrypted !== current.encrypted ? next : await renew(current, attempt > 0);
        if (attempt > 0) throw error;
      }
    }
  };
}
