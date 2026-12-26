import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { oklchToHex, parsePresetPalettes } from "./generate-presets.mjs";

function parseHexRgb(hex) {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function expectCloseHex(actual, expected) {
  expect(actual).toMatch(/^#[0-9a-f]{6}$/);
  const a = parseHexRgb(actual);
  const e = parseHexRgb(expected);
  for (let i = 0; i < 3; i += 1) {
    expect(Math.abs(a[i] - e[i])).toBeLessThanOrEqual(1);
  }
}

describe("generate-presets oklch -> #rrggbb", () => {
  it("converts reference oklch colors within <= 1/255 channel accuracy", () => {
    // Pure sRGB primaries & extremes (exact CSS Color 4 OKLCH coordinates)
    expectCloseHex(oklchToHex("oklch(1 0 0)"), "#ffffff");
    expectCloseHex(oklchToHex("oklch(0 0 0)"), "#000000");
    expectCloseHex(oklchToHex("oklch(0.627955 0.257683 29.233885)"), "#ff0000");
    expectCloseHex(oklchToHex("oklch(0.86644 0.294827 142.495339)"), "#00ff00");
    expectCloseHex(oklchToHex("oklch(0.452014 0.313214 264.052021)"), "#0000ff");
    // Representative tokens from theme-tokens.css
    // destructive light (Tailwind red-600): oklch(0.577 0.245 27.325)
    expectCloseHex(oklchToHex("oklch(0.577 0.245 27.325)"), "#e7000b");
    // paper light --primary: oklch(0.52 0.1 50)
    expectCloseHex(oklchToHex("oklch(0.52 0.1 50)"), "#965630");
    // ocean light --primary: oklch(0.55 0.16 255)
    expectCloseHex(oklchToHex("oklch(0.55 0.16 255)"), "#2171cc");
    // forest light --primary: oklch(0.47 0.1 162)
    expectCloseHex(oklchToHex("oklch(0.47 0.1 162)"), "#0a6c49");
  });

  it("parses all 7 presets in light and dark modes from theme-tokens.css", () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const css = readFileSync(
      join(dir, "../../../src/app/theme-tokens.css"),
      "utf8",
    );
    const palettes = parsePresetPalettes(css);
    expect(Object.keys(palettes).sort()).toEqual([
      "forest",
      "graphite",
      "ocean",
      "paper",
      "rose",
      "teal",
      "violet",
    ]);
    for (const preset of Object.values(palettes)) {
      for (const mode of [preset.light, preset.dark]) {
        for (const value of Object.values(mode)) {
          expect(value).toMatch(/^#[0-9a-f]{6}$/);
        }
      }
    }
  });
});
