import { describe, expect, it } from "vitest";

import { truncateForHost } from "./truncate-for-host";

describe("truncateForHost", () => {
  it("returns text that already fits", () => {
    expect(truncateForHost("a".repeat(200), 200)).toBe("a".repeat(200));
  });

  it("ends in an ellipsis within the limit", () => {
    const out = truncateForHost("a".repeat(300), 200);
    expect(out).toBe(`${"a".repeat(199)}…`);
    expect(out.length).toBe(200);
  });

  it("never splits a surrogate pair", () => {
    const out = truncateForHost(`${"a".repeat(198)}😀😀`, 200);
    expect(out).toBe(`${"a".repeat(198)}…`);
    expect(out.length).toBeLessThanOrEqual(200);
    expect(encodeURIComponent(out)).toBeTruthy();
  });
});
