import { describe, expect, it } from "vitest";

import type { ChatUIMessage } from "@/lib/schemas/chat";

import { collectCitationSources } from "./citation-sources";

function searchOutputPart(output: unknown) {
  return {
    type: "tool-searchWeb" as const,
    toolCallId: "call-search",
    state: "output-available" as const,
    input: { query: "pika" },
    output,
  };
}

function searchInputPart() {
  return {
    type: "tool-searchWeb" as const,
    toolCallId: "call-search",
    state: "input-available" as const,
    input: { query: "pika" },
  };
}

function fetchPart(output: unknown) {
  return {
    type: "tool-fetchPage" as const,
    toolCallId: "call-fetch",
    state: "output-available" as const,
    input: { url: "https://a.example/page" },
    output,
  };
}

describe("collectCitationSources", () => {
  it("collects numbered sources from search and fetch parts in part order", () => {
    const parts = [
      { type: "text" as const, text: "looking it up" },
      searchOutputPart({
        provider: "tavily",
        query: "pika",
        results: [
          { title: "A", url: "https://a.example", snippet: "s", num: 1 },
          { title: "B", url: "https://b.example", snippet: "s", num: 2 },
        ],
      }),
      fetchPart({
        provider: "tavily",
        num: 3,
        url: "https://a.example/page",
        title: "Page A",
        content: "full text",
        truncated: false,
      }),
    ] satisfies ChatUIMessage["parts"];

    expect(collectCitationSources(parts)).toEqual([
      { num: 1, title: "A", url: "https://a.example", provider: "tavily" },
      { num: 2, title: "B", url: "https://b.example", provider: "tavily" },
      {
        num: 3,
        title: "Page A",
        url: "https://a.example/page",
        provider: "tavily",
      },
    ]);
  });

  it("falls back to the URL as the fetch source title", () => {
    const parts = [
      fetchPart({
        provider: "exa",
        num: 1,
        url: "https://a.example/page",
        content: "text",
        truncated: true,
      }),
    ] satisfies ChatUIMessage["parts"];

    expect(collectCitationSources(parts)).toEqual([
      {
        num: 1,
        title: "https://a.example/page",
        url: "https://a.example/page",
        provider: "exa",
      },
    ]);
  });

  it("skips error outputs, unfinished parts, and legacy results without num", () => {
    const parts = [
      searchOutputPart({
        error: "search_failed",
        attemptedProviders: ["tavily"],
      }),
      searchInputPart(),
      searchOutputPart({
        provider: "tavily",
        query: "pika",
        // Pre-R14 persisted rows: no num on results.
        results: [{ title: "Old", url: "https://old.example", snippet: "s" }],
      }),
      fetchPart({ error: "fetch_failed", attemptedProviders: ["tavily"] }),
    ] satisfies ChatUIMessage["parts"];

    expect(collectCitationSources(parts)).toBeUndefined();
  });

  it("sorts collected sources ascending by num even when persisted parts are inverted", () => {
    const parts = [
      searchOutputPart({
        provider: "tavily",
        query: "first",
        results: [
          { title: "Three", url: "https://3.example", snippet: "s", num: 3 },
          { title: "Four", url: "https://4.example", snippet: "s", num: 4 },
        ],
      }),
      searchOutputPart({
        provider: "tavily",
        query: "second",
        results: [
          { title: "One", url: "https://1.example", snippet: "s", num: 1 },
          { title: "Two", url: "https://2.example", snippet: "s", num: 2 },
        ],
      }),
    ] satisfies ChatUIMessage["parts"];

    expect(collectCitationSources(parts)).toEqual([
      { num: 1, title: "One", url: "https://1.example", provider: "tavily" },
      { num: 2, title: "Two", url: "https://2.example", provider: "tavily" },
      { num: 3, title: "Three", url: "https://3.example", provider: "tavily" },
      { num: 4, title: "Four", url: "https://4.example", provider: "tavily" },
    ]);
  });
});
