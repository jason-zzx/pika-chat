import { describe, expect, it } from "vitest";

import { buildPreviewDocument, previewKind } from "./artifact-preview";

describe("previewKind", () => {
  it.each([
    ["html", "<p>hi</p>", "html"],
    ["HTML", "<p>hi</p>", "html"],
    ["svg", "<svg></svg>", "svg"],
    ["SVG", "<svg></svg>", "svg"],
    ["xml", '<svg viewBox="0 0 1 1"></svg>', "svg"],
    [
      "XML",
      '<?xml version="1.0"?>\n<!-- a -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "svg11.dtd">\n<!-- b > c -->\n<svg>\n</svg>',
      "svg",
    ],
    ["xml", '<?xml version="1.0"?><note>an <svg> inside</note>', null],
    ["xml", "<svgs></svgs>", null],
    ["js", "<svg></svg>", null],
  ])("%s %j is %s", (language, code, kind) => {
    expect(previewKind(language, code)).toBe(kind);
  });
});

describe("buildPreviewDocument", () => {
  it.each(["html", "svg"] as const)("puts the policy ahead of the %s code", (kind) => {
    const source = buildPreviewDocument(kind, "<svg id='mine'></svg>");
    expect(source.indexOf("Content-Security-Policy")).toBeGreaterThan(-1);
    expect(source.indexOf("Content-Security-Policy")).toBeLessThan(
      source.indexOf("<svg id='mine'>"),
    );
    expect(source.endsWith("<svg id='mine'></svg>")).toBe(true);
  });

  it("allows no host without https", () => {
    const policy = /content="([^"]*)"/.exec(buildPreviewDocument("html", ""))?.[1];
    const hosts = policy?.split(/[;\s]+/).filter((source) => source.includes("."));
    expect(hosts).toContain("https://cdn.jsdelivr.net");
    expect(hosts?.filter((host) => !host.startsWith("https://"))).toEqual([]);
  });
});
