import { describe, expect, it } from "vitest";

import { ftsPhrase, searchableText, splitCjk } from "@/lib/schemas/search";

describe("splitCjk", () => {
  it("puts every CJK character in its own token and leaves other text alone", () => {
    expect(splitCjk("数据库 index 索引").split(/\s+/).filter(Boolean)).toEqual([
      "数",
      "据",
      "库",
      "index",
      "索",
      "引",
    ]);
    expect(splitCjk("かな カナ 한글").replaceAll(" ", "")).toBe("かなカナ한글");
  });
});

describe("ftsPhrase", () => {
  it("prefix-matches the last word only when the query ends in a letter or number", () => {
    expect(ftsPhrase("plann")).toBe('"plann"*');
    expect(ftsPhrase("C++")).toBe('"C++"');
    expect(ftsPhrase("100%")).toBe('"100%"');
    expect(ftsPhrase("索引")).toBe('" 索  引 "*');
  });

  it("doubles embedded quotes and keeps punctuation-only queries a bare phrase", () => {
    expect(ftsPhrase('say "hi"')).toBe('"say ""hi"""');
    expect(ftsPhrase("%")).toBe('"%"');
  });

  it("turns NUL into a separator so the phrase stays terminated", () => {
    expect(ftsPhrase("a\0b")).toBe('"a b"*');
  });
});

describe("searchableText", () => {
  it("joins text parts only", () => {
    expect(
      searchableText([
        { type: "text", text: "a" },
        { type: "reasoning", text: "r" },
        { type: "tool-x", output: { text: "t" } },
        { type: "text", text: 1 },
        "text",
        null,
        { type: "text", text: "b" },
      ]),
    ).toBe("a\nb");
    expect(searchableText({ type: "text", text: "a" })).toBe("");
  });
});
