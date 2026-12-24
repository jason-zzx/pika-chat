// Packages one of the two apps. An AppImage needs settings that the deb and rpm must not have, so on Linux a second step
// makes it from the same program.
// Usage: pnpm dist or pnpm dist:remote, which build the pages first. Both take --config <file> for further settings.
import { execSync } from "node:child_process";
import { rmSync } from "node:fs";

const settings = process.argv.slice(2).join(" ");
const tauri = (command) => execSync(`tauri ${command}`, { stdio: "inherit" });

tauri(`build ${settings}`);
if (process.platform === "linux") {
  // An attempt that failed leaves it behind, and its files would get into this package.
  rmSync("src-tauri/target/release/bundle/appimage_deb", { recursive: true, force: true });
  tauri(`bundle --bundles appimage ${settings} --config src-tauri/tauri.appimage.conf.json`);
}
