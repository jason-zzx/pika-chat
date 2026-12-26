import { beforeEach, describe, expect, it, vi } from "vitest";

import { AppError } from "@/server/errors";

const { requireActor, getUserThemePreference, updateUserThemePreference } =
  vi.hoisted(() => ({
    requireActor: vi.fn(),
    getUserThemePreference: vi.fn(),
    updateUserThemePreference: vi.fn(),
  }));

vi.mock("@/server/auth/actor", () => ({ requireActor }));
vi.mock("@/server/services/user-preferences.service", () => ({
  getUserThemePreference,
  updateUserThemePreference,
}));

import { GET, PATCH } from "./route";

const actor = { userId: "u1", role: "user" as const, name: "User" };

function getRequest(): Request {
  return new Request("http://test/api/account/preferences", { method: "GET" });
}

function patchRequest(body: unknown): Request {
  return new Request("http://test/api/account/preferences", {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  requireActor.mockResolvedValue(actor);
});

describe("GET /api/account/preferences", () => {
  it("returns the signed-in user's theme preference", async () => {
    getUserThemePreference.mockResolvedValue({
      mode: "dark",
      preset: "forest",
    });
    const response = await GET(getRequest());
    expect(response.status).toBe(200);
    expect(getUserThemePreference).toHaveBeenCalledWith("u1");
    await expect(response.json()).resolves.toEqual({
      themeMode: "dark",
      themePreset: "forest",
    });
  });

  it("401s when unauthenticated", async () => {
    requireActor.mockRejectedValue(
      new AppError("UNAUTHENTICATED", 401, "auth.required"),
    );
    const response = await GET(getRequest());
    expect(response.status).toBe(401);
    expect(getUserThemePreference).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "UNAUTHENTICATED", messageKey: "auth.required" },
    });
  });
});

describe("PATCH /api/account/preferences", () => {
  it("updates the preference for the signed-in user", async () => {
    updateUserThemePreference.mockResolvedValue({
      mode: "dark",
      preset: "ocean",
    });
    const response = await PATCH(
      patchRequest({ themeMode: "dark", themePreset: "ocean" }),
    );
    expect(response.status).toBe(200);
    expect(updateUserThemePreference).toHaveBeenCalledWith("u1", {
      themeMode: "dark",
      themePreset: "ocean",
    });
    await expect(response.json()).resolves.toEqual({
      themeMode: "dark",
      themePreset: "ocean",
    });
  });

  it("400s on an invalid mode", async () => {
    const response = await PATCH(patchRequest({ themeMode: "neon" }));
    expect(response.status).toBe(400);
    expect(updateUserThemePreference).not.toHaveBeenCalled();
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "VALIDATION_FAILED" },
    });
  });

  it("400s on an invalid preset", async () => {
    const response = await PATCH(patchRequest({ themePreset: "neon" }));
    expect(response.status).toBe(400);
    expect(updateUserThemePreference).not.toHaveBeenCalled();
  });

  it("400s on an empty patch", async () => {
    const response = await PATCH(patchRequest({}));
    expect(response.status).toBe(400);
    expect(updateUserThemePreference).not.toHaveBeenCalled();
  });

  it("401s when unauthenticated", async () => {
    requireActor.mockRejectedValue(
      new AppError("UNAUTHENTICATED", 401, "auth.required"),
    );
    const response = await PATCH(
      patchRequest({ themeMode: "dark", themePreset: "default" }),
    );
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "UNAUTHENTICATED", messageKey: "auth.required" },
    });
  });
});
