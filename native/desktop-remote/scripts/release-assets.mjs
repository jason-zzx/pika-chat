// Prepares the files of a GitHub release, which this app shares with the other clients.
// Usage: node release-assets.mjs rename <Tauri's bundle folder>
//          On each build machine: gives the packages names that differ between systems, like those of the full version.
//        node release-assets.mjs merge <folder with one folder per artifact> <new folder>
//          Moves the files of all clients into one folder and describes the updates of this app in latest-remote.json.
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { version } = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
const prefix = `pika-chat-remote-${version}-`;
const [, , step, input, output] = process.argv;
const files = readdirSync(input, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());

if (step === "rename") {
  const system = { linux: "linux", win32: "win", darwin: "mac" }[process.platform];
  const packageArch = { deb: "amd64", rpm: "x86_64" };
  for (const { name, parentPath } of files) {
    const match = name.match(/^Pika Chat Remote.*\.(deb|rpm|exe|dmg|app\.tar\.gz)(\.sig)?$/);
    if (!match) continue;
    const [, extension, signature = ""] = match;
    const newName = `${prefix}${system}-${packageArch[extension] ?? process.arch}.${extension}${signature}`;
    renameSync(join(parentPath, name), join(parentPath, newName));
  }
}

if (step === "merge") {
  // The keys are the ones tauri-plugin-updater looks for.
  const updates = {
    "windows-x86_64": `${prefix}win-x64.exe`,
    "linux-x86_64-deb": `${prefix}linux-amd64.deb`,
    "linux-x86_64-rpm": `${prefix}linux-x86_64.rpm`,
    "darwin-aarch64": `${prefix}mac-arm64.app.tar.gz`,
    "darwin-x86_64": `${prefix}mac-x64.app.tar.gz`,
  };

  const paths = new Map();
  for (const { name, parentPath } of files) {
    if (paths.has(name)) throw new Error(`Two artifacts contain ${name}`);
    paths.set(name, join(parentPath, name));
  }
  const missing = [
    `${prefix}mac-arm64.dmg`,
    `${prefix}mac-x64.dmg`,
    ...Object.values(updates).flatMap((name) => [name, `${name}.sig`]),
  ].filter((name) => !paths.has(name));
  if (missing.length > 0) throw new Error(`Missing: ${missing.join(", ")}`);

  // A key and a signature both carry the id of the key pair. The app would refuse updates signed with another key, and
  // could then never get one with the right key.
  const keyId = (text) => Buffer.from(Buffer.from(text, "base64").toString().split("\n")[1], "base64").toString("hex", 2, 10);
  const { plugins } = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  const foreign = Object.values(updates).filter(
    (name) => keyId(readFileSync(paths.get(`${name}.sig`), "utf8")) !== keyId(plugins.updater.pubkey),
  );
  if (foreign.length > 0) throw new Error(`Not signed with the key in tauri.conf.json: ${foreign.join(", ")}`);

  const platforms = Object.fromEntries(
    Object.entries(updates).map(([platform, name]) => [
      platform,
      {
        url: `https://github.com/jason-zzx/pika-chat/releases/download/v${version}/${name}`,
        signature: readFileSync(paths.get(`${name}.sig`), "utf8"),
      },
    ]),
  );
  mkdirSync(output);
  for (const [name, path] of paths) {
    if (!name.endsWith(".sig")) renameSync(path, join(output, name));
  }
  writeFileSync(join(output, "latest-remote.json"), JSON.stringify({ version, platforms }, null, 2));
}
