import { describe, expect, it } from "vitest";

import { assertReasoningEffort, nativeReasoningLevel } from "@/lib/ai/reasoning-effort";

const unavailable = expect.objectContaining({
  messageKey: "model.effortUnavailable",
});

describe("assertReasoningEffort", () => {
  const reasoningModel = {
    reasoning: true,
    reasoningOptions: ["low", "medium", "high", "custom-level"],
  };

  it("accepts Auto / missing effort", () => {
    expect(() =>
      assertReasoningEffort(reasoningModel, "claude", undefined),
    ).not.toThrow();
  });

  it("accepts a stored option", () => {
    expect(() =>
      assertReasoningEffort(reasoningModel, "openai-compatible", "high"),
    ).not.toThrow();
    expect(() =>
      assertReasoningEffort(reasoningModel, "google", "high"),
    ).not.toThrow();
  });

  it("rejects an effort the model does not list", () => {
    expect(() =>
      assertReasoningEffort(reasoningModel, "openai-compatible", "xhigh"),
    ).toThrow(
      expect.objectContaining({
        code: "VALIDATION_FAILED",
        status: 400,
        messageKey: "model.effortUnavailable",
      }),
    );
  });

  it("rejects effort when the model does not reason", () => {
    expect(() =>
      assertReasoningEffort(
        { reasoning: false, reasoningOptions: [] },
        "openai-compatible",
        "high",
      ),
    ).toThrow(unavailable);
  });

  it("passes a listed non-SDK value through for openai-compatible only", () => {
    expect(() =>
      assertReasoningEffort(reasoningModel, "openai-compatible", "custom-level"),
    ).not.toThrow();
    for (const format of ["claude", "google"] as const) {
      expect(() =>
        assertReasoningEffort(reasoningModel, format, "custom-level"),
      ).toThrow(unavailable);
    }
  });
});

describe("nativeReasoningLevel", () => {
  it("maps the SDK levels and nothing else", () => {
    for (const level of ["none", "minimal", "low", "medium", "high", "xhigh", "max"]) {
      expect(nativeReasoningLevel(level)).toBe(level);
    }
    expect(nativeReasoningLevel("provider-default")).toBeUndefined();
    expect(nativeReasoningLevel("custom-level")).toBeUndefined();
    expect(nativeReasoningLevel(undefined)).toBeUndefined();
  });
});
