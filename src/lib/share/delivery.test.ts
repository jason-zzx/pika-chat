import { afterEach, describe, expect, it, vi } from "vitest";

import { shareLink } from "./delivery";

describe("shareLink", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("truncates a long title to the native host limit", async () => {
    const native = vi.fn();
    vi.stubGlobal("window", { pikaNative: { shareLink: native } });

    await shareLink({ title: "x".repeat(600), url: "https://example.com/s/1" });

    expect(native).toHaveBeenCalledWith({
      title: `${"x".repeat(499)}…`,
      url: "https://example.com/s/1",
    });
  });
});
