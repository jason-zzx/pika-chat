import { describe, expect, it } from "vitest";

import { safeShareReturnPath } from "./return-path";

describe("safeShareReturnPath", () => {
  it.each(["/s/shr_x", "/s/AbC-123_z"])("accepts %s", (value) => {
    expect(safeShareReturnPath(value)).toBe(value);
  });

  it.each([
    undefined,
    "",
    "//evil.example",
    "/s/a/b",
    "/s/",
    "https://evil.example/s/shr_x",
    "/settings",
    "/s/shr_x?x=1",
    "/s/shr_x/../..",
  ])("rejects %s", (value) => {
    expect(safeShareReturnPath(value)).toBeUndefined();
  });
});
