import { describe, expect, it } from "vitest";

import { imageCardScale } from "./image-card";

describe("imageCardScale", () => {
  it("renders short content at 2x", () => {
    expect(imageCardScale(2_000)).toBe(2);
  });

  it("reduces the ratio for tall content", () => {
    const scale = imageCardScale(12_000);
    expect(scale).toBeGreaterThan(1);
    expect(scale).toBeLessThan(2);
    expect(480 * scale * 12_000 * scale).toBeLessThanOrEqual(16_777_216);
  });

  it("falls below 1 past the floor", () => {
    expect(imageCardScale(40_000)).toBeLessThan(1);
  });
});
