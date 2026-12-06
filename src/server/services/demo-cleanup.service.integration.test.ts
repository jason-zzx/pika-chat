import "server-only";

import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { newId } from "@/lib/id";
import { getDb } from "@/server/db/client";
import {
  accounts,
  assistants,
  chatMessages,
  demoUsageCounters,
  files,
  sessions,
  topics,
  users,
} from "@/server/db/schema";
import { getFileStorage } from "@/server/files/storage";
import { purgeInactiveGuests } from "@/server/services/demo-cleanup.service";

const db = getDb();

async function resetState(): Promise<void> {
  await db.delete(files);
  await db.delete(chatMessages);
  await db.delete(topics);
  await db.delete(assistants);
  await db.delete(sessions);
  await db.delete(accounts);
  await db.delete(demoUsageCounters);
  await db.delete(users);
}

const guest = (id: string, createdAt: Date) => ({
  id,
  name: "Guest",
  email: `${id}@anon.invalid`,
  username: `guest-${id.slice(-12)}`,
  isAnonymous: true,
  createdAt,
  updatedAt: createdAt,
});

describe("purgeInactiveGuests", () => {
  beforeEach(async () => {
    await resetState();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await resetState();
  });

  it("deletes stale guests and their blobs while keeping active guests and regular users", async () => {
    const now = new Date("2026-11-13T12:00:00.000Z");
    const tenDaysAgo = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

    const staleGuestId = newId();
    const activeGuestId = newId();
    const freshGuestId = newId();
    const regularUserId = newId();

    await db.insert(users).values([
      {
        id: staleGuestId,
        name: "Stale Guest",
        email: `${staleGuestId}@anon.invalid`,
        username: `guest-stale-${staleGuestId.slice(-8)}`,
        isAnonymous: true,
        createdAt: tenDaysAgo,
        updatedAt: tenDaysAgo,
      },
      {
        id: activeGuestId,
        name: "Active Guest",
        email: `${activeGuestId}@anon.invalid`,
        username: `guest-active-${activeGuestId.slice(-8)}`,
        isAnonymous: true,
        createdAt: tenDaysAgo,
        updatedAt: tenDaysAgo,
      },
      {
        id: freshGuestId,
        name: "Fresh Guest",
        email: `${freshGuestId}@anon.invalid`,
        username: `guest-fresh-${freshGuestId.slice(-8)}`,
        isAnonymous: true,
        createdAt: twoDaysAgo,
        updatedAt: twoDaysAgo,
      },
      {
        id: regularUserId,
        name: "Regular User",
        email: "regular@example.com",
        username: "regular",
        isAnonymous: false,
        createdAt: tenDaysAgo,
        updatedAt: tenDaysAgo,
      },
    ]);

    // Stale guest has an old expired session; active guest has a recent session.
    await db.insert(sessions).values([
      {
        id: newId(),
        userId: staleGuestId,
        token: newId(),
        expiresAt: twoDaysAgo,
        createdAt: tenDaysAgo,
        updatedAt: tenDaysAgo,
      },
      {
        id: newId(),
        userId: activeGuestId,
        token: newId(),
        expiresAt: now,
        createdAt: tenDaysAgo,
        updatedAt: twoDaysAgo,
      },
    ]);

    const storage = getFileStorage();
    const staleKey = `${staleGuestId}/${newId()}.txt`;
    const activeKey = `${activeGuestId}/${newId()}.txt`;
    await storage.put(staleKey, Buffer.from("stale-blob"));
    await storage.put(activeKey, Buffer.from("active-blob"));

    await db.insert(files).values([
      {
        id: newId(),
        userId: staleGuestId,
        filename: "stale.txt",
        mediaType: "text/plain",
        sizeBytes: 10,
        storageKey: staleKey,
      },
      {
        id: newId(),
        userId: activeGuestId,
        filename: "active.txt",
        mediaType: "text/plain",
        sizeBytes: 11,
        storageKey: activeKey,
      },
    ]);

    const result = await purgeInactiveGuests(now);
    expect(result.guests).toBe(1);

    // Stale guest and blob are gone.
    expect(
      await db.select().from(users).where(eq(users.id, staleGuestId)),
    ).toHaveLength(0);
    await expect(storage.get(staleKey)).rejects.toThrow();

    // Active guest, its blob, fresh guest, and regular user remain.
    expect(
      await db.select().from(users).where(eq(users.id, activeGuestId)),
    ).toHaveLength(1);
    expect((await storage.get(activeKey)).toString()).toBe("active-blob");
    expect(
      await db.select().from(users).where(eq(users.id, freshGuestId)),
    ).toHaveLength(1);
    expect(
      await db.select().from(users).where(eq(users.id, regularUserId)),
    ).toHaveLength(1);

    // Clean up remaining in-memory storage entry so test harness empty check passes.
    await storage.delete(activeKey);
  });

  it("purges every stale guest across batches, not just the first 100", async () => {
    const now = new Date("2026-11-13T12:00:00.000Z");
    const old = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000);
    await db
      .insert(users)
      .values(Array.from({ length: 230 }, () => guest(newId(), old)));

    const result = await purgeInactiveGuests(now);

    expect(result.guests).toBe(230);
    expect(await db.select({ id: users.id }).from(users)).toHaveLength(0);
  });

  it("skips guests whose deletion keeps failing instead of stalling on them", async () => {
    const now = new Date("2026-11-13T12:00:00.000Z");
    const day = 24 * 60 * 60 * 1000;
    // A full batch of the oldest guests can never be deleted...
    const stuck = Array.from({ length: 100 }, () => newId());
    const purgeable = newId();
    await db.insert(users).values([
      ...stuck.map((id) => guest(id, new Date(now.getTime() - 10 * day))),
      guest(purgeable, new Date(now.getTime() - 9 * day)),
    ]);
    await db.insert(files).values(
      stuck.map((userId) => ({
        id: newId(),
        userId,
        filename: "f.txt",
        mediaType: "text/plain",
        sizeBytes: 1,
        storageKey: `stuck/${userId}`,
      })),
    );
    const storage = getFileStorage();
    const deleteObject = storage.delete.bind(storage);
    vi.spyOn(storage, "delete").mockImplementation(async (key) => {
      if (key.startsWith("stuck/")) {
        throw new Error("storage unavailable");
      }
      await deleteObject(key);
    });

    const result = await purgeInactiveGuests(now);

    // ...and the newer guest behind them is still reached.
    expect(result.guests).toBe(1);
    expect(
      await db.select().from(users).where(eq(users.id, purgeable)),
    ).toHaveLength(0);
    expect(await db.select({ id: users.id }).from(users)).toHaveLength(100);
  });

  it("drops usage counters older than yesterday (UTC) and keeps recent ones", async () => {
    const subject = newId();
    await db.insert(demoUsageCounters).values([
      { subject, day: "2026-11-10", kind: "model", count: 3 },
      { subject, day: "2026-11-12", kind: "model", count: 2 },
      { subject, day: "2026-11-13", kind: "search", count: 1 },
    ]);

    const result = await purgeInactiveGuests(
      new Date("2026-11-13T12:00:00.000Z"),
    );
    expect(result.counters).toBe(1);
    const remaining = await db
      .select({ day: demoUsageCounters.day })
      .from(demoUsageCounters)
      .where(eq(demoUsageCounters.subject, subject));
    expect(remaining.map((row) => row.day).sort()).toEqual([
      "2026-11-12",
      "2026-11-13",
    ]);
  });
});
