import { build } from "esbuild";
import { cpSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const version = JSON.parse(readFileSync(new URL("../../package.json", root), "utf8")).version;

rmSync(new URL("dist", root), { recursive: true, force: true });

const options = {
  absWorkingDir: fileURLToPath(root),
  bundle: true,
  minify: true,
  // The oldest engines this app supports: WebKitGTK 2.42 and macOS 14.
  target: "safari17",
  define: { __APP_VERSION__: JSON.stringify(version) },
};
// Compiled into the binary and injected into the pages.
await build({ ...options, entryPoints: ["src/shell-frame.ts", "src/remote-bridge.ts"], outdir: "dist", format: "iife" });
await build({ ...options, entryPoints: ["src/chrome/main.ts", "src/chrome/style.css"], outdir: "dist/chrome", format: "esm" });

cpSync(new URL("src/chrome/index.html", root), new URL("dist/chrome/index.html", root));
cpSync(new URL("../shell-ui/dist", root), new URL("dist/chrome/shell", root), { recursive: true });
