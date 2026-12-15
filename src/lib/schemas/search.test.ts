import { describe, expect, it } from "vitest";

import { ftsPhrase, ftsQuery, searchableText, searchTerms, splitCjk, windowAroundMatch } from "@/lib/schemas/search";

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

it("quotes each distinct term for MATCH and preserves whitespace inside a whole-query phrase", () => {
  const terms = searchTerms('  雾桥项目　\tC++  OR c++ a"b ');
  expect(terms).toEqual(["雾桥项目", "c++", "OR", 'a"b']);
  expect(ftsQuery(terms)).toBe('" 雾  桥  项  目 "* AND "c++" AND "OR"* AND "a""b"*');
  expect(searchTerms(' "plan  b" ')).toEqual(["plan  b"]);
  expect(searchTerms('"　 "')).toEqual([]);
});

it("uses the best partial cover when all words cannot fit, sacrificing head context first", () => {
  const text = "甲" + "隔".repeat(30) + "乙" + "隔".repeat(30) + "丙123456甲";
  expect(windowAroundMatch(text, "甲 乙 丙", { head: 4, total: 8 })).toBe("…丙123456甲");
});

it("does not split supplementary characters on either side of a keyword window", () => {
  const excerpt = windowAroundMatch("😀xyz甲乙🔔", "甲 乙", { head: 4, total: 7 });
  expect(excerpt).toContain("甲乙");
  expect(excerpt).not.toMatch(/[\uD800-\uDFFF]/u);
  for (const query of ["", "not found", "甲 乙"]) {
    expect(windowAroundMatch("甲乙🔔xyz", query, { head: 1, total: 3 })).not.toMatch(/[\uD800-\uDFFF]/u);
  }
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
