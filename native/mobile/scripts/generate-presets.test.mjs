import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { deriveColorTokens, mixHex } from "../src/theme/dynamic-tokens";
import { oklchToHex, parsePresetPalettes } from "./generate-presets.mjs";

function parseHexRgb(hex) {
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function rgbDistance(hexA, hexB) {
  const [r1, g1, b1] = parseHexRgb(hexA);
  const [r2, g2, b2] = parseHexRgb(hexB);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

function relativeLuminance(hex) {
  const [r, g, b] = parseHexRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(hexA, hexB) {
  const lA = relativeLuminance(hexA);
  const lB = relativeLuminance(hexB);
  return (Math.max(lA, lB) + 0.05) / (Math.min(lA, lB) + 0.05);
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

  it("parses all 7 presets with clean card/sheet hierarchy, dark separation, and WCAG AA contrast", () => {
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

    for (const [name, preset] of Object.entries(palettes)) {
      // Light cards use clean surfaceContainerLowest (--card), distinct from tinted surfaceContainer (--sidebar).
      expect(preset.light.surfaceContainerLow, `${name}.light`).toBe(
        preset.light.surfaceContainerLowest,
      );
      expect(preset.light.surfaceContainerLow, `${name}.light`).not.toBe(
        preset.light.surfaceContainer,
      );

      // Dark primaryContainer must be clearly separated from surfaceContainerHigh (prevents invisible graphite.dark pills).
      expect(
        rgbDistance(
          preset.dark.primaryContainer,
          preset.dark.surfaceContainerHigh,
        ),
        `${name}.dark primaryContainer separation`,
      ).toBeGreaterThanOrEqual(25);

      for (const [schemeName, mode] of [
        ["light", preset.light],
        ["dark", preset.dark],
      ]) {
        const label = `${name}.${schemeName}`;
        for (const value of Object.values(mode)) {
          expect(value, label).toMatch(/^#[0-9a-f]{6}$/);
        }

        // The tokens the screens really use, from the same function as PikaThemeProvider.
        const derived = deriveColorTokens(mode, schemeName);
        const washAlpha = Number(derived.activeWash.match(/([\d.]+)\)$/)[1]);

        for (const [pair, fg, bg] of [
          ["onPrimaryContainer", mode.onPrimaryContainer, mode.primaryContainer],
          ["onErrorContainer", mode.onErrorContainer, mode.errorContainer],
          // Section headers and secondary text on the page, on cards, in sheets and in filled chips.
          ["header/surface", mode.onSurfaceVariant, mode.surface],
          ["secondary/card", mode.onSurfaceVariant, derived.surfaceContainerLow],
          ["secondary/sheet", mode.onSurfaceVariant, derived.sheetBg],
          ["secondary/chip", mode.onSurfaceVariant, mode.surfaceContainerHigh],
          // Selected rows: every text is onSurface on the wash, over the page and in sheets.
          [
            "selected/surface",
            mode.onSurface,
            mixHex(mode.primary, mode.surface, washAlpha),
          ],
          ["selected/sheet", mode.onSurface, derived.activeWashOpaque],
        ]) {
          expect(contrastRatio(fg, bg), `${label} ${pair}`).toBeGreaterThanOrEqual(
            4.5,
          );
        }
      }
    }
  });
});
