// Packages one of the two apps. An AppImage needs settings that the deb and rpm must not have, so on Linux a second step
// makes it from the same program.
// Usage: pnpm dist or pnpm dist:remote, which build the pages first. Both take --config <file> for further settings.
import { execFileSync, execSync } from "node:child_process";
import { mkdirSync, readdirSync, renameSync, rmSync, symlinkSync } from "node:fs";

const settings = process.argv.slice(2).join(" ");
const tauri = (command) => execSync(`tauri ${command}`, { stdio: "inherit" });

tauri(`build --no-bundle ${settings}`);
tauri(`bundle ${settings}`);
if (process.platform === "darwin") {
  // Tauri mounts the disk image while making it. On GitHub's Intel Macs, that of the full app with its many
  // files then often cannot be unmounted within the two minutes hdiutil waits. This way, nothing is mounted.
  const bundle = "src-tauri/target/release/bundle";
  const image = "src-tauri/target/dmg";
  rmSync(image, { recursive: true, force: true });
  mkdirSync(`${image}/content`, { recursive: true });
  // Moved, so that the folder never holds both apps.
  const app = readdirSync(`${bundle}/macos`).find((name) => name.endsWith(".app"));
  renameSync(`${bundle}/macos/${app}`, `${image}/content/${app}`);
  symlinkSync("/Applications", `${image}/content/Applications`);
  const name = app.replace(".app", "");
  const hdiutil = (...args) => execFileSync("hdiutil", args, { stdio: "inherit" });
  hdiutil("makehybrid", "-hfs", "-default-volume-name", name, "-o", `${image}/uncompressed.dmg`, `${image}/content`);
  hdiutil("convert", `${image}/uncompressed.dmg`, "-format", "UDZO", "-ov", "-o", `${bundle}/${name}.dmg`);
}
if (process.platform === "linux") {
  // An attempt that failed leaves it behind, and its files would get into this package.
  rmSync("src-tauri/target/release/bundle/appimage_deb", { recursive: true, force: true });
  tauri(`bundle --bundles appimage ${settings} --config src-tauri/tauri.appimage.conf.json`);
}
