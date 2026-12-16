import { strict as assert } from "node:assert";
import { afterEach, expect, it, vi } from "vitest";
import type { KnowledgeAnchor, KnowledgeLocation } from "@/lib/schemas/knowledge";
import { getDb, getSqliteClient } from "@/server/db/client";
import { chatMessages, files, knowledgeChunks } from "@/server/db/schema";
import { uploadFile } from "@/server/files/file.service";
import { getFileStorage } from "@/server/files/storage";
import { logger } from "@/server/logger";
import { readHistory, searchHistory } from "@/server/services/history-search.service";
import { readKnowledge, searchKnowledge } from "@/server/services/knowledge-search.service";
import { addKnowledge } from "@/server/services/knowledge.service";
import { createTopicForChat } from "@/server/services/topic.service";
import { resetState, seedChat } from "@/test-utils/generation-harness";
import { InMemoryFileStorage } from "@/test-utils/in-memory-file-storage";
import { cases, type Example } from "./cases";
import { documents, history, noise, timeZone } from "./corpus";

assert(getSqliteClient().memory && getFileStorage() instanceof InMemoryFileStorage);
const db = getDb();
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const { storageKey } of db.select({ storageKey: files.storageKey }).from(files).all()) {
    await getFileStorage().delete(storageKey);
  }
  await resetState();
});

function score({ need }: Example, hits: { source: string; text: string }[]) {
  const ranks = need.map(([key, quote]) =>
    hits.findIndex(({ source, text }) => source === key && text.includes(quote)) + 1 || null);
  const missing = need.filter((_, i) => ranks[i] === null);
  return { ranks, missing, hit: need.length ? missing.length < need.length : null,
    full: need.length ? !missing.length : null };
}

it("measures fixed retrieval only; no model, saved memory or answer seeding", async () => {
  logger.level = "warn"; // Do not mix generated account, topic or upload IDs into the output.
  const blocked = vi.fn(() => { throw new Error("offline only"); });
  vi.stubGlobal("fetch", blocked);
  const { actor, assistantId, topicId } = await seedChat("http://127.0.0.1:9");
  const scope = { assistantId, topicId, historyMessageIds: [], includeCurrentTitle: true, timeZone };
  const topics = new Map<string, string>();
  const all = [...history, ...noise];
  for (const title of new Set(all.map(([, title]) => title))) {
    topics.set(title, (await createTopicForChat({ assistantId }, actor, title)).id);
  }
  function insert(rows: typeof history) {
    for (const [id, title, time, text, role = "user"] of rows) {
      const topicId = topics.get(title);
      assert(topicId);
      const createdAt = new Date(`2026-${time}:00+08:00`);
      db.insert(chatMessages).values({ id, groupId: id, topicId, role, createdAt, groupCreatedAt: createdAt,
        parts: [{ type: "text", text }] }).run();
    }
  }
  insert(history);
  const names = new Map<string, string>();
  for (const input of documents()) {
    const file = await uploadFile(input, actor);
    const doc = await addKnowledge(assistantId, { fileId: file.id }, actor);
    if (input.mediaType === "application/pdf") assert.equal(doc.coverage, "blankPages");
    names.set(doc.id, input.filename);
  }
  assert.equal(new Set(names.values()).size, names.size, "Fixture names must be distinct document keys");
  // Check negative fixtures against the whole visible corpus, not just five results.
  assert(!all.some((row) => row.join(" ").includes("星渡")));
  assert.deepEqual(all.filter((row) => row.join(" ").includes("绒草")).map(([id]) => id), ["M18"]);
  const chunks = db.select().from(knowledgeChunks).all();
  for (const { body } of chunks) assert.doesNotMatch(body, /手续费|备用柜号|BK-7285/);

  function key(anchor: Pick<KnowledgeAnchor, "documentId" | "start">, location?: KnowledgeLocation) {
    const name = names.get(anchor.documentId);
    assert(name);
    if (location && "page" in location) return `${name}#p${location.page}`;
    if (location && "heading" in location) return `${name}#${location.heading}`;
    return `${name}@${anchor.start}`;
  }
  // Validate annotations before scoring: a 300-character snippet can span several headings/pages.
  // Only actual returned hits (not these full-corpus checks) are passed to score().
  assert.deepEqual(cases.map(({ id, need }) => [id, need.length > 0]), ["H", "K"].flatMap((source) =>
    Array.from({ length: 12 }, (_, i) => [`${source}${String(i + 1).padStart(2, "0")}`, i < 10])));
  for (const { id, need } of cases) for (const [source, quote] of need) {
    const found = id.startsWith("H") ? history.some(([mid, , , body]) => mid === source && body.includes(quote))
      : chunks.some(({ documentId, body, start, locations }) => {
        const index = body.indexOf(quote);
        if (index < 0) return false;
        const at = start + index;
        const range = locations.find((r) => r.start <= at && r.end >= at + quote.length);
        return key({ documentId, start: at }, range?.location) === source;
      });
    assert(quote && found, `${id}: evidence not at ${source}`);
  }
  const search = ({ id, day, query }: Example) => id.startsWith("H")
    ? searchHistory(scope, actor, { query, from: day, to: day }) : searchKnowledge(assistantId, actor, query);
  type Results = ReturnType<typeof search>;
  function show(raw: Results) {
    if (Array.isArray(raw)) return { hits: raw.map(({ messageId, ...row }) => ({ source: messageId, ...row })) };
    return { gaps: raw.gaps, hits: raw.hits.map(({ anchor, locations, coverage, text }) => ({
      source: key(anchor, locations[0]), start: anchor.start, length: anchor.length, coverage, text,
    })) };
  }
  function readFirst(raw: Results, query: string) {
    if (Array.isArray(raw)) {
      const [hit] = raw;
      assert(hit);
      return show(readHistory(scope, actor, hit.messageId, query));
    }
    const [hit] = raw.hits;
    assert(hit);
    const context = readKnowledge(assistantId, actor, hit.anchor);
    assert(context);
    const { source, sections } = context;
    // Keep each heading/page paired only with its own visible excerpt.
    return { hits: sections.length ? sections.map(({ start, end, location }) => ({
      source: key(hit.anchor, location), text: source.text.slice(start, end), start, end,
    })) : [{ source: key(hit.anchor), text: source.text }] };
  }

  const wide = cases.find(({ id }) => id === "H09");
  assert(wide);
  const clean = show(search(wide));
  insert(noise); // Only change between clean control and the complete corpus for all 24 primaries.
  const rows = cases.map((example) => {
    const { id, query, day, question, need, reject, probes = [] } = example;
    const raw = search(example); // one warm-up; compare every timed result outside the timer
    const ms = Array.from({ length: 10 }, () => {
      const start = performance.now();
      const actual = search(example);
      const elapsed = performance.now() - start;
      assert.deepEqual(actual, raw);
      return Number(elapsed.toFixed(5));
    });
    const middle = ms.toSorted((a, b) => a - b).slice(4, 6);
    const medianMs = Number(middle.reduce((a, b) => (a + b) / 2).toFixed(6));
    const view = show(raw);
    assert(view.hits.length <= 5);
    const main = { query, from: day, to: day, ...view, ...score(example, view.hits) };
    const checks = [];
    if (main.full === false && main.hits.length) checks.push({ kind: "read", rank: 1, ...readFirst(raw, query) });
    for (const probe of probes) checks.push({ kind: "search", query: probe, ...show(search({ ...example, query: probe })) });
    // A fixture sanity check, never the main score. Exclude the changed-corpus control.
    const pool = [...view.hits, ...checks.flatMap((check) => check.hits)];
    expect.soft(score(example, pool).missing, `${id} unreachable evidence`).toEqual([]);
    if (id === wide.id) checks.push({ kind: "withoutNoise", query, ...clean });
    const diagnostics = checks.map((check) => ({ ...check, ...score(example, check.hits) }));
    console.log(`P4_CASE ${JSON.stringify({ id, question, need, reject, main, diagnostics, ms, medianMs })}`);
    return { id, count: need.length, hit: main.hit, full: main.full, ms, medianMs };
  });

  expect(blocked).not.toHaveBeenCalled();
  const range = (xs: number[]) => [Math.min(...xs), Math.max(...xs)];
  for (const source of ["H", "K"]) {
    const group = rows.filter(({ id }) => id.startsWith(source));
    const positive = group.filter((row) => row.count);
    const multi = positive.filter((row) => row.count > 1);
    console.log(`P4_SUMMARY ${JSON.stringify({ source, timeZone, positive: positive.length,
      hit: positive.filter((r) => r.hit).length, full: positive.filter((r) => r.full).length,
      multi: multi.map((r) => r.id), multiFull: multi.filter((r) => r.full).length,
      medianRangeMs: range(group.map((r) => r.medianMs)), rangeMs: range(group.flatMap((r) => r.ms)) })}`);
  }
});
