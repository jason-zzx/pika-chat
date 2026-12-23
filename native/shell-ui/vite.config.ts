import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  build: { outDir: "dist", target: "es2023" },
  // Plain CSS. On Windows the search for a PostCSS config would leave native/ and find the web app's.
  css: { postcss: {} },
  test: { include: ["src/**/*.test.ts"] },
});
