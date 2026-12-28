import { describe, expect, it } from "vitest";

import { buildDynamicCss, toRgbHex } from "./dynamic-tokens";

describe("dynamic-tokens", () => {
  it("strips FF alpha from #RRGGBBAA into clean #rrggbb", () => {
    expect(toRgbHex("#1A2B3CFF")).toBe("#1a2b3c");
    expect(toRgbHex("#ABCDEF")).toBe("#abcdef");
  });

  it("serializes Material You colors into a :root,.dark CSS rule with 6-digit hex", () => {
    const css = buildDynamicCss({
      surface: "#FAFAFAFF",
      onSurface: "#111111FF",
      onSurfaceVariant: "#555555FF",
      surfaceContainerLow: "#F4F4F4FF",
      surfaceContainer: "#EFEFEFFF",
      surfaceContainerHigh: "#E5E5E5FF",
      secondaryContainer: "#DDEEEEFF",
      onSecondaryContainer: "#123434FF",
      outlineVariant: "#CCCCCCFF",
      primary: "#35564AFF",
      onPrimary: "#FFFFFFFF",
      error: "#E7000BFF",
    });
    expect(css).toContain(":root,.dark{--background:#fafafa;");
    expect(css).toContain("--primary:#35564a;");
    expect(css).toContain("--destructive:#e7000b;}");
  });
});
