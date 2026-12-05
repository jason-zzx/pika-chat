import "server-only";

import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";

import { newId } from "@/lib/id";
import type { ConversationFile } from "@/lib/schemas/conversation-file";
import type { Actor } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import {
  assistants,
  chatMessages,
  demoUsageCounters,
  files,
  messageFileRefs,
  topics,
  users,
} from "@/server/db/schema";
import { getEnv } from "@/server/env";
import { getFileStorage } from "@/server/files/storage";
import {
  forkShare,
  importConversation,
} from "@/server/services/conversation-import.service";
import { consumeDemoQuota } from "@/server/services/demo-usage.service";
import { listTopicMessages } from "@/server/services/message.service";
import { createShare, revokeShare } from "@/server/services/share.service";
import { deleteTopic } from "@/server/services/topic.service";
import { deleteUserAccount } from "@/server/services/user-delete.service";

const db = getDb();
const MB = 1024 * 1024;
const createdUsers: string[] = [];
let tick = 0;

async function seedUser(options: { guest?: boolean; quota?: number } = {}) {
  const id = newId();
  await db.insert(users).values({
    id,
    name: id,
    email: `${id}@example.com`,
    username: id,
    role: "user",
    isAnonymous: options.guest ?? false,
    fileQuotaBytes: options.quota,
  });
  createdUsers.push(id);
  const actor: Actor = { userId: id, role: "user", isGuest: options.guest };
  return actor;
}

async function seedAssistant(userId: string) {
  const id = newId();
  await db.insert(assistants).values({ id, ownerId: userId, name: `Helper ${id}`, icon: "🤖" });
  return id;
}

async function seedFile(userId: string, bytes = Buffer.from("img")) {
  const id = newId();
  const storageKey = `${userId}/${id}.png`;
  await getFileStorage().put(storageKey, bytes);
  await db.insert(files).values({
    id,
    userId,
    filename: "pic.png",
    mediaType: "image/png",
    sizeBytes: bytes.byteLength,
    storageKey,
  });
  return id;
}

async function seedMessage(
  topicId: string,
  role: "user" | "assistant",
  parts: unknown[],
  groupId?: string,
  isSelected = true,
) {
  const id = newId();
  tick += 1;
  const at = new Date(Date.UTC(2026, 0, 1) + tick * 1000);
  await db.insert(chatMessages).values({
    id,
    groupId: groupId ?? id,
    isSelected,
    topicId,
    role,
    parts,
    modelId: role === "assistant" ? "gpt-test" : null,
    createdAt: at,
    groupCreatedAt: at,
  });
  return id;
}

async function ownedFileCount(userId: string) {
  return (await db.select().from(files).where(eq(files.userId, userId))).length;
}

async function topicCount(userId: string) {
  return (
    await db
      .select({ id: topics.id })
      .from(topics)
      .innerJoin(assistants, eq(assistants.id, topics.assistantId))
      .where(eq(assistants.ownerId, userId))
  ).length;
}

// Source topic: user (text + image + quote of a regenerated answer's group),
// answer v1 (deselected) / v2 (selected, with a generated image).
async function seedSharedConversation(owner: Actor, includeAttachments: boolean) {
  const userFile = await seedFile(owner.userId);
  const generated = await seedFile(owner.userId);
  const assistantId = await seedAssistant(owner.userId);
  const topicId = newId();
  await db.insert(topics).values({ id: topicId, assistantId, title: "Source" });
  const answerGroup = newId();
  const q1 = await seedMessage(topicId, "user", [
    { type: "text", text: "first" },
    { type: "file", url: `/api/files/${userFile}`, mediaType: "image/png", filename: "pic.png" },
  ]);
  await seedMessage(topicId, "assistant", [{ type: "text", text: "old" }], answerGroup, false);
  const a = await seedMessage(
    topicId,
    "assistant",
    [
      { type: "text", text: "answer" },
      { type: "file", url: `/api/files/${generated}`, mediaType: "image/png", filename: "gen.png" },
    ],
    answerGroup,
  );
  const q2 = await seedMessage(topicId, "user", [
    { type: "data-quote", data: { messageKey: answerGroup, text: "answer", offset: 0 } },
    { type: "text", text: "follow up" },
  ]);
  const share = await createShare(
    {
      topicId,
      groupIds: [q1, answerGroup, q2],
      includeAttachments,
      expiresIn: "never",
      visibility: "public",
    },
    owner,
  );
  void a;
  return { share, topicId, userFile, generated };
}

afterEach(async () => {
  for (const id of createdUsers.splice(0)) {
    await deleteUserAccount(id);
  }
});

describe("forkShare", () => {
  it("copies messages and files to the forker and survives the source going away", async () => {
    const owner = await seedUser();
    const forker = await seedUser();
    const target = await seedAssistant(forker.userId);
    const { share, topicId } = await seedSharedConversation(owner, true);

    const written = await forkShare(share.id, target, forker, new Headers());

    expect(written.assistantId).toBe(target);
    const messages = await listTopicMessages({ topicId: written.topicId }, forker);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(messages[1]?.metadata?.modelId).toBe("gpt-test");
    const quote = messages[2]?.parts[0];
    expect(quote).toMatchObject({
      type: "data-quote",
      data: { messageKey: messages[1]?.id },
    });

    const mine = await db.select().from(files).where(eq(files.userId, forker.userId));
    expect(mine).toHaveLength(2);
    const urls = messages.flatMap((m) =>
      m.parts.flatMap((p) => (p.type === "file" ? [p.url] : [])),
    );
    expect(urls.every((url) => mine.some((f) => url === `/api/files/${f.id}`))).toBe(true);
    const refs = await db.select().from(messageFileRefs);
    expect(mine.every((f) => refs.some((r) => r.fileId === f.id))).toBe(true);
    expect((await getFileStorage().get(mine[0]?.storageKey ?? "")).toString()).toBe("img");

    await revokeShare(share.id, owner);
    await deleteTopic(topicId, owner);
    const after = await db.select().from(files).where(eq(files.userId, forker.userId));
    expect(after).toHaveLength(2);
    await getFileStorage().get(after[0]?.storageKey ?? "");
  });

  it("lets the owner fork their own share, copying files again", async () => {
    const owner = await seedUser();
    const target = await seedAssistant(owner.userId);
    const { share } = await seedSharedConversation(owner, true);
    const before = await ownedFileCount(owner.userId);

    await forkShare(share.id, target, owner, new Headers());

    expect(await ownedFileCount(owner.userId)).toBe(before + 2);
  });

  it("keeps the omitted-attachment placeholder", async () => {
    const owner = await seedUser();
    const forker = await seedUser();
    const target = await seedAssistant(forker.userId);
    const { share } = await seedSharedConversation(owner, false);

    const written = await forkShare(share.id, target, forker, new Headers());
    const messages = await listTopicMessages({ topicId: written.topicId }, forker);

    expect(messages[0]?.parts.map((p) => p.type)).toEqual([
      "text",
      "data-attachment-omitted",
    ]);
  });

  it("rejects a missing share, a foreign assistant, and a revoked share", async () => {
    const owner = await seedUser();
    const forker = await seedUser();
    const target = await seedAssistant(forker.userId);
    const foreign = await seedAssistant(owner.userId);
    const { share } = await seedSharedConversation(owner, true);

    await expect(forkShare("shr_missing", target, forker, new Headers())).rejects.toMatchObject({ status: 404 });
    await expect(forkShare(share.id, foreign, forker, new Headers())).rejects.toMatchObject({ messageKey: "assistant.notFound" });
    await revokeShare(share.id, owner);
    await expect(forkShare(share.id, target, forker, new Headers())).rejects.toMatchObject({ messageKey: "share.notFound" });
    expect(await topicCount(forker.userId)).toBe(0);
  });

  it("writes nothing when the quota is exceeded, and a guest fork counts one upload", async () => {
    const owner = await seedUser();
    const guest = await seedUser({ guest: true });
    const target = await seedAssistant(guest.userId);
    const big = await seedFile(owner.userId, Buffer.alloc(21 * MB));
    const assistantId = await seedAssistant(owner.userId);
    const topicId = newId();
    await db.insert(topics).values({ id: topicId, assistantId, title: "Big" });
    const m = await seedMessage(topicId, "assistant", [
      { type: "file", url: `/api/files/${big}`, mediaType: "image/png", filename: "big.png" },
    ]);
    const share = await createShare(
      { topicId, groupIds: [m], includeAttachments: true, expiresIn: "never", visibility: "public" },
      owner,
    );

    await expect(forkShare(share.id, target, guest, new Headers())).rejects.toMatchObject({
      status: 413,
      messageKey: "file.quotaExceeded",
    });
    expect(await topicCount(guest.userId)).toBe(0);
    expect(await ownedFileCount(guest.userId)).toBe(0);

    const small = await seedSharedConversation(owner, true);
    await forkShare(small.share.id, target, guest, new Headers());
    expect(
      await db
        .select({ kind: demoUsageCounters.kind, count: demoUsageCounters.count })
        .from(demoUsageCounters)
        .where(eq(demoUsageCounters.subject, guest.userId)),
    ).toEqual([{ kind: "upload", count: 1 }]);
  });

  it("refuses a guest fork over the daily upload limit and writes nothing", async () => {
    const owner = await seedUser();
    const guest = await seedUser({ guest: true });
    const target = await seedAssistant(guest.userId);
    const { share } = await seedSharedConversation(owner, true);
    const limit = getEnv().DEMO_DAILY_UPLOADS;
    for (let used = 0; used < limit; used++) {
      consumeDemoQuota({ subject: guest.userId, kind: "upload", limit });
    }

    await expect(forkShare(share.id, target, guest, new Headers())).rejects.toMatchObject({
      status: 429,
      messageKey: "demo.uploadLimit",
    });
    expect(await topicCount(guest.userId)).toBe(0);
    expect(await ownedFileCount(guest.userId)).toBe(0);
  });
});

function conversation(parts: ConversationFile["messages"][number]["parts"][]): ConversationFile {
  return {
    format: "pika-chat.conversation",
    version: 1,
    title: "Imported",
    messages: parts.map((p, i) => ({
      id: `m${i}`,
      role: i % 2 === 0 ? "user" : "assistant",
      parts: p,
      metadata: i % 2 === 0 ? undefined : { modelId: "m-1" },
    })),
  };
}

const png = (bytes: Buffer, name = "a.png") =>
  new File([new Uint8Array(bytes)], `files/${name}`, { type: "image/png" });

describe("importConversation", () => {
  it("writes ordered single-version messages, remaps quotes and stores files", async () => {
    const actor = await seedUser();
    const target = await seedAssistant(actor.userId);
    const file = conversation([
      [
        { type: "file", url: "files/a.png", mediaType: "image/png", filename: "a.png" },
        { type: "text", text: "hi" },
      ],
      [{ type: "text", text: "yo" }],
      [
        { type: "data-quote", data: { messageKey: "m1", text: "yo", offset: 0 } },
        { type: "text", text: "again" },
      ],
    ]);

    const written = await importConversation(
      target,
      file,
      new Map([["files/a.png", png(Buffer.from("pixels"))]]),
      actor,
    );

    const messages = await listTopicMessages({ topicId: written.topicId }, actor);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(messages.every((m) => m.metadata?.versionCount === 1)).toBe(true);
    expect(messages[2]?.parts[0]).toMatchObject({
      data: { messageKey: messages[1]?.id },
    });
    const [row] = await db.select().from(files).where(eq(files.userId, actor.userId));
    expect(row?.sizeBytes).toBe(6);
    expect((await getFileStorage().get(row?.storageKey ?? "")).toString()).toBe("pixels");
    const [topic] = await db.select().from(topics).where(eq(topics.id, written.topicId));
    expect(topic?.title).toBe("Imported");
  });

  it("extracts imported documents after the write", async () => {
    const actor = await seedUser();
    const target = await seedAssistant(actor.userId);
    const file = conversation([
      [
        { type: "file", url: "files/n.txt", mediaType: "text/plain", filename: "n.txt" },
        { type: "text", text: "read this" },
      ],
    ]);

    await importConversation(
      target,
      file,
      new Map([["files/n.txt", new File(["hello notes"], "files/n.txt")]]),
      actor,
    );

    const [row] = await db.select().from(files).where(eq(files.userId, actor.userId));
    expect(row?.extractionStatus).toBe("ok");
    expect(row?.extractedText).toContain("hello notes");
  });

  it("names an unsupported user file and writes nothing", async () => {
    const actor = await seedUser();
    const target = await seedAssistant(actor.userId);
    const file = conversation([
      [{ type: "file", url: "files/x.exe", mediaType: "application/x-msdownload", filename: "x.exe" }],
    ]);

    await expect(
      importConversation(target, file, new Map([["files/x.exe", new File(["x"], "files/x.exe")]]), actor),
    ).rejects.toMatchObject({ messageKey: "import.fileUnsupported", params: { filename: "x.exe" } });
    expect(await topicCount(actor.userId)).toBe(0);
    expect(await ownedFileCount(actor.userId)).toBe(0);
  });

  it("rejects a user attachment over the per-file limit but accepts a large generated image", async () => {
    const actor = await seedUser();
    const target = await seedAssistant(actor.userId);
    const big = Buffer.alloc(21 * MB);
    const asUser = conversation([
      [{ type: "file", url: "files/a.png", mediaType: "image/png", filename: "a.png" }],
    ]);
    await expect(
      importConversation(target, asUser, new Map([["files/a.png", png(big)]]), actor),
    ).rejects.toMatchObject({ messageKey: "import.fileTooLarge", params: { filename: "a.png" } });
    expect(await ownedFileCount(actor.userId)).toBe(0);

    const asAssistant = conversation([
      [{ type: "text", text: "draw" }],
      [{ type: "file", url: "files/a.png", mediaType: "image/png", filename: "a.png" }],
    ]);
    await importConversation(target, asAssistant, new Map([["files/a.png", png(big)]]), actor);
    expect(await ownedFileCount(actor.userId)).toBe(1);
  });

  it("rejects a non-image generated file", async () => {
    const actor = await seedUser();
    const target = await seedAssistant(actor.userId);
    const file = conversation([
      [{ type: "text", text: "q" }],
      [{ type: "file", url: "files/n.txt", mediaType: "text/plain", filename: "n.txt" }],
    ]);
    await expect(
      importConversation(target, file, new Map([["files/n.txt", new File(["t"], "files/n.txt")]]), actor),
    ).rejects.toMatchObject({ messageKey: "import.fileUnsupported" });
  });

  it("rejects a referenced file that was not uploaded and writes nothing", async () => {
    const actor = await seedUser();
    const target = await seedAssistant(actor.userId);
    const file = conversation([
      [{ type: "file", url: "files/a.png", mediaType: "image/png", filename: "a.png" }],
    ]);
    await expect(
      importConversation(target, file, new Map([["files/b.png", png(Buffer.from("x"))]]), actor),
    ).rejects.toMatchObject({ messageKey: "import.invalidFile" });
    expect(await topicCount(actor.userId)).toBe(0);
    expect(await ownedFileCount(actor.userId)).toBe(0);
  });

  it("writes nothing when over quota, with no object left behind", async () => {
    const actor = await seedUser({ quota: 10 });
    const target = await seedAssistant(actor.userId);
    const file = conversation([
      [{ type: "file", url: "files/a.png", mediaType: "image/png", filename: "a.png" }],
    ]);
    await expect(
      importConversation(target, file, new Map([["files/a.png", png(Buffer.alloc(11))]]), actor),
    ).rejects.toMatchObject({ status: 413 });
    expect(await topicCount(actor.userId)).toBe(0);
    expect(await ownedFileCount(actor.userId)).toBe(0);
  });

  it("removes stored objects when the write fails after the puts", async () => {
    const actor = await seedUser();
    const target = await seedAssistant(actor.userId);
    const file = conversation([
      [{ type: "file", url: "files/a.png", mediaType: "image/png", filename: "a.png" }],
      [{ type: "text", text: "dup" }],
    ]);
    // Duplicate source ids map to one new id: the message insert violates the
    // primary key after the object was already stored.
    const first = file.messages[0];
    const second = file.messages[1];
    if (!first || !second) {
      throw new Error("fixture");
    }
    second.id = first.id;
    const storage = getFileStorage();
    const put = storage.put.bind(storage);
    const keys: string[] = [];
    storage.put = async (key, data) => {
      keys.push(key);
      await put(key, data);
    };

    try {
      await expect(
        importConversation(target, file, new Map([["files/a.png", png(Buffer.from("x"))]]), actor),
      ).rejects.toThrow();
    } finally {
      storage.put = put;
    }

    expect(keys).toHaveLength(1);
    await expect(storage.get(keys[0] ?? "")).rejects.toThrow();
    expect(await topicCount(actor.userId)).toBe(0);
    expect(await ownedFileCount(actor.userId)).toBe(0);
  });

  it("does not touch the foreign assistant", async () => {
    const actor = await seedUser();
    const other = await seedUser();
    const foreign = await seedAssistant(other.userId);
    await expect(
      importConversation(foreign, conversation([[{ type: "text", text: "x" }]]), new Map(), actor),
    ).rejects.toMatchObject({ messageKey: "assistant.notFound" });
  });
});
