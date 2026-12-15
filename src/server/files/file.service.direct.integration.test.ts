import "server-only";

import { rm } from "node:fs/promises";

import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { newId } from "@/lib/id";
import type { Actor } from "@/server/auth/actor";
import { getDb } from "@/server/db/client";
import {
  accounts,
  appSettings,
  APP_SETTINGS_ROW_ID,
  assistants,
  chatMessages,
  DEFAULT_FILE_STORAGE_QUOTA_BYTES,
  demoUsageCounters,
  files,
  providerFileDeleteRetries,
  sessions,
  topics,
  users,
  verifications,
} from "@/server/db/schema";

const { mockStorageRoot, presignCalls, maxFileBytes, directAccess } = vi.hoisted(() => ({
  mockStorageRoot: `/tmp/pika-files-direct-${process.pid}-${Date.now()}`,
  presignCalls: [] as Array<{
    key: string;
    sizeBytes: number;
    expiresSec: number;
  }>,
  // A 1 MiB ceiling keeps the oversize branch cheap. The env→bytes mapping is
  // covered by limits.test.ts; this file is about the direct-upload lifecycle.
  maxFileBytes: vi.fn(() => 1024 * 1024),
  directAccess: vi.fn(() => true),
}));

// A hybrid backend: a real local-disk store for put/get/delete (so the test
// can simulate the browser's direct POST) plus a stub presigner. `S3FileStorage`
// signs a real policy; here we only assert what the service asked for.
vi.mock("./storage", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./storage")>();
  const disk = new actual.LocalDiskFileStorage(mockStorageRoot);
  const hybrid = {
    put: (key: string, data: Buffer) => disk.put(key, data),
    get: async (key: string) => {
      try {
        return await disk.get(key);
      } catch (error) {
        // The service reads missing-object errors in the S3 shape only; the
        // disk stand-in raises ENOENT, so translate it here.
        if (error instanceof Error && "code" in error && error.code === "ENOENT") {
          const missing = new Error(`missing object: ${key}`);
          missing.name = "NoSuchKey";
          throw missing;
        }
        throw error;
      }
    },
    delete: (key: string) => disk.delete(key),
    createPresignedPost: async (
      key: string,
      options: { sizeBytes: number; expiresSec: number },
    ) => {
      presignCalls.push({ key, ...options });
      return {
        url: "https://storage.test/pika-attachments",
        fields: { key, policy: "signed" },
      };
    },
  };
  return { ...actual, getFileStorage: () => hybrid };
});

vi.mock("./limits", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./limits")>();
  return { ...actual, maxFileBytes, isS3DirectAccessEnabled: directAccess };
});

import { getEnv } from "@/server/env";
import { addKnowledge, removeKnowledge } from "@/server/services/knowledge.service";
import { createAssistant } from "@/server/services/assistant.service";
import { createTopicForChat } from "@/server/services/topic.service";

import {
  completeFile,
  deleteFile,
  deleteFilesIfUnreferenced,
  getFileForActor,
  listFilesForActor,
  ORPHAN_FILE_TTL_MS,
  presignFile,
  resolveOwnedFileParts,
  sweepOrphanFiles,
} from "./file.service";
import { CANCELLED_UPLOAD_HOLD_MS, PRESIGN_EXPIRES_SEC } from "./limits";
import { usageBytes } from "./quota";
import { getFileStorage } from "./storage";

const db = getDb();

async function resetState(): Promise<void> {
  await db.delete(demoUsageCounters);
  await db.delete(providerFileDeleteRetries);
  await db.delete(files);
  await db.delete(chatMessages);
  await db.delete(topics);
  await db.delete(assistants);
  await db.delete(sessions);
  await db.delete(accounts);
  await db.delete(verifications);
  await db.delete(users);
  await db
    .update(appSettings)
    .set({ fileStorageQuotaBytes: DEFAULT_FILE_STORAGE_QUOTA_BYTES })
    .where(eq(appSettings.id, APP_SETTINGS_ROW_ID));
}

async function seedUser(label: string): Promise<Actor> {
  const id = newId();
  await db.insert(users).values({
    id,
    name: label,
    email: `${label}-${id}@example.com`,
    username: `${label}-${id}`,
  });
  return { userId: id, role: "user" };
}

async function setGlobalQuota(bytes: number): Promise<void> {
  await db
    .update(appSettings)
    .set({ fileStorageQuotaBytes: bytes })
    .where(eq(appSettings.id, APP_SETTINGS_ROW_ID));
}

/** presign → the browser's direct POST → complete, for a text file. */
async function uploadDirect(actor: Actor, filename: string, text: string) {
  const presigned = await presignFile(
    { filename, mediaType: "text/plain", sizeBytes: Buffer.byteLength(text) },
    actor,
  );
  await getFileStorage().put(
    `${actor.userId}/${presigned.fileId}.txt`,
    Buffer.from(text),
  );
  return completeFile(presigned.fileId, actor);
}

async function fileRowCount(userId: string): Promise<number> {
  const rows = await db
    .select({ id: files.id })
    .from(files)
    .where(eq(files.userId, userId));
  return rows.length;
}

async function fileRow(id: string) {
  const rows = await db.select().from(files).where(eq(files.id, id));
  const row = rows[0];
  if (!row) {
    throw new Error(`missing file row ${id}`);
  }
  return row;
}

describe("direct upload", () => {
  beforeEach(async () => {
    presignCalls.length = 0;
    maxFileBytes.mockReturnValue(1024 * 1024);
    directAccess.mockReturnValue(true);
    await resetState();
  });

  afterAll(async () => {
    await resetState();
    await rm(mockStorageRoot, { recursive: true, force: true });
  });

  it("presigns an exact-size policy and leaves a pending row reserving the declared bytes", async () => {
    const owner = await seedUser("owner");

    const presigned = await presignFile(
      { filename: "notes.txt", mediaType: "text/plain", sizeBytes: 19 },
      owner,
    );

    expect(presigned.post).toEqual({
      url: "https://storage.test/pika-attachments",
      fields: {
        key: `${owner.userId}/${presigned.fileId}.txt`,
        policy: "signed",
      },
    });
    expect(presignCalls).toEqual([
      {
        key: `${owner.userId}/${presigned.fileId}.txt`,
        sizeBytes: 19,
        expiresSec: 900,
      },
    ]);

    // Pending semantics: the declared size is reserved, no extraction yet.
    // The 24h orphan sweep reclaims this if the client never finishes.
    expect(await fileRow(presigned.fileId)).toMatchObject({
      uploadState: "pending",
      sizeBytes: 19,
      extractionStatus: "none",
      extractedText: null,
      mediaType: "text/plain",
      filename: "notes.txt",
    });
    expect(await usageBytes(owner.userId)).toBe(19);
  });

  it("rejects a declared size over the limit before creating a row or signing", async () => {
    const owner = await seedUser("owner");

    await expect(
      presignFile(
        { filename: "big.txt", mediaType: "text/plain", sizeBytes: 1024 * 1024 + 1 },
        owner,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      status: 400,
      messageKey: "file.tooLarge",
      params: { limit: "1.0 MB" },
    });

    expect(await fileRowCount(owner.userId)).toBe(0);
    expect(presignCalls).toHaveLength(0);
  });

  it("checks the quota against the declared size, counting pending reservations", async () => {
    const owner = await seedUser("owner");
    await setGlobalQuota(30);

    await presignFile(
      { filename: "first.txt", mediaType: "text/plain", sizeBytes: 20 },
      owner,
    );
    // Nothing landed or completed, yet the first reservation already counts.
    await expect(
      presignFile(
        { filename: "second.txt", mediaType: "text/plain", sizeBytes: 11 },
        owner,
      ),
    ).rejects.toMatchObject({
      code: "QUOTA_EXCEEDED",
      status: 413,
      messageKey: "file.quotaExceeded",
    });

    expect(await fileRowCount(owner.userId)).toBe(1);
    expect(presignCalls).toHaveLength(1);
  });

  it("consumes a guest upload unit at presign, never at complete", async () => {
    const guestId = (await seedUser("guest")).userId;
    const guest: Actor = { userId: guestId, role: "user", isGuest: true };
    const limit = getEnv().DEMO_DAILY_UPLOADS;

    const uploaded = await uploadDirect(guest, "notes.txt", "hello");
    // A repeated complete is idempotent and must not burn another unit.
    await completeFile(uploaded.id, guest);
    for (let used = 1; used < limit; used += 1) {
      await presignFile(
        { filename: "more.txt", mediaType: "text/plain", sizeBytes: 1 },
        guest,
      );
    }

    await expect(
      presignFile(
        { filename: "over.txt", mediaType: "text/plain", sizeBytes: 1 },
        guest,
      ),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      status: 429,
      messageKey: "demo.uploadLimit",
    });
    expect(await fileRowCount(guestId)).toBe(limit);
    expect(presignCalls).toHaveLength(limit);
  });

  it("completes with the object's real size and cached extraction", async () => {
    const owner = await seedUser("owner");
    const presigned = await presignFile(
      { filename: "notes.txt", mediaType: "text/plain", sizeBytes: 19 },
      owner,
    );

    // The client posts straight to storage after the presign.
    const key = `${owner.userId}/${presigned.fileId}.txt`;
    await getFileStorage().put(key, Buffer.from("hello direct upload"));

    const uploaded = await completeFile(presigned.fileId, owner);

    expect(uploaded).toEqual({
      id: presigned.fileId,
      url: `/api/files/${presigned.fileId}`,
      filename: "notes.txt",
      mediaType: "text/plain",
      sizeBytes: 19,
      extraction: { status: "ok", truncated: false },
    });

    const row = await fileRow(presigned.fileId);
    expect(row).toMatchObject({
      uploadState: "complete",
      sizeBytes: 19,
      extractionStatus: "ok",
    });
    expect(row.extractedText).toContain("hello direct upload");
  });

  it("returns a completed, referenced file as stored on a repeated complete", async () => {
    const owner = await seedUser("owner");
    const uploaded = await uploadDirect(owner, "notes.txt", "hello direct upload");
    const assistant = await createAssistant({ name: "Primary", icon: "✨" }, owner);
    const topic = await createTopicForChat(
      { assistantId: assistant.id },
      owner,
      "Attached",
    );
    const messageId = newId();
    db.insert(chatMessages)
      .values({
        id: messageId,
        topicId: topic.id,
        role: "user",
        groupId: messageId,
        parts: [
          {
            type: "file",
            url: uploaded.url,
            mediaType: "text/plain",
            filename: "notes.txt",
          },
        ],
      })
      .run();
    // Exactly full: re-counting the file's own bytes would put it over.
    await setGlobalQuota(19);

    await expect(completeFile(uploaded.id, owner)).resolves.toEqual(uploaded);

    expect(await fileRow(uploaded.id)).toMatchObject({
      uploadState: "complete",
      sizeBytes: 19,
    });
    await expect(
      getFileStorage().get(`${owner.userId}/${uploaded.id}.txt`),
    ).resolves.toEqual(Buffer.from("hello direct upload"));
  });

  it("404s when the direct upload never landed", async () => {
    const owner = await seedUser("owner");
    const presigned = await presignFile(
      { filename: "notes.txt", mediaType: "text/plain", sizeBytes: 19 },
      owner,
    );

    await expect(completeFile(presigned.fileId, owner)).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
      messageKey: "file.uploadFailed",
    });

    // The pending row survives for the orphan sweep rather than leaking a 500.
    expect(await fileRowCount(owner.userId)).toBe(1);
  });

  it("holds a wrong-size upload as cancelled while its policy lives, then the sweep removes object and row", async () => {
    const owner = await seedUser("owner");
    const presigned = await presignFile(
      { filename: "notes.txt", mediaType: "text/plain", sizeBytes: 19 },
      owner,
    );
    const key = `${owner.userId}/${presigned.fileId}.txt`;
    await getFileStorage().put(key, Buffer.from("short"));

    await expect(completeFile(presigned.fileId, owner)).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      status: 400,
      messageKey: "file.uploadFailed",
    });

    // The policy may still land another object, so the reservation stays.
    expect(await fileRow(presigned.fileId)).toMatchObject({
      uploadState: "cancelled",
      sizeBytes: 19,
    });
    expect(await usageBytes(owner.userId)).toBe(19);

    await db
      .update(files)
      .set({ createdAt: new Date(Date.now() - CANCELLED_UPLOAD_HOLD_MS - 60_000) })
      .where(eq(files.id, presigned.fileId));
    await sweepOrphanFiles(owner);
    expect(await fileRowCount(owner.userId)).toBe(0);
    await expect(getFileStorage().get(key)).rejects.toThrow();
  });

  it("removes the object and the row at once when a wrong-size upload's policy has expired", async () => {
    const owner = await seedUser("owner");
    const presigned = await presignFile(
      { filename: "notes.txt", mediaType: "text/plain", sizeBytes: 19 },
      owner,
    );
    const key = `${owner.userId}/${presigned.fileId}.txt`;
    await getFileStorage().put(key, Buffer.from("short"));
    await db
      .update(files)
      .set({ createdAt: new Date(Date.now() - 2 * PRESIGN_EXPIRES_SEC * 1000) })
      .where(eq(files.id, presigned.fileId));

    await expect(completeFile(presigned.fileId, owner)).rejects.toMatchObject({
      messageKey: "file.uploadFailed",
    });

    expect(await fileRowCount(owner.userId)).toBe(0);
    await expect(getFileStorage().get(key)).rejects.toThrow();
  });

  it("only admits completed uploads and respects the signed policy hold after removal", async () => {
    const owner = await seedUser("owner");
    const { id } = await createAssistant({ name: "My library", icon: "✨" }, owner);
    const pending = await presignFile({ filename: "test.txt", mediaType: "text/plain", sizeBytes: 3 }, owner);
    const add = (fileId: string) => addKnowledge(id, { fileId }, owner);
    await expect(add(pending.fileId)).rejects.toMatchObject({ status: 404 });
    await deleteFile(pending.fileId, owner);
    await expect(add(pending.fileId)).rejects.toMatchObject({ status: 404 });
    const uploaded = await uploadDirect(owner, "test.txt", "memo");
    const document = await add(uploaded.id);
    await expect(deleteFile(uploaded.id, owner)).rejects.toMatchObject({ status: 409 });
    await removeKnowledge(id, document.id, owner);
    expect(await fileRow(uploaded.id)).toMatchObject({ uploadState: "cancelled" });
    expect(await usageBytes(owner.userId)).toBe(7);
    await db.update(files).set({ createdAt: new Date(Date.now() - CANCELLED_UPLOAD_HOLD_MS - 60_000) });
    await sweepOrphanFiles(owner);
    expect(await fileRowCount(owner.userId)).toBe(0);
  });

  describe("deleting a completed file", () => {
    it("holds a fresh one as cancelled, counted and hidden, until the sweep after the hold", async () => {
      const owner = await seedUser("owner");
      const uploaded = await uploadDirect(owner, "notes.txt", "hello direct upload");
      const key = `${owner.userId}/${uploaded.id}.txt`;

      await deleteFile(uploaded.id, owner);

      expect(await fileRow(uploaded.id)).toMatchObject({ uploadState: "cancelled" });
      expect(await usageBytes(owner.userId)).toBe(19);
      expect(await listFilesForActor(owner, { offset: 0, limit: 50 })).toMatchObject({
        files: [],
        totalCount: 0,
        totalBytes: 19,
      });
      // The policy could still re-land an object behind the row.
      await getFileStorage().put(key, Buffer.from("hello direct upload"));

      await db
        .update(files)
        .set({ createdAt: new Date(Date.now() - CANCELLED_UPLOAD_HOLD_MS - 60_000) })
        .where(eq(files.id, uploaded.id));
      expect(await usageBytes(owner.userId)).toBe(0);
      await sweepOrphanFiles(owner);
      expect(await fileRowCount(owner.userId)).toBe(0);
      await expect(getFileStorage().get(key)).rejects.toThrow();
    });

    it("holds a fresh unreferenced one released by deleteFilesIfUnreferenced", async () => {
      const owner = await seedUser("owner");
      const uploaded = await uploadDirect(owner, "notes.txt", "hello direct upload");

      await deleteFilesIfUnreferenced([uploaded.id], owner);

      expect(await fileRow(uploaded.id)).toMatchObject({ uploadState: "cancelled" });
      expect(await usageBytes(owner.userId)).toBe(19);
    });

    it("removes one older than the policy lifetime immediately", async () => {
      const owner = await seedUser("owner");
      const deleted = await uploadDirect(owner, "a.txt", "hello direct upload");
      const released = await uploadDirect(owner, "b.txt", "hello direct upload");
      await db
        .update(files)
        .set({ createdAt: new Date(Date.now() - (PRESIGN_EXPIRES_SEC + 60) * 1000) });

      await deleteFile(deleted.id, owner);
      await deleteFilesIfUnreferenced([released.id], owner);

      expect(await fileRowCount(owner.userId)).toBe(0);
      expect(await usageBytes(owner.userId)).toBe(0);
      await expect(
        getFileStorage().get(`${owner.userId}/${deleted.id}.txt`),
      ).rejects.toThrow();
    });

    it("removes a fresh one immediately when direct access is off", async () => {
      const owner = await seedUser("owner");
      const uploaded = await uploadDirect(owner, "notes.txt", "hello direct upload");
      directAccess.mockReturnValue(false);

      await deleteFile(uploaded.id, owner);

      expect(await fileRowCount(owner.userId)).toBe(0);
      expect(await usageBytes(owner.userId)).toBe(0);
    });
  });

  it("cancels a deleted pending upload, holding its quota until the policy expires and the sweep reclaims it", async () => {
    const owner = await seedUser("owner");
    const kept = await presignFile(
      { filename: "kept.txt", mediaType: "text/plain", sizeBytes: 4 },
      owner,
    );
    const presigned = await presignFile(
      { filename: "notes.txt", mediaType: "text/plain", sizeBytes: 19 },
      owner,
    );
    expect(await usageBytes(owner.userId)).toBe(23);

    await deleteFile(presigned.fileId, owner);

    expect(await fileRow(presigned.fileId)).toMatchObject({
      uploadState: "cancelled",
      sizeBytes: 19,
    });
    // The policy can still land an object, so the reservation stays counted.
    expect(await usageBytes(owner.userId)).toBe(23);
    // The pending row stays listed; the cancelled one does not, though its
    // held reservation is still part of the usage total.
    const listed = await listFilesForActor(owner, { offset: 0, limit: 50 });
    expect(listed.files.map((file) => file.id)).toEqual([kept.fileId]);
    expect(listed).toMatchObject({ totalCount: 1, totalBytes: 23 });

    // The still-valid policy lands an object; complete cannot revive the row.
    const key = `${owner.userId}/${presigned.fileId}.txt`;
    await getFileStorage().put(key, Buffer.from("hello direct upload"));
    await expect(completeFile(presigned.fileId, owner)).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
      messageKey: "file.notFound",
    });
    await expect(deleteFile(presigned.fileId, owner)).resolves.toBeUndefined();

    // Once the policy is dead the bytes are released and the sweep removes the
    // late object together with the row, long before the orphan TTL.
    await db
      .update(files)
      .set({ createdAt: new Date(Date.now() - CANCELLED_UPLOAD_HOLD_MS - 60_000) })
      .where(eq(files.id, presigned.fileId));
    expect(await usageBytes(owner.userId)).toBe(4);
    await sweepOrphanFiles(owner);
    expect(await fileRowCount(owner.userId)).toBe(1);
    await expect(getFileStorage().get(key)).rejects.toThrow();
  });

  it("neither serves nor attaches an unfinished upload", async () => {
    const owner = await seedUser("owner");
    const presigned = await presignFile(
      { filename: "notes.txt", mediaType: "text/plain", sizeBytes: 19 },
      owner,
    );
    const notFound = {
      code: "NOT_FOUND",
      status: 404,
      messageKey: "file.notFound",
    };

    await expect(getFileForActor(presigned.fileId, owner)).rejects.toMatchObject(
      notFound,
    );
    await expect(
      resolveOwnedFileParts(
        [
          {
            type: "file",
            url: `/api/files/${presigned.fileId}`,
            mediaType: "text/plain",
          },
        ],
        owner,
      ),
    ).rejects.toMatchObject(notFound);
  });

  it("rejects a foreign file id as NOT_FOUND", async () => {
    const owner = await seedUser("owner");
    const other = await seedUser("other");
    const presigned = await presignFile(
      { filename: "notes.txt", mediaType: "text/plain", sizeBytes: 4 },
      owner,
    );
    const key = `${owner.userId}/${presigned.fileId}.txt`;
    await getFileStorage().put(key, Buffer.from("mine"));

    await expect(completeFile(presigned.fileId, other)).rejects.toMatchObject({
      code: "NOT_FOUND",
      status: 404,
      messageKey: "file.notFound",
    });
  });

  it("reclaims a stale pending row after a completion-triggered sweep", async () => {
    const owner = await seedUser("owner");

    // A presign that was abandoned: the row exists but no object ever landed.
    const abandoned = await presignFile(
      { filename: "abandoned.txt", mediaType: "text/plain", sizeBytes: 10 },
      owner,
    );
    await db
      .update(files)
      .set({ createdAt: new Date(Date.now() - ORPHAN_FILE_TTL_MS - 60_000) })
      .where(eq(files.id, abandoned.fileId));

    // A successful direct upload. `POST /api/files/complete` fires the sweep
    // after this returns; the route unit test asserts the wiring.
    const good = await presignFile(
      { filename: "good.txt", mediaType: "text/plain", sizeBytes: 2 },
      owner,
    );
    await getFileStorage().put(
      `${owner.userId}/${good.fileId}.txt`,
      Buffer.from("ok"),
    );
    await completeFile(good.fileId, owner);

    await sweepOrphanFiles(owner);

    const remaining = await db
      .select({ id: files.id })
      .from(files)
      .where(eq(files.userId, owner.userId));
    expect(remaining.map((row) => row.id)).toEqual([good.fileId]);
  });

  it("keeps a just-presigned pending row through the sweep", async () => {
    const owner = await seedUser("owner");
    const fresh = await presignFile(
      { filename: "fresh.txt", mediaType: "text/plain", sizeBytes: 10 },
      owner,
    );

    await sweepOrphanFiles(owner);

    // Sweeping on presign must not reclaim the row presign just inserted —
    // only rows older than the 24h TTL are candidates.
    const remaining = await db
      .select({ id: files.id })
      .from(files)
      .where(eq(files.userId, owner.userId));
    expect(remaining.map((row) => row.id)).toEqual([fresh.fileId]);
  });

  it("rejects an unsupported type before creating a row or signing", async () => {
    const owner = await seedUser("owner");

    await expect(
      presignFile(
        { filename: "archive.zip", mediaType: "application/zip", sizeBytes: 10 },
        owner,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION_FAILED",
      status: 400,
      messageKey: "file.unsupportedType",
    });

    expect(await fileRowCount(owner.userId)).toBe(0);
    expect(presignCalls).toHaveLength(0);
  });
});
