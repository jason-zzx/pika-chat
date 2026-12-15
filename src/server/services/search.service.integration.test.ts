import "server-only";

import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { newId } from "@/lib/id";
import { requireActor } from "@/server/auth/actor";
import {
  adminCredentials,
  authPost,
  cookiesFrom,
  jsonRequest,
  otherAdminCredentials,
  postSetup,
  userCredentials,
} from "@/server/auth/auth-test-helpers";
import { getDb } from "@/server/db/client";
import {
  APP_SETTINGS_ROW_ID,
  accounts,
  appSettings,
  assistants,
  chatMessages,
  sessions,
  topics,
  users,
  verifications,
} from "@/server/db/schema";
import { createAssistant } from "@/server/services/assistant.service";
import { searchForActor } from "@/server/services/search.service";
import { createTopicForChat } from "@/server/services/topic.service";

const DEFAULT_TITLE = "New topic";

const db = getDb();

async function resetState(): Promise<void> {
  await db.delete(chatMessages);
  await db.delete(topics);
  await db.delete(assistants);
  await db.delete(sessions);
  await db.delete(accounts);
  await db.delete(verifications);
  await db.delete(users);
  await db
    .update(appSettings)
    .set({ allowRegistration: false, updatedAt: new Date() })
    .where(eq(appSettings.id, APP_SETTINGS_ROW_ID));
}

async function adminCreateUser(
  cookie: string,
  input: { username: string; email: string; password: string },
): Promise<Response> {
  return authPost(
    jsonRequest("/api/auth/admin/create-user", {
      cookie,
      body: {
        email: input.email,
        password: input.password,
        name: input.username,
        role: "user",
        data: { username: input.username },
      },
    }),
  );
}

async function signIn(email: string, password: string): Promise<string> {
  const response = await authPost(
    jsonRequest("/api/auth/sign-in/email", { body: { email, password } }),
  );
  expect(response.status).toBe(200);
  return cookiesFrom(response);
}

async function seedActors() {
  const setup = await postSetup(
    jsonRequest("/api/setup", { body: adminCredentials }),
  );
  expect(setup.status).toBe(201);
  const superCookie = cookiesFrom(setup);

  for (const credentials of [userCredentials, otherAdminCredentials]) {
    const created = await adminCreateUser(superCookie, credentials);
    expect(created.status).toBe(200);
  }

  const userCookie = await signIn(userCredentials.email, userCredentials.password);
  const otherCookie = await signIn(
    otherAdminCredentials.email,
    otherAdminCredentials.password,
  );

  return {
    userActor: await requireActor(
      jsonRequest("/api/search", { cookie: userCookie }).headers,
    ),
    otherActor: await requireActor(
      jsonRequest("/api/search", { cookie: otherCookie }).headers,
    ),
  };
}

async function insertMessage(input: {
  topicId: string;
  role: "user" | "assistant";
  parts: unknown;
  isSelected?: boolean;
  groupId?: string;
  createdAt: Date;
}): Promise<string> {
  const id = newId();
  await db.insert(chatMessages).values({
    id,
    topicId: input.topicId,
    role: input.role,
    parts: input.parts,
    groupId: input.groupId ?? id,
    isSelected: input.isSelected ?? true,
    createdAt: input.createdAt,
  });
  return id;
}

function textParts(text: string): unknown {
  return [{ type: "text", text }];
}

describe("search.service", () => {
  beforeEach(async () => {
    await resetState();
  });

  afterAll(async () => {
    await resetState();
  });

  it("hits topic titles and message text for the actor's own data", async () => {
    const { userActor } = await seedActors();
    const assistant = await createAssistant(
      { name: "Owner", icon: "✨" },
      userActor,
    );
    const titleHit = await createTopicForChat(
      { assistantId: assistant.id },
      userActor,
      DEFAULT_TITLE,
    );
    // Direct title writes keep updatedAt ordering out of the test's way.
    await db
      .update(topics)
      .set({ title: "Weekend planning" })
      .where(eq(topics.id, titleHit.id));
    const other = await createTopicForChat(
      { assistantId: assistant.id },
      userActor,
      DEFAULT_TITLE,
    );
    const messageId = await insertMessage({
      topicId: other.id,
      role: "user",
      parts: textParts("Tell me about weekend hikes"),
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });

    const result = await searchForActor(userActor, "weekend");

    expect(result.topics.map((hit) => hit.id)).toEqual([titleHit.id]);
    expect(result.topics[0]?.assistantId).toBe(assistant.id);
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]).toMatchObject({
      messageId,
      groupId: messageId,
      topicId: other.id,
      assistantId: assistant.id,
      topicTitle: DEFAULT_TITLE,
      role: "user",
      snippet: "Tell me about weekend hikes",
    });
  });

  it("folds case beyond ASCII in titles and message text", async () => {
    const { userActor } = await seedActors();
    const assistant = await createAssistant(
      { name: "Owner", icon: "✨" },
      userActor,
    );
    const topic = await createTopicForChat(
      { assistantId: assistant.id },
      userActor,
      DEFAULT_TITLE,
    );
    await db
      .update(topics)
      .set({ title: "Übersicht Привет" })
      .where(eq(topics.id, topic.id));
    const messageId = await insertMessage({
      topicId: topic.id,
      role: "user",
      parts: textParts("Straße ÉCOLE"),
      createdAt: new Date(),
    });

    expect((await searchForActor(userActor, "übersicht")).topics.map((t) => t.id)).toEqual([topic.id]);
    expect((await searchForActor(userActor, "ПРИВЕТ")).topics).toHaveLength(1);
    expect((await searchForActor(userActor, "école")).messages.map((m) => m.messageId)).toEqual([messageId]);
  });

  it("never returns another user's topics or messages", async () => {
    const { userActor, otherActor } = await seedActors();
    const theirs = await createAssistant(
      { name: "Theirs", icon: "🔒" },
      otherActor,
    );
    const topic = await createTopicForChat(
      { assistantId: theirs.id },
      otherActor,
      DEFAULT_TITLE,
    );
    await db
      .update(topics)
      .set({ title: "Secret planning" })
      .where(eq(topics.id, topic.id));
    await insertMessage({
      topicId: topic.id,
      role: "assistant",
      parts: textParts("The secret plan is ready"),
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });

    const result = await searchForActor(userActor, "secret");
    expect(result.topics).toEqual([]);
    expect(result.messages).toEqual([]);

    // …and the owner does see them.
    const own = await searchForActor(otherActor, "secret");
    expect(own.topics).toHaveLength(1);
    expect(own.messages).toHaveLength(1);
  });

  it("matches %, _ and \\ literally, not as wildcards or escapes", async () => {
    const { userActor } = await seedActors();
    const assistant = await createAssistant(
      { name: "Owner", icon: "✨" },
      userActor,
    );
    const topic = await createTopicForChat(
      { assistantId: assistant.id },
      userActor,
      "Plan 100% ready",
    );
    await createTopicForChat(
      { assistantId: assistant.id },
      userActor,
      "Plan 100x ready",
    );
    await insertMessage({
      topicId: topic.id,
      role: "user",
      parts: textParts("Progress is at 100% done"),
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
    await insertMessage({
      topicId: topic.id,
      role: "user",
      parts: textParts("Progress is at 100x done"),
      createdAt: new Date("2026-01-02T00:00:00Z"),
    });

    // A literal "%" must only hit the row containing an actual percent sign;
    // unescaped it would be a wildcard and match both rows.
    const percent = await searchForActor(userActor, "100%");
    expect(percent.messages).toHaveLength(1);
    expect(percent.messages[0]?.snippet).toContain("100%");
    expect(percent.topics.map((hit) => hit.title)).toEqual(["Plan 100% ready"]);

    const underscore = await searchForActor(userActor, "100_");
    expect(underscore.messages).toHaveLength(0);
    expect(underscore.topics).toHaveLength(0);

    // An unescaped backslash would escape the next character: `C:\t` would
    // then match the literal `C:t` instead of the path.
    await insertMessage({
      topicId: topic.id,
      role: "user",
      parts: textParts("Saved under C:\\temp"),
      createdAt: new Date("2026-01-03T00:00:00Z"),
    });
    await insertMessage({
      topicId: topic.id,
      role: "user",
      parts: textParts("Saved under C:temp"),
      createdAt: new Date("2026-01-04T00:00:00Z"),
    });
    const backslash = await searchForActor(userActor, "C:\\t");
    expect(backslash.messages).toHaveLength(1);
    expect(backslash.messages[0]?.snippet).toContain("C:\\temp");
  });

  it("builds an asymmetric snippet window (R7c): ~16 chars head, ~120 total", async () => {
    const { userActor } = await seedActors();
    const assistant = await createAssistant(
      { name: "Owner", icon: "✨" },
      userActor,
    );
    const topic = await createTopicForChat(
      { assistantId: assistant.id },
      userActor,
      DEFAULT_TITLE,
    );
    const head = "a".repeat(70);
    const tail = "b".repeat(130);
    await insertMessage({
      topicId: topic.id,
      role: "assistant",
      parts: textParts(`${head} needle ${tail}`),
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });

    const result = await searchForActor(userActor, "needle");
    const snippet = result.messages[0]?.snippet ?? "";
    // 16 chars before the match, the match, then the rest of the 120-char
    // budget after it — plus both ellipses. The match must land inside the
    // first two rendered lines of the sidebar's line-clamp-2 snippet.
    expect(snippet).toBe(`…${"a".repeat(15)} needle ${"b".repeat(97)}…`);
    expect(snippet.indexOf("needle")).toBeLessThanOrEqual(30);
  });

  it("skips unselected versions and non-text parts", async () => {
    const { userActor } = await seedActors();
    const assistant = await createAssistant(
      { name: "Owner", icon: "✨" },
      userActor,
    );
    const topic = await createTopicForChat(
      { assistantId: assistant.id },
      userActor,
      DEFAULT_TITLE,
    );
    const groupId = newId();
    await insertMessage({
      topicId: topic.id,
      role: "assistant",
      parts: textParts("old draft mentions zebra"),
      isSelected: false,
      groupId,
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });
    const selectedId = await insertMessage({
      topicId: topic.id,
      role: "assistant",
      parts: textParts("the final answer"),
      isSelected: true,
      groupId,
      createdAt: new Date("2026-01-02T00:00:00Z"),
    });
    // The keyword lives in a reasoning part only — text-part extraction must
    // not see it.
    await insertMessage({
      topicId: topic.id,
      role: "assistant",
      parts: [
        { type: "reasoning", text: "thinking about zebra" },
        { type: "text", text: "unrelated reply" },
      ],
      createdAt: new Date("2026-01-03T00:00:00Z"),
    });

    const result = await searchForActor(userActor, "zebra");
    expect(result.messages).toEqual([]);

    // The selected version of the same group is still searchable.
    const selected = await searchForActor(userActor, "final answer");
    expect(selected.messages.map((hit) => hit.messageId)).toEqual([
      selectedId,
    ]);
  });

  it("excludes temporary topics from both title and message search", async () => {
    const { userActor } = await seedActors();
    const assistant = await createAssistant(
      { name: "Owner", icon: "✨" },
      userActor,
    );
    const normal = await createTopicForChat(
      { assistantId: assistant.id },
      userActor,
      DEFAULT_TITLE,
    );
    await db
      .update(topics)
      .set({ title: "Visible lantern" })
      .where(eq(topics.id, normal.id));
    await insertMessage({
      topicId: normal.id,
      role: "user",
      parts: textParts("Visible lantern note"),
      createdAt: new Date("2026-01-01T00:00:00Z"),
    });

    const temp = await createTopicForChat(
      { assistantId: assistant.id, temporary: true },
      userActor,
      DEFAULT_TITLE,
    );
    await db
      .update(topics)
      .set({ title: "Hidden lantern" })
      .where(eq(topics.id, temp.id));
    await insertMessage({
      topicId: temp.id,
      role: "user",
      parts: textParts("Hidden lantern secret"),
      createdAt: new Date("2026-01-02T00:00:00Z"),
    });

    const result = await searchForActor(userActor, "lantern");
    expect(result.topics.map((hit) => hit.id)).toEqual([normal.id]);
    expect(result.messages.map((hit) => hit.topicId)).toEqual([normal.id]);
  });

  describe("indexed matching", () => {
    async function seedTopic() {
      const { userActor } = await seedActors();
      const assistant = await createAssistant(
        { name: "Owner", icon: "✨" },
        userActor,
      );
      const topic = await createTopicForChat(
        { assistantId: assistant.id },
        userActor,
        DEFAULT_TITLE,
      );
      return { userActor, topic };
    }

    const messageIds = async (
      actor: Awaited<ReturnType<typeof seedActors>>["userActor"],
      query: string,
    ) =>
      (await searchForActor(actor, query)).messages.map(
        (hit) => hit.messageId,
      );

    it("matches CJK as contiguous substrings at any length", async () => {
      const { userActor, topic } = await seedTopic();
      const hit = await insertMessage({
        topicId: topic.id,
        role: "user",
        parts: textParts("数据库索引的设计"),
        createdAt: new Date("2026-01-01T00:00:00Z"),
      });
      await insertMessage({
        topicId: topic.id,
        role: "user",
        parts: textParts("索取资料并引用"),
        createdAt: new Date("2026-01-02T00:00:00Z"),
      });

      expect(await messageIds(userActor, "索")).toContain(hit);
      expect(await messageIds(userActor, "索引")).toEqual([hit]);
      expect(await messageIds(userActor, "数据库索引")).toEqual([hit]);
    });

    it("matches Latin words from the word start only", async () => {
      const { userActor, topic } = await seedTopic();
      const hit = await insertMessage({
        topicId: topic.id,
        role: "user",
        parts: textParts("query planners are clever"),
        createdAt: new Date("2026-01-01T00:00:00Z"),
      });

      expect(await messageIds(userActor, "plann")).toEqual([hit]);
      expect(await messageIds(userActor, "lanners")).toEqual([]);
    });

    it("verifies candidates so punctuation in the query must match exactly", async () => {
      const { userActor, topic } = await seedTopic();
      const hit = await insertMessage({
        topicId: topic.id,
        role: "user",
        parts: textParts("I write C++ daily"),
        createdAt: new Date("2026-01-01T00:00:00Z"),
      });
      await insertMessage({
        topicId: topic.id,
        role: "user",
        parts: textParts("I write C and Rust"),
        createdAt: new Date("2026-01-02T00:00:00Z"),
      });

      expect(await messageIds(userActor, "C++")).toEqual([hit]);
    });

    it("folds case beyond ASCII without folding diacritics", async () => {
      const { userActor, topic } = await seedTopic();
      const cyrillic = await insertMessage({
        topicId: topic.id,
        role: "user",
        parts: textParts("МИР во всем мире"),
        createdAt: new Date("2026-01-01T00:00:00Z"),
      });
      const accented = await insertMessage({
        topicId: topic.id,
        role: "user",
        parts: textParts("Élan vital"),
        createdAt: new Date("2026-01-02T00:00:00Z"),
      });

      expect(await messageIds(userActor, "мир")).toContain(cyrillic);
      expect(await messageIds(userActor, "élan")).toEqual([accented]);
      expect(await messageIds(userActor, "elan")).toEqual([]);
    });

    it("returns no message hits for a query without word characters, but still searches titles", async () => {
      const { userActor, topic } = await seedTopic();
      await db
        .update(topics)
        .set({ title: "100% 😀 plan" })
        .where(eq(topics.id, topic.id));
      await insertMessage({
        topicId: topic.id,
        role: "user",
        parts: textParts("progress at 100% 😀 -> done"),
        createdAt: new Date("2026-01-01T00:00:00Z"),
      });

      for (const query of ["%", "😀", "->", "\0"]) {
        expect((await searchForActor(userActor, query)).messages).toEqual([]);
      }
      expect((await searchForActor(userActor, "%")).topics).toHaveLength(1);
    });

    it("walks past candidates that fail verification and caps at 20", async () => {
      const { userActor, topic } = await seedTopic();
      const real: string[] = [];
      for (let i = 0; i < 25; i++) {
        real.push(
          await insertMessage({
            topicId: topic.id,
            role: "user",
            parts: textParts(`plan b number ${i}`),
            createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
          }),
        );
      }
      // Newer rows the index returns for "plan b" (tokens plan, b) without the
      // literal query: more than one verification chunk of them.
      for (let i = 0; i < 60; i++) {
        await insertMessage({
          topicId: topic.id,
          role: "user",
          parts: textParts(`plan-b number ${i}`),
          createdAt: new Date(Date.UTC(2026, 1, 1, 0, i)),
        });
      }

      expect(await messageIds(userActor, '"plan b"')).toEqual(
        real.slice(5).reverse(),
      );
    });

    it("keeps the index in sync with updates, deletes and topic cascades", async () => {
      const { userActor, topic } = await seedTopic();
      const id = await insertMessage({
        topicId: topic.id,
        role: "assistant",
        parts: textParts("alpha content"),
        createdAt: new Date("2026-01-01T00:00:00Z"),
      });

      expect(await messageIds(userActor, "alpha")).toEqual([id]);

      await db
        .update(chatMessages)
        .set({ parts: textParts("bravo 内容") })
        .where(eq(chatMessages.id, id));
      expect(await messageIds(userActor, "alpha")).toEqual([]);
      expect(await messageIds(userActor, "bravo")).toEqual([id]);
      expect(await messageIds(userActor, "内容")).toEqual([id]);

      await db.delete(chatMessages).where(eq(chatMessages.id, id));
      expect(await messageIds(userActor, "bravo")).toEqual([]);

      await insertMessage({
        topicId: topic.id,
        role: "user",
        parts: textParts("charlie"),
        createdAt: new Date("2026-01-02T00:00:00Z"),
      });
      expect(await messageIds(userActor, "charlie")).toHaveLength(1);
      await db.delete(topics).where(eq(topics.id, topic.id));
      expect(await messageIds(userActor, "charlie")).toEqual([]);
    });
  });
});
