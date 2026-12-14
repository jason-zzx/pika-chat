import { renderHook, waitFor } from "@testing-library/react";
import type {
  CodeHighlighterPlugin,
  HighlightOptions,
} from "@streamdown/code";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { deferHighlighting, textNeedsMermaid } from "./markdown-plugins";

// Stub the plugin packages: the real modules pull in shiki/katex/mermaid,
// which must never load in the test runtime.
const { mockCreateMathPlugin, mockMermaidModuleLoaded } = vi.hoisted(() => ({
  mockCreateMathPlugin: vi.fn((options: unknown) => ({
    name: "math",
    type: "math",
    options,
  })),
  mockMermaidModuleLoaded: vi.fn(),
}));
vi.mock("@streamdown/code", () => ({
  code: { name: "code", type: "code-highlighter" },
}));
vi.mock("@streamdown/math", () => ({
  createMathPlugin: mockCreateMathPlugin,
}));
vi.mock("@streamdown/cjk", () => ({
  cjk: { name: "cjk" },
}));
vi.mock("@streamdown/mermaid", () => {
  mockMermaidModuleLoaded();
  return {
    mermaid: { name: "mermaid", type: "diagram", language: "mermaid" },
  };
});

describe("textNeedsMermaid", () => {
  it("returns false for plain text", () => {
    expect(textNeedsMermaid("hello **world**")).toBe(false);
  });

  it("returns false for non-mermaid fences", () => {
    expect(textNeedsMermaid("```js\nconsole.log(1)\n```")).toBe(false);
  });

  it("detects a fence at the start of a line", () => {
    expect(textNeedsMermaid("```mermaid\ngraph TD\n```")).toBe(true);
    expect(textNeedsMermaid("intro\n```mermaid\ngraph TD\n```")).toBe(true);
  });

  it("detects fences indented up to 3 spaces", () => {
    expect(textNeedsMermaid("   ```mermaid\ngraph TD\n```")).toBe(true);
  });

  it("rejects 4-space indentation (indented code block in markdown)", () => {
    expect(textNeedsMermaid("    ```mermaid\ngraph TD\n```")).toBe(false);
  });

  it("rejects language identifiers merely prefixed with mermaid", () => {
    expect(textNeedsMermaid("```mermaidjs\ngraph TD\n```")).toBe(false);
  });

  it("allows an info string after the language", () => {
    expect(textNeedsMermaid("```mermaid \ngraph TD\n```")).toBe(true);
  });
});

describe("useStreamdownPlugins", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("starts undefined (plain rendering) then resolves base plugins", async () => {
    const { useStreamdownPlugins } = await import("./markdown-plugins");
    const { result } = renderHook(() => useStreamdownPlugins("hello"));

    expect(result.current).toBeUndefined();
    await waitFor(() => expect(result.current).toBeDefined());

    expect(result.current?.code).toBeDefined();
    expect(result.current?.math).toBeDefined();
    expect(result.current?.cjk).toBeDefined();
    expect(result.current?.mermaid).toBeUndefined();
  });

  it("creates the math plugin with singleDollarTextMath enabled", async () => {
    const { useStreamdownPlugins } = await import("./markdown-plugins");
    const { result } = renderHook(() => useStreamdownPlugins("$E=mc^2$"));
    await waitFor(() => expect(result.current).toBeDefined());

    expect(mockCreateMathPlugin).toHaveBeenCalledWith({
      singleDollarTextMath: true,
    });
  });

  it("does not load the mermaid chunk for text without a mermaid fence", async () => {
    const { useStreamdownPlugins } = await import("./markdown-plugins");
    const { result } = renderHook(() => useStreamdownPlugins("just plain text"));
    await waitFor(() => expect(result.current).toBeDefined());

    expect(mockMermaidModuleLoaded).not.toHaveBeenCalled();
  });

  it("adds the mermaid plugin when the text has a mermaid fence", async () => {
    const { useStreamdownPlugins } = await import("./markdown-plugins");
    const { result } = renderHook(() =>
      useStreamdownPlugins("```mermaid\ngraph TD\n```"),
    );

    await waitFor(() => expect(result.current?.mermaid).toBeDefined());
    expect(result.current?.code).toBeDefined();
    expect(mockMermaidModuleLoaded).toHaveBeenCalledTimes(1);
  });

  it("upgrades when streaming text gains a mermaid fence", async () => {
    const { useStreamdownPlugins } = await import("./markdown-plugins");
    const { result, rerender } = renderHook(
      ({ text }) => useStreamdownPlugins(text),
      { initialProps: { text: "drawing a diagram:" } },
    );
    await waitFor(() => expect(result.current).toBeDefined());
    expect(result.current?.mermaid).toBeUndefined();
    const baseConfig = result.current;

    rerender({ text: "drawing a diagram:\n```mermaid\ngraph TD\n```" });
    await waitFor(() => expect(result.current?.mermaid).toBeDefined());
    expect(result.current).not.toBe(baseConfig);
  });
});

describe("useStreamdownPlugins after the first load", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("hands the loaded plugins to later mounts on their first render", async () => {
    const { useStreamdownPlugins } = await import("./markdown-plugins");
    const first = renderHook(() => useStreamdownPlugins("hello"));
    await waitFor(() => expect(first.result.current).toBeDefined());

    const second = renderHook(() => useStreamdownPlugins("another"));
    expect(second.result.current).toBe(first.result.current);
  });

  it("shares one plugin object between messages with a mermaid fence", async () => {
    const { useStreamdownPlugins } = await import("./markdown-plugins");
    const text = "```mermaid\ngraph TD\n```";
    const first = renderHook(() => useStreamdownPlugins(text));
    await waitFor(() => expect(first.result.current?.mermaid).toBeDefined());

    const second = renderHook(() => useStreamdownPlugins(text));
    expect(second.result.current).toBe(first.result.current);
  });
});

describe("deferHighlighting", () => {
  const result = { tokens: [], fg: "#000", bg: "#fff" };

  function fakeBase() {
    const calls: { code: string; isIncomplete?: boolean }[] = [];
    const cache = new Set<string>();
    const base: CodeHighlighterPlugin = {
      name: "shiki",
      type: "code-highlighter",
      getSupportedLanguages: () => [],
      getThemes: () => ["github-light", "github-dark"],
      supportsLanguage: () => true,
      highlight(options, callback) {
        calls.push({ code: options.code, isIncomplete: options.isIncomplete });
        if (cache.has(options.code)) {
          return result;
        }
        queueMicrotask(() => {
          if (!options.isIncomplete) {
            cache.add(options.code);
          }
          callback?.(result);
        });
        return null;
      },
    };
    return { base, calls };
  }

  const options = (code: string, isIncomplete = false): HighlightOptions => ({
    code,
    isIncomplete,
    language: "ts",
    themes: ["github-light", "github-dark"],
  });

  it("does not highlight on the calling stack, then delivers through the callback", async () => {
    const { base, calls } = fakeBase();
    const plugin = deferHighlighting(base);
    const callback = vi.fn();

    expect(plugin.highlight(options("const a = 1"), callback)).toBeNull();
    expect(calls).toHaveLength(0);

    await waitFor(() => expect(callback).toHaveBeenCalledWith(result));
    expect(calls).toHaveLength(1);
  });

  it("returns an already highlighted block synchronously", async () => {
    const { base } = fakeBase();
    const plugin = deferHighlighting(base);
    const first = vi.fn();
    plugin.highlight(options("const a = 1"), first);
    await waitFor(() => expect(first).toHaveBeenCalled());

    expect(plugin.highlight(options("const a = 1"), vi.fn())).toBe(result);
  });

  it("passes a streaming block straight through", () => {
    const { base, calls } = fakeBase();
    const plugin = deferHighlighting(base);

    plugin.highlight(options("const a", true), vi.fn());
    expect(calls).toEqual([{ code: "const a", isIncomplete: true }]);
  });

  it("works through queued blocks one per idle slot, newest first", async () => {
    const { base, calls } = fakeBase();
    const plugin = deferHighlighting(base);
    const done = vi.fn();
    plugin.highlight(options("top"), done);
    plugin.highlight(options("middle"), done);
    plugin.highlight(options("bottom"), done);

    await waitFor(() => expect(done).toHaveBeenCalledTimes(3));
    expect(calls.map((call) => call.code)).toEqual(["bottom", "middle", "top"]);
  });
});
