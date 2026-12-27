import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../../modules/pika-webview", () => ({ default: {} }));

import { fetchNewerRelease, isNewerRelease } from "./updates";

const RELEASE_URL =
  "https://github.com/jason-zzx/pika-chat/releases/tag/v1.5.0";

describe("updates", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("compares release versions", () => {
    expect(isNewerRelease("v1.10.0", "1.9.0")).toBe(true);
    expect(isNewerRelease("v1.3.1", "1.3.0")).toBe(true);
    expect(isNewerRelease("v2.0.0", "1.9.9")).toBe(true);
    expect(isNewerRelease("v1.4.0", "1.4.0-rc.1")).toBe(true);
    expect(isNewerRelease("v1.4.0", "1.4.0")).toBe(false);
    expect(isNewerRelease("v1.2.9", "1.3.0")).toBe(false);
  });

  it("returns a newer release, null when up to date, and rejects on HTTP errors", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ tag_name: "v1.5.0", html_url: RELEASE_URL }),
        ),
    );
    vi.stubGlobal("fetch", fetchMock);

    expect(await fetchNewerRelease("1.3.0")).toEqual({
      version: "1.5.0",
      url: RELEASE_URL,
    });
    expect(await fetchNewerRelease("1.5.0")).toBeNull();

    fetchMock.mockResolvedValueOnce(new Response("", { status: 403 }));
    await expect(fetchNewerRelease("1.3.0")).rejects.toThrow("403");
  });
});
