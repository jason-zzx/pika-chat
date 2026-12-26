import { describe, expect, it, vi } from "vitest";

const nativeMock = vi.hoisted(() => ({
  getCookie: vi.fn(),
  setCookies: vi.fn(),
}));

vi.mock("../../modules/pika-webview", () => ({
  default: nativeMock,
}));

import {
  apiFetch,
  getSession,
  isServerCompatible,
  setUnauthorizedHandler,
  splitSetCookieHeader,
} from "./api";

describe("api client helpers", () => {
  it("splits combined Set-Cookie headers without breaking Expires dates", () => {
    const raw =
      "session=abc; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT; HttpOnly, pika_embed=mobile; Path=/; SameSite=Lax";
    expect(splitSetCookieHeader(raw)).toEqual([
      "session=abc; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT; HttpOnly",
      "pika_embed=mobile; Path=/; SameSite=Lax",
    ]);
    expect(
      splitSetCookieHeader(
        "a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT, b=2; Path=/",
      ),
    ).toEqual(["a=1; Expires=Wed, 21 Oct 2026 07:28:00 GMT", "b=2; Path=/"]);
  });

  it("gates server compatibility strictly on mobileApi >= 1", () => {
    expect(isServerCompatible({ ok: true, version: "1.3.0", mobileApi: 1 })).toBe(
      true,
    );
    expect(isServerCompatible({ ok: true, version: "1.3.0" })).toBe(false);
    expect(isServerCompatible({ ok: true, version: "1.3.0", mobileApi: 0 })).toBe(
      false,
    );
    expect(isServerCompatible({ ok: false, mobileApi: 1 })).toBe(false);
  });

  it("sends profile cookie with credentials omit, writes back Set-Cookie, and invokes 401 handler", async () => {
    nativeMock.getCookie.mockResolvedValue("better-auth.session_token=tok1");
    nativeMock.setCookies.mockResolvedValue(undefined);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ themeMode: "dark", themePreset: "ocean" }), {
        status: 200,
        headers: {
          "content-type": "application/json",
          "set-cookie":
            "better-auth.session_token=tok2; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT; HttpOnly, pika_embed=mobile; Path=/; SameSite=Lax",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const data = await apiFetch<{ themeMode: string }>(
      "http://localhost:3101",
      "/api/account/preferences",
    );
    expect(data).toEqual({ themeMode: "dark", themePreset: "ocean" });
    expect(fetchMock).toHaveBeenCalledWith(
      "http://localhost:3101/api/account/preferences",
      expect.objectContaining({
        credentials: "omit",
        headers: expect.objectContaining({
          cookie: "better-auth.session_token=tok1",
          origin: "http://localhost:3101",
        }),
      }),
    );
    expect(nativeMock.setCookies).toHaveBeenCalledWith(
      "http://localhost:3101",
      [
        "better-auth.session_token=tok2; Path=/; Expires=Wed, 21 Oct 2026 07:28:00 GMT; HttpOnly",
        "pika_embed=mobile; Path=/; SameSite=Lax",
      ],
    );

    const on401 = vi.fn();
    setUnauthorizedHandler(on401);
    fetchMock.mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }));
    await expect(
      apiFetch("http://localhost:3101", "/api/account/preferences"),
    ).rejects.toMatchObject({ status: 401 });
    expect(on401).toHaveBeenCalledWith("http://localhost:3101");

    setUnauthorizedHandler(null);
    vi.unstubAllGlobals();
  });

  it("parses getSession responses for authenticated, guest, banned, and null sessions", async () => {
    nativeMock.getCookie.mockResolvedValue(null);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("null", {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            user: {
              id: "u1",
              username: "alice",
              role: "admin",
              isAnonymous: false,
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ user: { id: "u2", name: "Banned", banned: true } }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    expect(await getSession("http://localhost:3101")).toBeNull();
    expect(await getSession("http://localhost:3101")).toEqual({
      id: "u1",
      name: "alice",
      role: "admin",
      isGuest: false,
    });
    expect(await getSession("http://localhost:3101")).toBeNull();

    vi.unstubAllGlobals();
  });
});
