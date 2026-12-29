import { describe, expect, it } from "vitest";

import {
  buildDynamicCss,
  deriveColorTokens,
  hexWithAlpha,
  mixHex,
  toRgbHex,
} from "./dynamic-tokens";

describe("dynamic-tokens", () => {
  it("strips FF alpha from #RRGGBBAA into clean #rrggbb", () => {
    expect(toRgbHex("#1A2B3CFF")).toBe("#1a2b3c");
    expect(toRgbHex("#ABCDEF")).toBe("#abcdef");
  });

  it("formats hexWithAlpha and opaque mixHex cleanly", () => {
    expect(hexWithAlpha("#2171ccff", 0.1)).toBe("rgba(33, 113, 204, 0.1)");
    expect(mixHex("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mixHex("#ff0000", "#ffffff", 0.1)).toBe("#ffe6e6");
  });

  it("serializes Material You colors with clean light card/popover surface", () => {
    const sample = {
      surface: "#F8FAF5FF",
      onSurface: "#191D18FF",
      onSurfaceVariant: "#434840FF",
      surfaceContainerLowest: "#FFFFFFFF",
      surfaceContainerLow: "#F2F5EFFF",
      surfaceContainer: "#ECEFE9FF",
      surfaceContainerHigh: "#E6EAE3FF",
      secondaryContainer: "#DDEEEEFF",
      onSecondaryContainer: "#123434FF",
      outlineVariant: "#C3C8BCFF",
      primary: "#35564AFF",
      onPrimary: "#FFFFFFFF",
      error: "#E7000BFF",
    } as const;

    const lightCss = buildDynamicCss(sample, "light");
    expect(lightCss).toContain(":root,.dark{--background:#f8faf5;");
    expect(lightCss).toContain("--card:#ffffff;");
    expect(lightCss).toContain("--popover:#ffffff;");
    expect(lightCss).toContain("--primary:#35564a;");
    expect(lightCss).toContain("--destructive:#e7000b;}");

    const darkCss = buildDynamicCss(sample, "dark");
    expect(darkCss).toContain("--card:#f2f5ef;");
    expect(darkCss).toContain("--popover:#f2f5ef;");

    // Native cards and sheets have the same color as embedded ones.
    const light = deriveColorTokens(sample, "light");
    expect(toRgbHex(light.surfaceContainerLow)).toBe("#ffffff");
    expect(toRgbHex(light.sheetBg)).toBe("#ffffff");
    const dark = deriveColorTokens(sample, "dark");
    expect(toRgbHex(dark.surfaceContainerLow)).toBe("#f2f5ef");
    expect(toRgbHex(dark.sheetBg)).toBe("#f2f5ef");
  });
});
