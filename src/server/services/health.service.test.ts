import { describe, expect, it, vi } from "vitest";

import pkg from "../../../package.json";

const isDemoModeMock = vi.hoisted(() => vi.fn(() => false));

vi.mock("@/server/db/client", () => ({
  getDb: () => ({ get: () => ({ 1: 1 }) }),
}));

vi.mock("@/server/env", () => ({
  isDemoMode: isDemoModeMock,
}));

import { checkHealth, MOBILE_API_VERSION } from "./health.service";

describe("checkHealth", () => {
  it("reports ok with the app version, mobile API version, and demo flag", async () => {
    isDemoModeMock.mockReturnValue(false);
    expect(await checkHealth()).toEqual({
      ok: true,
      version: pkg.version,
      mobileApi: MOBILE_API_VERSION,
      demo: false,
    });

    isDemoModeMock.mockReturnValue(true);
    expect(await checkHealth()).toEqual({
      ok: true,
      version: pkg.version,
      mobileApi: MOBILE_API_VERSION,
      demo: true,
    });
  });
});
