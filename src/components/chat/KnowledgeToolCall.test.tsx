import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, screen } from "@testing-library/react";
import type { ToolUIPart } from "ai";
import { beforeEach, expect, it, vi } from "vitest";

import { AccountUserIdContext } from "@/hooks/use-account-user";
import type { Locale } from "@/i18n/locales";
import { getKnowledgeSources } from "@/lib/api/knowledge";
import type { KnowledgeSources } from "@/lib/schemas/knowledge";
import { renderWithIntl, wrapWithIntl } from "@/test-utils/render-with-intl";
import KnowledgeToolCall from "./KnowledgeToolCall";
import { MessageAvailabilityContext } from "./message-availability";

vi.mock("@/lib/api/knowledge", async (original) => ({
  ...await original<typeof import("@/lib/api/knowledge")>(), getKnowledgeSources: vi.fn(),
}));
beforeEach(() => vi.resetAllMocks());

const passage = {
  documentId: "entry", filename: "terms.pdf", coverage: "blankPages", locations: [{ page: 3 }],
  text: "Policy: 13 days", offset: 8, length: 2, clippedBefore: true, clippedAfter: false,
} satisfies NonNullable<KnowledgeSources[number]["sources"][number]>;
const source = { toolCallId: "call", sources: [passage] };
const anchor = { documentId: "entry", start: 108, length: 2 };
const hit = {
  type: "tool-searchKnowledge", toolCallId: "call", state: "output-available", input: {},
  output: { status: "found", anchors: [anchor] },
} as const;
const pending = { type: "tool-searchKnowledge", toolCallId: "next", state: "input-available", input: {} } as const;
const empty = { ...hit, toolCallId: "next", output: { status: "empty" } };

function renderCard(initial: ToolUIPart[], { streaming = false, locale = "en" }: { streaming?: boolean; locale?: Locale } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const card = (parts: ToolUIPart[]) => (
    <QueryClientProvider client={client}>
      <AccountUserIdContext value="u">
        <MessageAvailabilityContext value={{
          canEdit: false, canShare: false, canEditImage: false, canTranslate: false, assistantId: "a", topicId: "t",
        }}>
          <KnowledgeToolCall streaming={streaming} messageId="answer" parts={parts} />
        </MessageAvailabilityContext>
      </AccountUserIdContext>
    </QueryClientProvider>
  );
  const { rerender } = renderWithIntl(card(initial), { locale });
  return (parts: ToolUIPart[]) => rerender(wrapWithIntl(card(parts), { locale }));
}

it("lists actual queries in call order beside the collapsed summary, including misses but not reads or partial inputs", async () => {
  vi.mocked(getKnowledgeSources).mockResolvedValue([source]);
  const miss = { ...empty, input: { query: "refund deadline" } };
  const phrase = '"13  days"';
  const update = renderCard([miss]);
  const toggle = screen.getByRole("button", { name: /No match in extracted text.*refund deadline/ });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  update([
    miss, { ...hit, input: { query: phrase } },
    { ...hit, type: "tool-readKnowledge", toolCallId: "read", input: { query: "PRIVATE-read" } },
    { ...empty, toolCallId: "legacy" }, { ...miss, toolCallId: "again" },
    { ...pending, toolCallId: "partial", state: "input-streaming", input: { query: "PRIVATE-partial" } },
  ]);
  expect(toggle).toHaveAccessibleName(/1 document · 1 match.*Document lookup interrupted/);
  expect(toggle.textContent).toContain(`refund deadline · ${phrase} · refund deadline`);
  expect(toggle).not.toHaveTextContent(/PRIVATE-|No match/);
  expect(getKnowledgeSources).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  expect(await screen.findByRole("link", { name: "Open original" })).toBeVisible();
});

it("shows one context with every matching location and highlight, even after a repeated read", async () => {
  const text = "松岚站复验码和日间取件码。".padEnd(155, "甲") + "终验码和夜间取件码。";
  const terms = ["复验码", "日间取件码", "终验码", "夜间取件码"];
  const sources = terms.map((term, i) => ({
    ...passage, text, clippedBefore: false, offset: text.indexOf(term), length: term.length,
    locations: [{ page: i < 2 ? 1 : 3 }],
  }));
  const anchors = sources.map(({ documentId, offset, length }) => ({ documentId, start: offset, length }));
  vi.mocked(getKnowledgeSources).mockResolvedValue([
    { toolCallId: "other-group", sources: [{ ...passage, filename: "unrelated.pdf" }] },
    { toolCallId: "call", sources }, { toolCallId: "read", sources: sources.slice(-1) },
  ]);
  const night = { ...hit, type: "tool-readKnowledge", toolCallId: "read", output: { status: "found", anchors: anchors.slice(-1) } } as const;
  const update = renderCard([
    { ...hit, output: { status: "found", anchors } }, night,
  ], { locale: "zh-CN" });
  expect(getKnowledgeSources).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "已查阅 1 份资料 · 命中 4 处" }));
  expect(await screen.findByText("terms.pdf · PDF 第 1 页 · PDF 第 3 页")).toBeVisible();
  const row = screen.getByRole("listitem");
  expect(row.querySelector("mark")?.parentElement?.textContent).toBe(text);
  expect(Array.from(row.querySelectorAll("mark"), (mark) => mark.textContent)).toEqual(terms);
  expect(screen.getByRole("link", { name: "打开原件" })).toBeVisible();
  expect(screen.queryByText(/unrelated/)).not.toBeInTheDocument();
  expect(getKnowledgeSources).toHaveBeenCalledTimes(1);

  // A separate group can return the very same context, but only its own
  // night pickup hit contributes a page label and highlight.
  update([night]);
  expect(await screen.findByText("terms.pdf · PDF 第 3 页")).toBeVisible();
  expect(screen.getByRole("mark")).toHaveTextContent("夜间取件码");
});

it("unions overlapping highlights without merging identical text at different offsets or in same-name files", async () => {
  const anchors = [
    { ...anchor, start: 109, length: 6 }, anchor, { ...anchor, length: 1 },
    { ...anchor, start: 208 }, { ...anchor, documentId: "another" },
  ];
  vi.mocked(getKnowledgeSources).mockResolvedValue([{ toolCallId: "call", sources: [
    { ...passage, offset: 9, length: 6 }, passage, { ...passage, length: 1 },
    passage, { ...passage, documentId: "another" },
  ] }]);
  renderCard([{ ...hit, output: { status: "found", anchors } }]);
  fireEvent.click(screen.getByRole("button", { name: "Checked 2 documents · 5 matches" }));
  const mark = await screen.findByText("13 days", { selector: "mark" });
  expect(mark.parentElement?.textContent).toBe("…Policy: 13 days");
  expect(screen.getAllByRole("listitem")).toHaveLength(3);
  expect(screen.getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
    "/api/assistants/a/knowledge/entry/file", "/api/assistants/a/knowledge/entry/file", "/api/assistants/a/knowledge/another/file",
  ]);
});

it("reports only all-empty lookups as misses and preserves failures alongside usable sources", async () => {
  vi.mocked(getKnowledgeSources).mockResolvedValue([source]);
  const update = renderCard([empty, { ...empty, toolCallId: "more" }]);
  const toggle = screen.getByRole("button", { name: /No match in extracted text/ });
  const problems: ToolUIPart[] = [
    empty, { ...pending, toolCallId: "interrupted" },
    { ...pending, toolCallId: "error", state: "output-error", errorText: "PRIVATE" },
    { ...hit, toolCallId: "limited", output: { status: "budget" } },
    { ...hit, toolCallId: "denied", output: { status: "denied" } },
  ];
  update(problems);
  expect(toggle).not.toHaveTextContent(/No match|PRIVATE/);
  update([hit, ...problems]);
  expect(toggle).toHaveAccessibleName(/1 document · 1 match/);
  expect(toggle).toHaveTextContent("Document lookup failed");
  expect(toggle).toHaveTextContent("Not enough context space");
  expect(toggle).toHaveTextContent("Document access not authorized");
  expect(toggle).toHaveTextContent("Document lookup interrupted");
  expect(toggle).not.toHaveTextContent(/No match|PRIVATE/);
  fireEvent.click(toggle);
  expect(await screen.findByRole("link", { name: "Open original" })).toBeVisible();
});

it("does not fetch earlier hits on auto-expand or refetch them when a new lookup misses", async () => {
  vi.mocked(getKnowledgeSources).mockResolvedValue([source]);
  const update = renderCard([hit, pending], { streaming: true });
  const toggle = screen.getByRole("button", { name: /Searching files/ });
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  update([hit, empty]);
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(getKnowledgeSources).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  expect(await screen.findByRole("link")).toBeVisible();
  update([hit, empty, { ...pending, toolCallId: "other" }]);
  update([hit, empty, { ...empty, toolCallId: "other" }]);
  expect(screen.getByRole("link")).toBeVisible();
  expect(getKnowledgeSources).toHaveBeenCalledTimes(1);
});

it("refreshes the open group for a later hit and a parallel completion between existing hits", async () => {
  const first = Promise.withResolvers<KnowledgeSources>();
  const read = { ...hit, type: "tool-readKnowledge", toolCallId: "read" } as const;
  const readSource = { ...source, toolCallId: "read" };
  const next = { ...hit, toolCallId: "next", output: { status: "found", anchors: [{ ...anchor, start: 100, length: 6 }] } };
  vi.mocked(getKnowledgeSources).mockReturnValueOnce(first.promise).mockResolvedValueOnce([source, readSource])
    .mockResolvedValueOnce([source, { toolCallId: "next", sources: [{ ...passage, offset: 0, length: 6 }] }, readSource]);
  const update = renderCard([hit], { streaming: true });
  fireEvent.click(screen.getByRole("button"));
  update([hit, pending, read]);
  expect(await screen.findByText("13", { selector: "mark" })).toBeVisible();
  first.resolve([source]);
  update([hit, next, read]);
  expect(await screen.findByText("Policy", { selector: "mark" })).toBeVisible();
  expect(screen.getByText("13", { selector: "mark" })).toBeVisible();
  expect(screen.getByRole("listitem")).toBeVisible();
  expect(getKnowledgeSources).toHaveBeenCalledTimes(3);
});

it.each(["tool-searchKnowledge", "tool-readKnowledge"] as const)("revalidates %s sources without showing stale text or substituting files", async (type) => {
  const recheck = Promise.withResolvers<KnowledgeSources>();
  vi.mocked(getKnowledgeSources).mockResolvedValueOnce([source]).mockReturnValueOnce(recheck.promise);
  renderCard([{ ...hit, type }]);
  const toggle = screen.getByRole("button");
  expect(getKnowledgeSources).not.toHaveBeenCalled();
  fireEvent.click(toggle);
  expect(await screen.findByText("terms.pdf · PDF page 3")).toBeVisible();
  expect(getKnowledgeSources).toHaveBeenCalledWith("t", "answer", expect.any(AbortSignal));
  expect(screen.getByText("13", { selector: "mark" })).toBeVisible();
  expect(screen.getByText(/some pages have no extractable text/)).toBeVisible();
  expect(screen.getByRole("link", { name: "Open original" })).toHaveAttribute("href", "/api/assistants/a/knowledge/entry/file");
  fireEvent.click(toggle);
  // A paused refetch is not `isFetching`. Even a same-tick reopen must not
  // expose an unverified excerpt while the browser is offline.
  const offline = type === "tool-readKnowledge";
  if (offline) onlineManager.setOnline(false);
  try {
    fireEvent.click(toggle);
    expect(screen.queryByText(/terms.pdf/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  } finally {
    if (offline) onlineManager.setOnline(true);
  }
  recheck.resolve([{ toolCallId: "call", sources: [offline ? null : { ...passage, documentId: "replacement" }] }]);
  expect(await screen.findByText("Source removed")).toBeVisible();
  expect(screen.queryByRole("link")).not.toBeInTheDocument();
  expect(getKnowledgeSources).toHaveBeenCalledTimes(2);
});
