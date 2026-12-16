// Baseline a1c2f86, Node 24.21.0, pnpm 11.9.0. From the repository root:
// pnpm exec vitest run --config .trellis/tasks/12-14-assistant-memory-p4/research/vitest.offline.mts
// Filter stdout by ^P4_CASE or ^P4_SUMMARY. Only main contributes to the summary.
import { relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { defineConfig, type TestProjectInlineConfiguration, type ViteUserConfig } from "vitest/config";

// Resolve from the root, not by counting parents: Trellis moves the task on archive.
const { default: root }: { default: ViteUserConfig } = await import(pathToFileURL(resolve("vitest.config.mts")).href);
const integration = root.test?.projects?.find((p): p is TestProjectInlineConfiguration =>
  typeof p === "object" && "test" in p && p.test?.name === "integration");
if (!integration?.test?.setupFiles || !integration.resolve?.alias) throw new Error("Missing integration isolation");
export default defineConfig({
  resolve: integration.resolve,
  test: { ...integration.test, include: [relative(".", resolve(import.meta.dirname, "offline.ts")).split(sep).join("/")],
    // Pin these before setup/migrations; the shared env file only defaults secrets if unset, not blank.
    env: { ...integration.test.env, DATABASE_PATH: ":memory:", S3_BUCKET: "", S3_ENDPOINT: "",
      BETTER_AUTH_SECRET: "test-better-auth-secret-min-32-chars",
      CREDENTIAL_ENCRYPTION_SECRET: "test-credential-encryption-secret-min-32",
      DEMO_MODE: "0", LOCAL_MODE: "0", FILE_UPLOAD_MAX_MB: "20" },
    cache: false, disableConsoleIntercept: true },
});
