import "server-only";

import { z } from "zod";

const emptyToUndefined = <T extends z.ZodType>(schema: T) =>
  z.preprocess((val) => (val === "" ? undefined : val), schema);

/**
 * Presence-based boolean flag: "1"/"true" enables, "0"/"false" is
 * normalized to unset (explicit off) so operators can write the intuitive
 * spelling without a boot crash. Wrap in `emptyToUndefined` at the use site
 * so an empty string is also unset. Any other value still fails validation
 * — a typo must not silently disable the feature.
 */
const booleanFlag = z.preprocess(
  (val) => (val === "0" || val === "false" ? undefined : val),
  z.enum(["1", "true"]).optional(),
);

const envSchema = z.object({
  DATABASE_PATH: z.string().min(1),
  // Previous PostgreSQL connection, used only by the one-time boot import.
  // Filled from DATABASE_URL or the discrete POSTGRES_* variables that
  // PostgreSQL-based releases accepted (see resolveDatabaseUrl).
  DATABASE_URL: emptyToUndefined(z.string().min(1).optional()),
  CREDENTIAL_ENCRYPTION_SECRET: z.string().min(32),
  BETTER_AUTH_SECRET: z.string().min(32),
  // Public canonical URL of this instance.
  APP_URL: emptyToUndefined(z.url().optional()),
  // Additional trusted origins for Better Auth CORS / CSRF checks (comma-separated).
  // e.g. "http://localhost:3000,http://192.168.1.100:3000"
  APP_TRUSTED_ORIGINS: emptyToUndefined(z.string().min(1).optional()),
  // Root directory for locally stored chat attachments. Defaults to
  // `.data/files` relative to the process working directory.
  //
  // Every optional variable below is wrapped in `emptyToUndefined` so an
  // empty assignment (`VAR=`, common as a placeholder in .env files) means
  // "unset" instead of crashing the boot-time validation.
  FILE_STORAGE_DIR: emptyToUndefined(z.string().min(1).optional()),
  // S3-compatible object storage for chat attachments. `S3_BUCKET` is the
  // switch: set it and the S3 backend is used, leave it unset and attachments
  // stay on local disk. `S3_ENDPOINT` covers MinIO/RustFS/R2 style endpoints;
  // unset means the official AWS endpoint. Never log these values.
  S3_BUCKET: emptyToUndefined(z.string().min(1).optional()),
  S3_REGION: emptyToUndefined(z.string().min(1).optional()),
  S3_ENDPOINT: emptyToUndefined(z.url().optional()),
  S3_ACCESS_KEY_ID: emptyToUndefined(z.string().min(1).optional()),
  S3_SECRET_ACCESS_KEY: emptyToUndefined(z.string().min(1).optional()),
  // Largest single chat attachment the server accepts, in MiB. Optional:
  // unset means 20. Values outside 1–100 fail at boot rather than silently
  // clamping — a limit the operator did not choose is worse than a crash.
  FILE_UPLOAD_MAX_MB: emptyToUndefined(
    z.coerce.number().int().min(1).max(100).optional(),
  ),
  // Direct client↔S3 byte transfer, both directions: presigned POST uploads
  // and 302-redirect presigned GET downloads. "1"/"true" turns it on;
  // "0"/"false"/unset keeps the server-side relay. Requires S3_BUCKET —
  // enforced in instrumentation.ts.
  S3_DIRECT_ACCESS: emptyToUndefined(booleanFlag),
  // Public demo site mode. When enabled, visitors enter through an anonymous
  // guest session with operator-provided models, daily quotas, and 7-day
  // inactivity retention. Requires CLIENT_IP_HEADER — enforced in
  // instrumentation.ts.
  DEMO_MODE: emptyToUndefined(booleanFlag),
  DEMO_DAILY_MODEL_CALLS: emptyToUndefined(
    z.coerce.number().int().positive().default(10),
  ),
  DEMO_DAILY_SEARCH_CALLS: emptyToUndefined(
    z.coerce.number().int().positive().default(10),
  ),
  DEMO_DAILY_UPLOADS: emptyToUndefined(
    z.coerce.number().int().positive().default(5),
  ),
  DEMO_GUEST_STORAGE_MB: emptyToUndefined(
    z.coerce.number().int().nonnegative().default(20),
  ),
  DEMO_GUESTS_PER_IP_DAILY: emptyToUndefined(
    z.coerce.number().int().positive().default(5),
  ),
  DEMO_GLOBAL_DAILY_MODEL_CALLS: emptyToUndefined(
    z.coerce.number().int().positive().default(2000),
  ),
  DEMO_MAX_OUTPUT_TOKENS: emptyToUndefined(
    z.coerce.number().int().positive().default(16384),
  ),
  // Single-value header the reverse proxy overwrites with the peer address
  // (e.g. `x-real-ip`, `cf-connecting-ip`). Required when DEMO_MODE is set.
  CLIENT_IP_HEADER: emptyToUndefined(z.string().trim().min(1).optional()),
  // Desktop local mode: runs in-process against SQLite with auto-provisioned
  // single admin user and hidden multi-user/account management UI. Requires
  // LOCAL_ADMIN_PASSWORD — enforced in instrumentation.ts.
  LOCAL_MODE: emptyToUndefined(booleanFlag),
  LOCAL_STDIN_SHUTDOWN: emptyToUndefined(booleanFlag),
  LOCAL_ADMIN_PASSWORD: emptyToUndefined(z.string().min(1).optional()),
});

export type Env = z.infer<typeof envSchema>;

export function isDemoMode(): boolean {
  return getEnv().DEMO_MODE !== undefined;
}

export function isLocalMode(): boolean {
  return getEnv().LOCAL_MODE !== undefined;
}

let cached: Env | undefined;

/**
 * Resolves the previous PostgreSQL connection string the way PostgreSQL-based
 * releases did, so an upgraded deployment imports from it without any config
 * change: `DATABASE_URL` wins, otherwise one is assembled from the discrete
 * `POSTGRES_*` variables with URL-encoded credentials.
 */
export function resolveDatabaseUrl(
  raw: Record<string, string | undefined> = process.env,
): string | undefined {
  if (raw.DATABASE_URL && raw.DATABASE_URL.length > 0) {
    return raw.DATABASE_URL;
  }
  if (raw.POSTGRES_HOST || raw.POSTGRES_USER || raw.POSTGRES_DB) {
    const user = encodeURIComponent(raw.POSTGRES_USER || "postgres");
    const pass =
      raw.POSTGRES_PASSWORD !== undefined
        ? `:${encodeURIComponent(raw.POSTGRES_PASSWORD)}`
        : "";
    const host = raw.POSTGRES_HOST || "localhost";
    const port = raw.POSTGRES_PORT || "5432";
    const db = raw.POSTGRES_DB || "pika_chat";
    return `postgres://${user}${pass}@${host}:${port}/${db}`;
  }
  return undefined;
}

/**
 * Resolves additional trusted origins from `APP_TRUSTED_ORIGINS`.
 * Accepts comma-separated URLs or wildcard patterns (e.g. "http://192.168.1.100:3000,https://*.example.com").
 * Returns an array of trimmed, non-empty origin strings without duplicates.
 */
export function resolveTrustedOrigins(
  raw: Record<string, string | undefined> = process.env,
): string[] {
  const source = raw.APP_TRUSTED_ORIGINS;
  if (!source || source.length === 0) {
    return [];
  }
  const origins = source
    .split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
  return Array.from(new Set(origins));
}

export function getEnv(): Env {
  if (cached) {
    return cached;
  }

  const dbUrl = resolveDatabaseUrl(process.env);
  const parsed = envSchema.safeParse({
    ...process.env,
    ...(dbUrl ? { DATABASE_URL: dbUrl } : {}),
  });
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment: ${issues}`);
  }

  cached = parsed.data;
  return cached;
}
