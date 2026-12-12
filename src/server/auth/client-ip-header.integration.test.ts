import "server-only";

import { getIP } from "better-auth/api";
import { afterEach, describe, expect, it, vi } from "vitest";

const saved = process.env.CLIENT_IP_HEADER;

afterEach(() => {
  if (saved === undefined) {
    delete process.env.CLIENT_IP_HEADER;
  } else {
    process.env.CLIENT_IP_HEADER = saved;
  }
  vi.resetModules();
});

async function clientIp(headerValue: string) {
  vi.resetModules();
  const { createAuthInstance } = await import("@/server/auth");
  const auth = createAuthInstance();
  return getIP(
    new Request("http://localhost:3000/api/auth/sign-in/username", {
      headers: { "x-real-ip": headerValue, "x-forwarded-for": "203.0.113.9" },
    }),
    (await auth.$context).options,
  );
}

describe("CLIENT_IP_HEADER outside demo mode", () => {
  it("keys the client IP on the configured header", async () => {
    process.env.CLIENT_IP_HEADER = "x-real-ip";
    expect(await clientIp("198.51.100.7")).toBe("198.51.100.7");
  });

  it("keeps Better Auth's default headers when unset", async () => {
    delete process.env.CLIENT_IP_HEADER;
    expect(await clientIp("198.51.100.7")).toBe("203.0.113.9");
  });
});
