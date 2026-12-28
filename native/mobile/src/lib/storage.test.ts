import { describe, expect, it, vi } from "vitest";

vi.mock("../../modules/pika-webview", () => ({
  default: {
    getPref: vi.fn(),
    setPref: vi.fn(),
  },
}));

import { buildThemeCookie, normalizeOrigin, parseServerState } from "./storage";

describe("storage helpers", () => {
  it("normalizes server URLs to scheme + host + port origin", () => {
    expect(normalizeOrigin("http://localhost:3101/chat/1")).toBe(
      "http://localhost:3101",
    );
    expect(normalizeOrigin("chat.example.com/")).toBe(
      "https://chat.example.com",
    );
    expect(normalizeOrigin("  https://192.168.1.10:8443/foo?a=1 ")).toBe(
      "https://192.168.1.10:8443",
    );
    expect(normalizeOrigin("ftp://example.com")).toBeNull();
    expect(normalizeOrigin("")).toBeNull();
  });

  it("parses Capacitor SharedPreferences state JSON safely", () => {
    expect(parseServerState(null)).toEqual({ servers: [], lastServerId: null });
    expect(parseServerState("not json")).toEqual({
      servers: [],
      lastServerId: null,
    });
    expect(
      parseServerState(
        JSON.stringify({
          servers: [
            { id: "s1", name: "Home", url: "http://localhost:3101" },
            { invalid: true },
          ],
          lastServerId: "s1",
        }),
      ),
    ).toEqual({
      servers: [{ id: "s1", name: "Home", url: "http://localhost:3101" }],
      lastServerId: "s1",
    });
  });

  it("builds the theme cookie with the scheme the system mode resolves to", () => {
    const attributes = "; Path=/; Max-Age=31536000; SameSite=Lax";
    expect(buildThemeCookie({ mode: "system", preset: "default" }, true)).toBe(
      `pika_theme=system:dark:default${attributes}`,
    );
    expect(buildThemeCookie({ mode: "system", preset: "default" }, false)).toBe(
      `pika_theme=system:light:default${attributes}`,
    );
    expect(buildThemeCookie({ mode: "dark", preset: "ocean" }, false)).toBe(
      `pika_theme=dark:dark:ocean${attributes}`,
    );
  });
});
