// Prepares the files of a GitHub release, which the desktop apps share with the other clients.
// Usage: node release-assets.mjs collect <Tauri's bundle folder> <folder for the packages>
//          On each build machine, after each app: moves its packages out of the way of the next app, whose AppImage would
//          delete the first one, and gives them names that differ between systems and between the two apps.
//        node release-assets.mjs merge <folder with one folder per artifact> <new folder>
//          Moves the files of all clients into one folder and describes the updates of the desktop apps.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { version } = JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8"));
const fullApp = `pika-chat-${version}-`;
const remoteOnlyApp = `pika-chat-remote-${version}-`;
const [, , step, input, output] = process.argv;
const files = readdirSync(input, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());

if (step === "collect") {
  mkdirSync(output, { recursive: true });
  const system = { linux: "linux", win32: "win", darwin: "mac" }[process.platform];
  const packageArch = { deb: "amd64", rpm: "x86_64", AppImage: "x86_64" };
  for (const { name, parentPath } of files) {
    const match = name.match(/^Pika Chat( Remote)?.*\.(deb|rpm|AppImage|exe|dmg|app\.tar\.gz)(\.sig)?$/);
    if (!match) continue;
    const [, remote, extension, signature = ""] = match;
    const prefix = remote ? remoteOnlyApp : fullApp;
    const newName = `${prefix}${system}-${packageArch[extension] ?? process.arch}.${extension}${signature}`;
    renameSync(join(parentPath, name), join(output, newName));
  }
}

if (step === "merge") {
  // The keys are the ones tauri-plugin-updater looks for.
  const updates = (prefix) => ({
    "windows-x86_64": `${prefix}win-x64.exe`,
    "linux-x86_64-deb": `${prefix}linux-amd64.deb`,
    "linux-x86_64-rpm": `${prefix}linux-x86_64.rpm`,
    "linux-x86_64-appimage": `${prefix}linux-x86_64.AppImage`,
    "darwin-aarch64": `${prefix}mac-arm64.app.tar.gz`,
    "darwin-x86_64": `${prefix}mac-x64.app.tar.gz`,
  });
  const manifests = { "latest-desktop.json": updates(fullApp), "latest-remote.json": updates(remoteOnlyApp) };
  const signed = Object.values(manifests).flatMap(Object.values);

  const paths = new Map();
  for (const { name, parentPath } of files) {
    if (paths.has(name)) throw new Error(`Two artifacts contain ${name}`);
    paths.set(name, join(parentPath, name));
  }
  const missing = [
    ...[fullApp, remoteOnlyApp].flatMap((prefix) => [`${prefix}mac-arm64.dmg`, `${prefix}mac-x64.dmg`]),
    ...signed.flatMap((name) => [name, `${name}.sig`]),
  ].filter((name) => !paths.has(name));
  if (missing.length > 0) throw new Error(`Missing: ${missing.join(", ")}`);

  // A key and a signature both carry the id of the key pair. The apps would refuse updates signed with another key, and
  // could then never get one with the right key.
  const keyId = (text) => Buffer.from(Buffer.from(text, "base64").toString().split("\n")[1], "base64").toString("hex", 2, 10);
  const { plugins } = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8"));
  const foreign = signed.filter((name) => keyId(readFileSync(paths.get(`${name}.sig`), "utf8")) !== keyId(plugins.updater.pubkey));
  if (foreign.length > 0) throw new Error(`Not signed with the key in tauri.conf.json: ${foreign.join(", ")}`);

  mkdirSync(output);
  for (const [manifest, packages] of Object.entries(manifests)) {
    const platforms = Object.fromEntries(
      Object.entries(packages).map(([platform, name]) => [
        platform,
        {
          url: `https://github.com/jason-zzx/pika-chat/releases/download/v${version}/${name}`,
          signature: readFileSync(paths.get(`${name}.sig`), "utf8"),
        },
      ]),
    );
    writeFileSync(join(output, manifest), JSON.stringify({ version, platforms }, null, 2));
  }

  // The full app was made with Electron up to 1.3.0. Its updater reads these two, as YAML, which JSON is too.
  const electronManifests = {
    "latest.yml": ["win-x64.exe"],
    "latest-linux.yml": ["linux-x86_64.AppImage", "linux-amd64.deb", "linux-x86_64.rpm"],
  };
  for (const [manifest, packages] of Object.entries(electronManifests)) {
    const described = packages.map((name) => {
      const content = readFileSync(paths.get(fullApp + name));
      return { url: fullApp + name, sha512: createHash("sha512").update(content).digest("base64"), size: content.length };
    });
    const [{ url: path, sha512 }] = described;
    const releaseDate = new Date().toISOString();
    writeFileSync(join(output, manifest), JSON.stringify({ version, files: described, path, sha512, releaseDate }, null, 2));
  }

  for (const [name, path] of paths) {
    if (!name.endsWith(".sig")) renameSync(path, join(output, name));
  }
}
