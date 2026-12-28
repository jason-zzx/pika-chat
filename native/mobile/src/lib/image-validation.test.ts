import { describe, expect, it } from "vitest";

import { validateFreeformSize } from "./image-validation";
import { formatRelativeTime } from "./relative-time";

describe("validateFreeformSize", () => {
  it("enforces WxH format and optional constraints", () => {
    expect(validateFreeformSize("1024x768")).toBe(true);
    expect(validateFreeformSize("0x512")).toBe(false);
    expect(validateFreeformSize("1024*768")).toBe(false);
    expect(
      validateFreeformSize("1024x768", {
        divisibleBy: 16,
        ratioMin: 1 / 3,
        ratioMax: 3,
        maxSide: 3840,
      }),
    ).toBe(true);
    expect(validateFreeformSize("1000x1000", { divisibleBy: 16 })).toBe(false);
    expect(validateFreeformSize("4096x1024", { maxSide: 3840 })).toBe(false);
    expect(
      validateFreeformSize("512x512", {
        minPixels: 3_686_400,
        maxPixels: 16_777_216,
      }),
    ).toBe(false);
  });
});

describe("formatRelativeTime", () => {
  const now = Date.UTC(2026, 11, 25, 12, 0, 0);

  it("formats recent and older timestamps cleanly", () => {
    const iso = (ms: number) => new Date(ms).toISOString();
    expect(formatRelativeTime(iso(now - 20_000), "zh", now)).toBe("刚刚");
    expect(formatRelativeTime(iso(now - 20_000), "en", now)).toBe("now");
    expect(formatRelativeTime(iso(now - 5 * 60_000), "zh", now)).toBe("5m");
    expect(formatRelativeTime(iso(now - 3 * 3600_000), "en", now)).toBe("3h");
    expect(formatRelativeTime(iso(now - 26 * 3600_000), "zh", now)).toBe(
      "昨天",
    );
    expect(formatRelativeTime(iso(now - 26 * 3600_000), "en", now)).toBe("1d");
  });
});
