import { describe, expect, it } from "vitest";
import { classifyHealth, normalizeServerUrl, sameMajorMinor } from "./servers";

describe("normalizeServerUrl", () => {
  it("assumes https and reduces to an origin", () => {
    expect(normalizeServerUrl("chat.example.com")).toBe("https://chat.example.com");
    expect(normalizeServerUrl("  https://chat.example.com/some/path?q=1#h ")).toBe("https://chat.example.com");
    expect(normalizeServerUrl("localhost:3000/")).toBe("https://localhost:3000");
  });

  it("keeps an explicit http scheme and drops default ports", () => {
    expect(normalizeServerUrl("http://192.168.1.5:3000")).toBe("http://192.168.1.5:3000");
    expect(normalizeServerUrl("http://example.com:80")).toBe("http://example.com");
  });

  it("rejects empty or malformed input and non-http schemes", () => {
    expect(normalizeServerUrl("")).toBeNull();
    expect(normalizeServerUrl("http://exa mple.com")).toBeNull();
    expect(normalizeServerUrl("ftp://example.com")).toBeNull();
    expect(normalizeServerUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeServerUrl("file:///etc/passwd")).toBeNull();
  });
});

describe("sameMajorMinor", () => {
  it("ignores the patch level", () => {
    expect(sameMajorMinor("0.4.2", "0.4.9")).toBe(true);
    expect(sameMajorMinor("0.4.2", "0.5.0")).toBe(false);
    expect(sameMajorMinor("1.4.2", "0.4.2")).toBe(false);
  });

  it("treats a missing server version as a mismatch", () => {
    expect(sameMajorMinor(null, "0.4.2")).toBe(false);
  });
});

describe("classifyHealth", () => {
  it("accepts a Pika health body", () => {
    expect(classifyHealth(true, { ok: true, version: "0.4.2" })).toEqual({ ok: true, version: "0.4.2" });
  });

  it("returns a null version for older servers", () => {
    expect(classifyHealth(true, { ok: true })).toEqual({ ok: true, version: null });
  });

  it("rejects anything else", () => {
    expect(classifyHealth(false, { ok: true })).toEqual({ ok: false, reason: "not-pika" });
    expect(classifyHealth(true, null)).toEqual({ ok: false, reason: "not-pika" });
    expect(classifyHealth(true, "ok")).toEqual({ ok: false, reason: "not-pika" });
    expect(classifyHealth(true, { ok: false })).toEqual({ ok: false, reason: "not-pika" });
  });
});
