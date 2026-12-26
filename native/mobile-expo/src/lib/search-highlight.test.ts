import { describe, expect, it } from "vitest";

import { buildHighlightSpans, searchTerms } from "./search-highlight";

describe("search-highlight", () => {
  it("parses keywords and exact quoted phrases", () => {
    expect(searchTerms("  expo   mobile ")).toEqual(["expo", "mobile"]);
    expect(searchTerms('"exact phrase"')).toEqual(["exact phrase"]);
    expect(searchTerms("   ")).toEqual([]);
  });

  it("highlights matched words and CJK characters", () => {
    const spans = buildHighlightSpans("使用 Expo 迁移移动端", "Expo 迁移");
    expect(spans).toEqual([
      { text: "使用 ", highlighted: false },
      { text: "Expo", highlighted: true },
      { text: " ", highlighted: false },
      { text: "迁移", highlighted: true },
      { text: "移动端", highlighted: false },
    ]);
  });

  it("windows long titles around the match", () => {
    const longTitle = `${"A".repeat(40)} TargetKeyword ${"B".repeat(40)}`;
    const spans = buildHighlightSpans(longTitle, "TargetKeyword", true);
    const joined = spans.map((s) => s.text).join("");
    expect(joined).toContain("TargetKeyword");
    expect(joined.startsWith("…")).toBe(true);
    expect(spans.some((s) => s.highlighted && s.text === "TargetKeyword")).toBe(
      true,
    );
  });
});
