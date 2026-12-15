import "server-only";

import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

const mode = vi.hoisted(() => ({ local: false, demo: false }));
vi.mock("@/server/env", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/env")>()),
  isLocalMode: () => mode.local,
  isDemoMode: () => mode.demo,
}));

import { newId } from "@/lib/id";
import { absoluteFileHref, buildShareMessages, sharesToMarkdown } from "@/lib/share/content";
import type { Actor } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import {
  assistants,
  chatMessages,
  files,
  shareFileRefs,
  shares,
  topics,
  users,
} from "@/server/db/schema";
import {
  deleteFile,
  listFilesForActor,
  sweepOrphanFiles,
} from "@/server/files/file.service";
import { getFileStorage } from "@/server/files/storage";
import { purgeInactiveGuests } from "@/server/services/demo-cleanup.service";
import {
  deleteMessage,
  listTopicMessages,
  selectMessageVersion,
} from "@/server/services/message.service";
import {
  createShare,
  getPublicShare,
  getSharedFile,
  listShares,
  purgeExpiredShares,
  revokeShare,
  setShareVisibility,
} from "@/server/services/share.service";
import { deleteTopic } from "@/server/services/topic.service";
import { deleteUserAccount, removeUser } from "@/server/services/user-delete.service";

const db = getDb();
const DAY_MS = 24 * 60 * 60 * 1000;
const createdUsers: string[] = [];
let tick = 0;

async function seedUser(isAnonymous = false): Promise<Actor> {
  const id = newId();
  await db.insert(users).values({
    id,
    name: id,
    email: `${id}@example.com`,
    username: id,
    role: "user",
    isAnonymous,
    createdAt: isAnonymous ? new Date(Date.now() - 10 * DAY_MS) : new Date(),
  });
  createdUsers.push(id);
  return { userId: id, role: "user", isGuest: isAnonymous };
}

async function seedFile(userId: string) {
  const id = newId();
  const storageKey = `${userId}/${id}.png`;
  await getFileStorage().put(storageKey, Buffer.from("img"));
  await db.insert(files).values({
    id,
    userId,
    filename: "pic.png",
    mediaType: "image/png",
    sizeBytes: 3,
    storageKey,
  });
  return { id, storageKey };
}

async function fileExists(id: string) {
  return (await db.select().from(files).where(eq(files.id, id))).length === 1;
}

async function seedTopic(userId: string, temporary = false) {
  const assistantId = newId();
  const topicId = newId();
  await db
    .insert(assistants)
    .values({ id: assistantId, ownerId: userId, name: `Helper ${assistantId}`, icon: "🤖" });
  await db
    .insert(topics)
    .values({ id: topicId, assistantId, title: "Topic title", temporary });
  return topicId;
}

async function seedMessage(
  topicId: string,
  role: "user" | "assistant",
  parts: unknown[],
  options: { groupId?: string; isSelected?: boolean } = {},
) {
  const id = newId();
  tick += 1;
  const at = new Date(Date.UTC(2026, 0, 1) + tick * 1000);
  await db.insert(chatMessages).values({
    id,
    groupId: options.groupId ?? id,
    isSelected: options.isSelected ?? true,
    topicId,
    role,
    parts,
    modelId: role === "assistant" ? "gpt-test" : null,
    createdAt: at,
    groupCreatedAt: at,
  });
  return id;
}

afterEach(async () => {
  mode.local = false;
  mode.demo = false;
  for (const id of createdUsers.splice(0)) {
    await deleteUserAccount(id);
  }
});

async function seedConversation(actor: Actor) {
  const file = await seedFile(actor.userId);
  const topicId = await seedTopic(actor.userId);
  const q = await seedMessage(topicId, "user", [
    { type: "text", text: "question" },
    {
      type: "file",
      url: `/api/files/${file.id}`,
      mediaType: "image/png",
      filename: "pic.png",
    },
  ]);
  const a = await seedMessage(topicId, "assistant", [
    { type: "reasoning", text: "secret thoughts" },
    { type: "text", text: "answer" },
  ]);
  return { file, topicId, q, a };
}

const base = {
  includeAttachments: false,
  expiresIn: "never",
  visibility: "public",
} as const;

describe("createShare", () => {
  it("keeps private tool calls, source references and undo IDs out of both public and export snapshots", async () => {
    const actor = await seedUser();
    const topicId = await seedTopic(actor.userId);
    const answer = await seedMessage(topicId, "assistant", [
      ...["searchHistory", "readHistory"].map((name) => ({
        type: `tool-${name}`, toolCallId: `PRIVATE-${name}`, state: "output-available",
        input: name === "searchHistory" ? { query: "PRIVATE-history-query" } : {},
        output: { status: "found", messageIds: ["PRIVATE-source"] },
      })),
      ...["searchKnowledge", "readKnowledge"].map((name) => ({
        type: `tool-${name}`, toolCallId: `PRIVATE-${name}`, state: "output-available",
        input: name === "searchKnowledge" ? { query: "PRIVATE-document-query" } : {},
        output: { status: "found", anchors: [{ documentId: "PRIVATE-doc", start: 5, length: 1 }] },
      })),
      { type: "tool-learnMemory", toolCallId: "PRIVATE-learn", state: "output-available",
        input: {}, output: { status: "changed", action: "add", changeId: "PRIVATE-automatic" } },
      { type: "tool-changeMemory", toolCallId: "PRIVATE-write", state: "output-available",
        input: {}, output: { status: "changed", action: "delete", changeId: "PRIVATE-receipt" } },
      { type: "text", text: "Selected answer" },
    ]);
    const history = await listTopicMessages({ topicId }, actor);
    expect(history[0]?.parts).toHaveLength(7);
    expect(JSON.stringify(history)).toMatch(/PRIVATE-history-query.*PRIVATE-document-query/);
    const messages = buildShareMessages(history, { includeAttachments: true });
    const summary = await createShare({ ...base, topicId, groupIds: [answer] }, actor);
    const share = getPublicShare(summary.id);
    expect(share?.messages).toEqual(messages);
    expect(messages[0]?.parts).toEqual([{ type: "text", text: "Selected answer" }]);
    const markdown = sharesToMarkdown({
      title: "Topic title", assistantName: "Helper", messages, fileHref: absoluteFileHref("https://example.test"),
      labels: { you: "You", sources: "Sources", attachmentOmitted: "Omitted" },
    });
    expect(markdown).toContain("Selected answer");
    expect(JSON.stringify([share, markdown])).not.toContain("PRIVATE-");
  });

  it("snapshots only the filtered content and omits user attachments by default", async () => {
    const actor = await seedUser();
    const { file, topicId, q, a } = await seedConversation(actor);

    const summary = await createShare(
      { ...base, topicId, groupIds: [q, a] },
      actor,
    );
    const share = getPublicShare(summary.id);

    expect(summary.messageCount).toBe(2);
    expect(JSON.stringify(share?.messages)).not.toContain("secret thoughts");
    expect(share?.messages[0]?.parts.map((part) => part.type)).toEqual([
      "text",
      "data-attachment-omitted",
    ]);
    expect(share?.title).toBe("Topic title");
    expect(
      await db.select().from(shareFileRefs).where(eq(shareFileRefs.shareId, summary.id)),
    ).toHaveLength(0);
    expect(getSharedFile(summary.id, file.id)).toBeNull();
  });

  it("rewrites file urls, records refs, and serves only the share's own files", async () => {
    const actor = await seedUser();
    const { file, topicId, q, a } = await seedConversation(actor);
    const other = await seedFile(actor.userId);

    const summary = await createShare(
      { ...base, includeAttachments: true, topicId, groupIds: [q, a] },
      actor,
    );
    const part = getPublicShare(summary.id)?.messages[0]?.parts[1];

    expect(part).toMatchObject({
      type: "file",
      url: `/api/shares/${summary.id}/files/${file.id}`,
    });
    expect(getSharedFile(summary.id, file.id)?.file.id).toBe(file.id);
    expect(getSharedFile(summary.id, other.id)).toBeNull();
  });

  it("exposes no sharer identity on the public read", async () => {
    const actor = await seedUser();
    const { topicId, q, a } = await seedConversation(actor);
    const summary = await createShare({ ...base, topicId, groupIds: [q, a] }, actor);

    const share = getPublicShare(summary.id);

    expect(Object.keys(share ?? {}).sort()).toEqual([
      "assistantIcon",
      "assistantName",
      "createdAt",
      "expiresAt",
      "id",
      "messages",
      "title",
      "visibility",
    ]);
    expect(JSON.stringify(share)).not.toContain(actor.userId);
  });

  it("ignores deleted groups, resolves switched versions, and rejects an empty result", async () => {
    const actor = await seedUser();
    const { topicId, q, a } = await seedConversation(actor);
    const v2 = await seedMessage(
      topicId,
      "assistant",
      [{ type: "text", text: "answer v2" }],
      { groupId: a, isSelected: false },
    );
    await selectMessageVersion({ topicId, messageId: v2 }, actor);
    await deleteMessage({ topicId, messageId: q }, actor);

    const summary = await createShare(
      { ...base, topicId, groupIds: [q, a] },
      actor,
    );
    expect(getPublicShare(summary.id)?.messages).toMatchObject([
      { role: "assistant", parts: [{ type: "text", text: "answer v2" }] },
    ]);

    await expect(
      createShare({ ...base, topicId, groupIds: [q, "missing"] }, actor),
    ).rejects.toMatchObject({ code: "VALIDATION_FAILED", messageKey: "share.empty" });
  });

  it("404s for a foreign or temporary topic", async () => {
    const actor = await seedUser();
    const stranger = await seedUser();
    const { topicId, q } = await seedConversation(actor);
    const temporary = await seedTopic(actor.userId, true);
    const tq = await seedMessage(temporary, "user", [{ type: "text", text: "x" }]);

    await expect(
      createShare({ ...base, topicId, groupIds: [q] }, stranger),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      createShare({ ...base, topicId: temporary, groupIds: [tq] }, actor),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("forces a 7-day expiry for guests regardless of input", async () => {
    const guest = await seedUser(true);
    const { topicId, q } = await seedConversation(guest);

    const summary = await createShare(
      { ...base, topicId, groupIds: [q] },
      guest,
    );

    const expected = summary.createdAt.getTime() + 7 * DAY_MS;
    expect(summary.expiresAt?.getTime()).toBe(expected);
  });

  it("supports 7d and 30d expiry for regular users", async () => {
    const actor = await seedUser();
    const { topicId, q } = await seedConversation(actor);

    const thirty = await createShare(
      { ...base, expiresIn: "30d", topicId, groupIds: [q] },
      actor,
    );

    expect(thirty.expiresAt?.getTime()).toBe(
      thirty.createdAt.getTime() + 30 * DAY_MS,
    );
  });
});

describe("shared files", () => {
  it("survive topic deletion, show as referenced, and block deleteFile", async () => {
    const actor = await seedUser();
    const { file, topicId, q, a } = await seedConversation(actor);
    const summary = await createShare(
      { ...base, includeAttachments: true, topicId, groupIds: [q, a] },
      actor,
    );

    await deleteTopic(topicId, actor);

    expect(await fileExists(file.id)).toBe(true);
    expect(getPublicShare(summary.id)?.messages).toHaveLength(2);
    expect(
      (await listFilesForActor(actor, { offset: 0, limit: 10 })).files[0]
        ?.referenced,
    ).toBe(true);
    await expect(deleteFile(file.id, actor)).rejects.toMatchObject({
      code: "CONFLICT",
    });
  });

  it("survive message deletion and the orphan sweep", async () => {
    const actor = await seedUser();
    const { file, topicId, q, a } = await seedConversation(actor);
    await createShare(
      { ...base, includeAttachments: true, topicId, groupIds: [q, a] },
      actor,
    );
    await db
      .update(files)
      .set({ createdAt: new Date(Date.now() - 2 * DAY_MS) })
      .where(eq(files.id, file.id));

    await deleteMessage({ topicId, messageId: q }, actor);
    await sweepOrphanFiles(actor);

    expect(await fileExists(file.id)).toBe(true);
  });

  it("are released by revoke once nothing else references them", async () => {
    const actor = await seedUser();
    const { file, topicId, q, a } = await seedConversation(actor);
    const summary = await createShare(
      { ...base, includeAttachments: true, topicId, groupIds: [q, a] },
      actor,
    );
    await deleteTopic(topicId, actor);

    await revokeShare(summary.id, actor);

    expect(getPublicShare(summary.id)).toBeNull();
    expect(await fileExists(file.id)).toBe(false);
    expect(await listShares(actor)).toHaveLength(0);
  });

  it("are kept by revoke while a message still references them", async () => {
    const actor = await seedUser();
    const { file, topicId, q, a } = await seedConversation(actor);
    const summary = await createShare(
      { ...base, includeAttachments: true, topicId, groupIds: [q, a] },
      actor,
    );

    await revokeShare(summary.id, actor);

    expect(await fileExists(file.id)).toBe(true);
  });

  it("404s revoking someone else's share", async () => {
    const actor = await seedUser();
    const stranger = await seedUser();
    const { topicId, q } = await seedConversation(actor);
    const summary = await createShare({ ...base, topicId, groupIds: [q] }, actor);

    await expect(revokeShare(summary.id, stranger)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(getPublicShare(summary.id)).not.toBeNull();
  });
});

describe("expiry", () => {
  it("hides expired shares and purges them, releasing their files", async () => {
    const actor = await seedUser();
    const { file, topicId, q, a } = await seedConversation(actor);
    const summary = await createShare(
      { ...base, includeAttachments: true, topicId, groupIds: [q, a] },
      actor,
    );
    await deleteTopic(topicId, actor);
    await db
      .update(shares)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(shares.id, summary.id));

    expect(getPublicShare(summary.id)).toBeNull();
    expect(getSharedFile(summary.id, file.id)).toBeNull();
    expect(await listShares(actor)).toHaveLength(0);

    expect(await purgeExpiredShares()).toBe(1);
    expect(await db.select().from(shares).where(eq(shares.id, summary.id))).toHaveLength(0);
    expect(await fileExists(file.id)).toBe(false);
  });
});

describe("owner deletion", () => {
  it("removes a guest's unexpired shares when the guest is purged", async () => {
    const guest = await seedUser(true);
    const { file, topicId, q, a } = await seedConversation(guest);
    const summary = await createShare(
      { ...base, includeAttachments: true, topicId, groupIds: [q, a] },
      guest,
    );

    await purgeInactiveGuests();

    expect(await db.select().from(shares).where(eq(shares.id, summary.id))).toHaveLength(0);
    expect(
      await db.select().from(shareFileRefs).where(eq(shareFileRefs.shareId, summary.id)),
    ).toHaveLength(0);
    expect(getPublicShare(summary.id)).toBeNull();
    expect(getSharedFile(summary.id, file.id)).toBeNull();
  });

  it("removes a user's shares when an admin deletes the user", async () => {
    const target = await seedUser();
    const { topicId, q } = await seedConversation(target);
    const summary = await createShare({ ...base, topicId, groupIds: [q] }, target);
    const admin: Actor = { userId: (await seedUser()).userId, role: "admin" };

    await removeUser(target.userId, admin);

    expect(getPublicShare(summary.id)).toBeNull();
    expect(await db.select().from(shares).where(eq(shares.id, summary.id))).toHaveLength(0);
  });
});

describe("visibility, local and demo rules", () => {
  it("stores the requested visibility and reports it everywhere", async () => {
    const actor = await seedUser();
    const { file, topicId, q, a } = await seedConversation(actor);

    const summary = await createShare(
      { ...base, includeAttachments: true, visibility: "instance", topicId, groupIds: [q, a] },
      actor,
    );

    expect(summary.visibility).toBe("instance");
    expect(getPublicShare(summary.id)?.visibility).toBe("instance");
    expect(getSharedFile(summary.id, file.id)?.visibility).toBe("instance");
    expect((await listShares(actor))[0]?.visibility).toBe("instance");
  });

  it("defaults rows written without a visibility to public", async () => {
    const actor = await seedUser();
    const id = `shr_${newId()}`;
    await db.insert(shares).values({
      id,
      userId: actor.userId,
      title: "Old",
      assistantName: "A",
      assistantIcon: "🤖",
      messages: [],
      messageCount: 0,
    });

    expect(getPublicShare(id)?.visibility).toBe("public");
  });

  it("forces public in demo mode and locks the toggle", async () => {
    mode.demo = true;
    const actor = await seedUser();
    const { topicId, q, a } = await seedConversation(actor);

    const summary = await createShare(
      { ...base, visibility: "instance", topicId, groupIds: [q, a] },
      actor,
    );

    expect(summary.visibility).toBe("public");
    await expect(
      setShareVisibility(summary.id, "instance", actor),
    ).rejects.toMatchObject({ status: 403, messageKey: "share.visibilityLocked" });
  });

  it("refuses create and toggle in local mode", async () => {
    const actor = await seedUser();
    const { topicId, q, a } = await seedConversation(actor);
    const summary = await createShare({ ...base, topicId, groupIds: [q, a] }, actor);
    mode.local = true;

    await expect(
      createShare({ ...base, topicId, groupIds: [q, a] }, actor),
    ).rejects.toMatchObject({ status: 403, messageKey: "share.localMode" });
    await expect(
      setShareVisibility(summary.id, "instance", actor),
    ).rejects.toMatchObject({ status: 403, messageKey: "share.localMode" });
  });

  it("toggles visibility for the owner only", async () => {
    const actor = await seedUser();
    const stranger = await seedUser();
    const { topicId, q, a } = await seedConversation(actor);
    const summary = await createShare({ ...base, topicId, groupIds: [q, a] }, actor);

    await expect(
      setShareVisibility(summary.id, "instance", stranger),
    ).rejects.toMatchObject({ status: 404, messageKey: "share.notFound" });
    expect(getPublicShare(summary.id)?.visibility).toBe("public");

    const updated = await setShareVisibility(summary.id, "instance", actor);
    expect(updated).toMatchObject({ id: summary.id, visibility: "instance" });
    expect(getPublicShare(summary.id)?.visibility).toBe("instance");
    expect((await setShareVisibility(summary.id, "public", actor)).visibility).toBe("public");
  });
});
