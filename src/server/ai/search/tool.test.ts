import { afterEach, describe, expect, it, vi } from "vitest";

import { searchWebToolInputSchema } from "@/lib/schemas/search-provider";
import {
  buildSearchTools,
  createFetchPageTool,
  createSearchWebTool,
  createSourceNumbering,
} from "@/server/ai/search/tool";
import type { SearchProviderCredential } from "@/server/services/search-provider.service";

function stubFetch(
  handler: (url: string, init?: RequestInit) => Response | Promise<Response>,
): void {
  const mock = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    return Promise.resolve(handler(url, init));
  }) as typeof fetch;
  vi.stubGlobal("fetch", mock);
}

function queryFromInit(init?: RequestInit): string {
  return searchWebToolInputSchema.parse(JSON.parse(String(init?.body))).query;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const credentials: SearchProviderCredential[] = [
  { provider: "tavily", apiKey: "tavily-key", baseUrl: null },
  { provider: "exa", apiKey: "exa-key", baseUrl: null },
];

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("createSearchWebTool", () => {
  const searchTool = (creds: SearchProviderCredential[]) =>
    createSearchWebTool(creds, { numbering: createSourceNumbering() });

  it("returns the serving provider and results on success", async () => {
    stubFetch(() =>
      jsonResponse({
        results: [
          {
            title: "A",
            url: "https://a.example",
            content: "snippet",
            published_date: "2026-09-10",
          },
        ],
      }),
    );
    const searchWeb = searchTool(credentials);

    const output = await searchWeb.execute?.(
      { query: "pika" },
      { toolCallId: "call-1", messages: [], context: {} },
    );

    expect(output).toEqual({
      provider: "tavily",
      query: "pika",
      results: [
        {
          title: "A",
          url: "https://a.example",
          snippet: "snippet",
          publishedDate: "2026-09-10",
          num: 1,
        },
      ],
    });
  });

  it("falls back to the second provider and reports which one served", async () => {
    stubFetch((url) =>
      url.includes("tavily")
        ? jsonResponse({ error: "unauthorized" }, 401)
        : jsonResponse({
            results: [{ title: "B", url: "https://b.example", text: "text" }],
          }),
    );
    const searchWeb = searchTool(credentials);

    const output = await searchWeb.execute?.(
      { query: "pika" },
      { toolCallId: "call-1", messages: [], context: {} },
    );

    expect(output).toMatchObject({ provider: "exa" });
  });

  it("returns a graceful error output (not a throw) when every provider fails", async () => {
    stubFetch(() => jsonResponse({ error: "down" }, 500));
    const searchWeb = searchTool(credentials);

    const output = await searchWeb.execute?.(
      { query: "pika" },
      { toolCallId: "call-1", messages: [], context: {} },
    );

    expect(output).toEqual({
      error: "search_failed",
      attemptedProviders: ["tavily", "exa"],
    });
  });

  it("returns search_failed without calling any provider when no credentials", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const searchWeb = searchTool([]);

    const output = await searchWeb.execute?.(
      { query: "pika" },
      { toolCallId: "call-1", messages: [], context: {} },
    );

    expect(output).toEqual({ error: "search_failed", attemptedProviders: [] });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("createFetchPageTool", () => {
  const fetchTool = (creds: SearchProviderCredential[]) =>
    createFetchPageTool(creds, { numbering: createSourceNumbering() });

  it("returns the serving provider and normalized page content on success", async () => {
    stubFetch(() =>
      jsonResponse({
        results: [
          { url: "https://a.example", raw_content: "full page text" },
        ],
        failed_results: [],
      }),
    );
    const fetchPage = fetchTool(credentials);

    const output = await fetchPage.execute?.(
      { url: "https://a.example" },
      { toolCallId: "call-1", messages: [], context: {} },
    );

    expect(output).toEqual({
      provider: "tavily",
      num: 1,
      url: "https://a.example",
      content: "full page text",
      truncated: false,
    });
  });

  it("skips non-fetch-capable providers (brave) when walking the chain", async () => {
    const fetchSpy = vi.fn<(input: RequestInfo | URL) => Promise<Response>>(
      () => Promise.resolve(jsonResponse({ error: "down" }, 500)),
    );
    vi.stubGlobal("fetch", fetchSpy as unknown as typeof fetch);
    const fetchPage = fetchTool([
      { provider: "brave", apiKey: "brave-key", baseUrl: null },
      { provider: "exa", apiKey: "exa-key", baseUrl: null },
    ]);

    const output = await fetchPage.execute?.(
      { url: "https://a.example" },
      { toolCallId: "call-1", messages: [], context: {} },
    );

    expect(output).toEqual({
      error: "fetch_failed",
      attemptedProviders: ["exa"],
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("api.exa.ai");
  });

  it("returns a graceful error output (not a throw) when every provider fails", async () => {
    stubFetch(() => jsonResponse({ error: "down" }, 500));
    const fetchPage = fetchTool(credentials);

    const output = await fetchPage.execute?.(
      { url: "https://a.example" },
      { toolCallId: "call-1", messages: [], context: {} },
    );

    expect(output).toEqual({
      error: "fetch_failed",
      attemptedProviders: ["tavily", "exa"],
    });
  });
});

describe("buildSearchTools", () => {
  it("registers fetchPage when a fetch-capable provider is configured", () => {    const tools = buildSearchTools([
      { provider: "brave", apiKey: "brave-key", baseUrl: null },
      { provider: "tavily", apiKey: "tavily-key", baseUrl: null },
    ]);

    expect(Object.keys(tools).sort()).toEqual(["fetchPage", "searchWeb"]);
  });

  it("omits fetchPage when only brave is configured", () => {
    const tools = buildSearchTools([
      { provider: "brave", apiKey: "brave-key", baseUrl: null },
    ]);

    expect(Object.keys(tools)).toEqual(["searchWeb"]);
  });

  it("points searchWeb at fetchPage in its description only when fetchPage exists", () => {
    const withFetch = buildSearchTools(credentials);
    const braveOnly = buildSearchTools([
      { provider: "brave", apiKey: "brave-key", baseUrl: null },
    ]);

    expect(withFetch.searchWeb?.description).toContain("fetchPage");
    expect(braveOnly.searchWeb?.description).not.toContain("fetchPage");
  });
});

describe("source numbering (R14)", () => {
  const executeOptions = { toolCallId: "call-1", messages: [], context: {} };

  it("numbers served results from one counter shared across both tools", async () => {
    stubFetch((url) =>
      url.includes("/extract")
        ? jsonResponse({
            results: [
              { url: "https://a.example/page", raw_content: "page text" },
            ],
            failed_results: [],
          })
        : jsonResponse({
            results: [
              { title: "A", url: "https://a.example", content: "snippet a" },
              { title: "B", url: "https://b.example", content: "snippet b" },
            ],
          }),
    );
    const tools = buildSearchTools(credentials);

    const firstSearch = await tools.searchWeb?.execute?.(
      { query: "one" },
      executeOptions,
    );
    const fetched = await tools.fetchPage?.execute?.(
      { url: "https://a.example/page" },
      executeOptions,
    );
    const secondSearch = await tools.searchWeb?.execute?.(
      { query: "two" },
      executeOptions,
    );

    // Execution order across both tools within the turn: 1-2 from the first
    // search, 3 from the fetch, 4-5 from the second search — all unique.
    expect(firstSearch).toMatchObject({ results: [{ num: 1 }, { num: 2 }] });
    expect(fetched).toMatchObject({ num: 3 });
    expect(secondSearch).toMatchObject({ results: [{ num: 4 }, { num: 5 }] });
  });

  it("stamps no nums on error outputs", async () => {
    stubFetch(() => jsonResponse({ error: "down" }, 500));
    const tools = buildSearchTools(credentials);

    const searchOutput = await tools.searchWeb?.execute?.(
      { query: "x" },
      executeOptions,
    );
    const fetchOutput = await tools.fetchPage?.execute?.(
      { url: "https://a.example" },
      executeOptions,
    );

    expect(searchOutput).toEqual({
      error: "search_failed",
      attemptedProviders: ["tavily", "exa"],
    });
    expect(fetchOutput).toEqual({
      error: "fetch_failed",
      attemptedProviders: ["tavily", "exa"],
    });
  });

  it("numbers concurrent searchWeb calls in invocation order even when later calls resolve first", async () => {
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    const started: string[] = [];
    stubFetch((_, init) => {
      const query = queryFromInit(init);
      started.push(query);
      return query === "first" ? first.promise : second.promise;
    });
    const tools = buildSearchTools(credentials.slice(0, 1));

    const firstPromise = tools.searchWeb?.execute?.(
      { query: "first" },
      executeOptions,
    );
    const secondPromise = tools.searchWeb?.execute?.(
      { query: "second" },
      executeOptions,
    );

    // Both HTTP calls must be in flight concurrently before either resolves.
    await Promise.resolve();
    expect(started).toEqual(["first", "second"]);

    second.resolve(
      jsonResponse({
        results: [
          { title: "S1", url: "https://s1.example", content: "s1" },
          { title: "S2", url: "https://s2.example", content: "s2" },
        ],
      }),
    );
    await Promise.resolve();
    first.resolve(
      jsonResponse({
        results: [
          { title: "F1", url: "https://f1.example", content: "f1" },
          { title: "F2", url: "https://f2.example", content: "f2" },
        ],
      }),
    );

    const [firstOutput, secondOutput] = await Promise.all([
      firstPromise,
      secondPromise,
    ]);
    expect(firstOutput).toMatchObject({
      query: "first",
      results: [{ num: 1 }, { num: 2 }],
    });
    expect(secondOutput).toMatchObject({
      query: "second",
      results: [{ num: 3 }, { num: 4 }],
    });
  });

  it("orders concurrent searchWeb and fetchPage calls by invocation order when fetch finishes first", async () => {
    const searchDeferred = Promise.withResolvers<Response>();
    const fetchDeferred = Promise.withResolvers<Response>();
    stubFetch((url) =>
      url.includes("/extract") ? fetchDeferred.promise : searchDeferred.promise,
    );
    const tools = buildSearchTools(credentials.slice(0, 1));

    const searchPromise = tools.searchWeb?.execute?.(
      { query: "one" },
      executeOptions,
    );
    const fetchPromise = tools.fetchPage?.execute?.(
      { url: "https://a.example/page" },
      executeOptions,
    );

    fetchDeferred.resolve(
      jsonResponse({
        results: [{ url: "https://a.example/page", raw_content: "page text" }],
        failed_results: [],
      }),
    );
    await Promise.resolve();
    searchDeferred.resolve(
      jsonResponse({
        results: [
          { title: "A", url: "https://a.example", content: "snippet a" },
          { title: "B", url: "https://b.example", content: "snippet b" },
        ],
      }),
    );

    const [searchOutput, fetchOutput] = await Promise.all([
      searchPromise,
      fetchPromise,
    ]);
    expect(searchOutput).toMatchObject({ results: [{ num: 1 }, { num: 2 }] });
    expect(fetchOutput).toMatchObject({ num: 3 });
  });

  it("does not leave gaps or let later calls overtake when a middle call fails or an earlier call aborts", async () => {
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    const third = Promise.withResolvers<Response>();
    const aborted = Promise.withResolvers<Response>();
    const afterAbort = Promise.withResolvers<Response>();
    const pendingByQuery = new Map([
      ["one", first],
      ["two", second],
      ["three", third],
      ["abort-me", aborted],
      ["after-abort", afterAbort],
    ]);
    stubFetch((_, init) => {
      const query = queryFromInit(init);
      return (
        pendingByQuery.get(query)?.promise ??
        Promise.reject(new Error(`unexpected query: ${query}`))
      );
    });
    const tools = buildSearchTools(credentials.slice(0, 1));

    const p1 = tools.searchWeb?.execute?.({ query: "one" }, executeOptions);
    const p2 = tools.searchWeb?.execute?.({ query: "two" }, executeOptions);
    const p3 = tools.searchWeb?.execute?.({ query: "three" }, executeOptions);

    // #2 fails first, #3 succeeds second, #1 succeeds last.
    second.resolve(jsonResponse({ error: "down" }, 500));
    await Promise.resolve();
    third.resolve(
      jsonResponse({
        results: [
          { title: "T1", url: "https://t1.example", content: "t1" },
          { title: "T2", url: "https://t2.example", content: "t2" },
        ],
      }),
    );
    await Promise.resolve();
    first.resolve(
      jsonResponse({
        results: [
          { title: "O1", url: "https://o1.example", content: "o1" },
          { title: "O2", url: "https://o2.example", content: "o2" },
        ],
      }),
    );

    const [out1, out2, out3] = await Promise.all([p1, p2, p3]);
    expect(out1).toMatchObject({ results: [{ num: 1 }, { num: 2 }] });
    expect(out2).toEqual({
      error: "search_failed",
      attemptedProviders: ["tavily"],
    });
    expect(out3).toMatchObject({ results: [{ num: 3 }, { num: 4 }] });

    // An earlier AbortError must also release its slot so a later call finishes.
    const pAbort = tools.searchWeb?.execute?.(
      { query: "abort-me" },
      executeOptions,
    );
    const pAfter = tools.searchWeb?.execute?.(
      { query: "after-abort" },
      executeOptions,
    );

    afterAbort.resolve(
      jsonResponse({
        results: [{ title: "AA", url: "https://aa.example", content: "aa" }],
      }),
    );
    await Promise.resolve();
    aborted.reject(Object.assign(new Error("aborted"), { name: "AbortError" }));

    await expect(pAbort).rejects.toThrow("aborted");
    expect(await pAfter).toMatchObject({ results: [{ num: 5 }] });
  });
});
