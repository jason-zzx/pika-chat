try {
  process.loadEnvFile(".env");
} catch {
  // Vars may already be in the environment.
}

process.env.DATABASE_PATH = ":memory:";
delete process.env.DATABASE_URL;
for (const key of [
  "POSTGRES_HOST",
  "POSTGRES_PORT",
  "POSTGRES_USER",
  "POSTGRES_PASSWORD",
  "POSTGRES_DB",
  // Direct mode is opt-in per test; a dev .env must not switch relay tests.
  "S3_DIRECT_ACCESS",
]) {
  delete process.env[key];
}
process.env.BETTER_AUTH_SECRET ??= "test-better-auth-secret-min-32-chars";
process.env.CREDENTIAL_ENCRYPTION_SECRET ??=
  "test-credential-encryption-secret-min-32";

const originalFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
  const url =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  if (url.includes("models.dev")) {
    return Promise.resolve(
      new Response("{}", {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
  }
  return originalFetch(input, init);
}) as typeof fetch;

