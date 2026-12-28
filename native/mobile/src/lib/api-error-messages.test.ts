import { describe, expect, it, vi } from "vitest";

vi.mock("../../modules/pika-webview", () => ({
  default: { getLocale: () => null },
}));

import { ApiError } from "./api";
import { resolveApiErrorMessage } from "./api-error-messages";

describe("resolveApiErrorMessage", () => {
  it("maps Pika messageKeys with params and Better Auth codes", () => {
    const tooLarge = new ApiError({
      status: 400,
      code: "VALIDATION_FAILED",
      messageKey: "file.tooLarge",
      params: { limit: "20 MB" },
      message: "file.tooLarge",
    });
    expect(resolveApiErrorMessage(tooLarge, "fallback")).toContain("20 MB");

    const invalidCode = new ApiError({
      status: 401,
      code: "INVALID_CODE",
      message: "Invalid code",
    });
    expect(resolveApiErrorMessage(invalidCode, "fallback")).not.toBe(
      "fallback",
    );

    const rateLimited = new ApiError({
      status: 429,
      code: "RATE_LIMITED",
      message: "Too many requests",
    });
    expect(resolveApiErrorMessage(rateLimited, "fallback")).not.toBe(
      "fallback",
    );
  });

  it("falls back for unknown errors and non-ApiError values", () => {
    const unknown = new ApiError({
      status: 500,
      code: "INTERNAL",
      messageKey: "unknown.key",
      message: "internal",
    });
    expect(resolveApiErrorMessage(unknown, "Custom fallback")).toBe(
      "Custom fallback",
    );
    expect(resolveApiErrorMessage(new Error("boom"), "Custom fallback")).toBe(
      "Custom fallback",
    );
  });
});
