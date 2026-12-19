import JSZip from "jszip";
import { expect, it } from "vitest";

import { parseSkillArchive } from "./skill-archive";

const body = "  # 周报\r\n\r\n---\r\nUse the template.\r\n";
const entry = `\uFEFF---\r\nname: weekly\r\ndescription: >-\r\n  Write a\r\n  report\r\nallowed-tools: sendEmail\r\nmetadata:\r\n  version: 1\r\n---\r\n${body}`;
const makeZip = (files: Record<string, string | Buffer>) => {
  const zip = new JSZip();
  for (const [path, data] of Object.entries(files)) zip.file(path, data, { createFolders: false });
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
};

it.each(["", "weekly/"])("previews only metadata and individual file decisions under '%s'", async (prefix) => {
  const files = {
    "SKILL.md": entry, "references/r": "one", "assets/模板.txt": "two", "examples/3": "three",
    template: "four", "other/deep/file.custom": "five", "references/scripts/usage.md": "six",
    "scripts/run.py": "PRIVATE-code", ".env": "PRIVATE-key", ".git/refs/main": "PRIVATE-ref", "assets/.hidden": Buffer.of(0xff),
  };
  const bytes = await makeZip({
    ...Object.fromEntries(Object.entries(files).map(([name, data]) => [prefix + name, data])),
    "__MACOSX/SKILL.md": "PRIVATE-fork", "__MACOSX/weekly/e\u0301.txt": "PRIVATE-metadata",
  });
  const parsed = await parseSkillArchive(bytes);
  expect(parsed.skill).toEqual({ name: "weekly", description: "Write a report", body });
  expect(parsed.resources).toEqual(Object.entries(files).slice(1, 7).map(([path, text]) => ({ path, text })));
  expect(parsed.preview).toEqual({ name: "weekly", description: "Write a report", files: [
    { path: "SKILL.md", kind: "entry" }, ...parsed.resources.map(({ path }) => ({ path, kind: "resource" })),
    { path: "scripts/run.py", kind: "script" }, { path: ".env", kind: "hidden" },
    { path: ".git/refs/main", kind: "hidden" }, { path: "assets/.hidden", kind: "hidden" },
    { path: "__MACOSX/SKILL.md", kind: "hidden" }, { path: "__MACOSX/weekly/e\u0301.txt", kind: "hidden" },
  ] });
  expect(JSON.stringify(parsed)).not.toMatch(/PRIVATE-|sendEmail/);
});

it("reads scalars without expanding aliases in unused YAML metadata", async () => {
  const text = "---\nname: &a weekly\ndescription: !!str ok\nextra: [*a, *missing]\n---\nbody";
  const parsed = await parseSkillArchive(await makeZip({ "SKILL.md": text }));
  expect(parsed.skill).toEqual({ name: "weekly", description: "ok", body: "body" });
});

it.each([
  "missing", "---\nname: x\n---\nbody", "---\nname: x\ndescription: ok\n---\n  ",
  '---\nname: x\ndescription: "abc\\u0001"\n---\nbody', "---\nname: &a x\ndescription: *a\n---\nbody",
  ...["name: 42", "name: true", "name: [x]", "name: x\nname: y", "name: !unsafe x",
    "other: &a weekly\nname: *a", "name: '  '", 'name: "a\\nb"', 'name: "\\uD800"',
    `name: ${"x".repeat(101)}`, `name: x\nignored: ${"x".repeat(8200)}`]
    .map((yaml) => `---\n${yaml}\ndescription: ok\n---\nbody`),
])("rejects malformed or unsafe front matter %#", async (text) => {
  await expect(parseSkillArchive(await makeZip({ "SKILL.md": text }))).rejects.toMatchObject({ status: 400 });
});

it.each([
  ["README"], ["a/b/SKILL.md"], [".hidden/SKILL.md"], ["scripts/SKILL.md"], ["__MACOSX/SKILL.md"], ["SKILL.md", "another/SKILL.md"],
  ["wrapper/SKILL.md", "sibling"], ["SKILL.md", "e\u0301.txt", "é.txt"], ["SKILL.md", "a", "a/b"],
  ...["../evil", "safe/../evil", "a/./b", "a//b", "..\\file", "/etc/passwd", "C:/file", "bad\0path", "scripts/../file", "__MACOSX/../x"]
    .map((path) => ["SKILL.md", path]),
])("rejects ambiguous roots and unsafe paths %#", async (...paths) => {
  const bytes = await makeZip(Object.fromEntries(paths.map((path) => [path, entry])));
  await expect(parseSkillArchive(bytes)).rejects.toMatchObject({ status: 400 });
});

it("uses raw UTF-8 filenames even without an encoding flag, but rejects invalid bytes and conflicting Unicode paths", async () => {
  const bytes = await makeZip({ "SKILL.md": entry, "asset.txt": "text" });
  for (const offset of [bytes.indexOf("asset.txt"), bytes.lastIndexOf("asset.txt")]) bytes.write("中文.md", offset);
  expect((await parseSkillArchive(bytes)).resources).toEqual([{ path: "中文.md", text: "text" }]);
  bytes[bytes.lastIndexOf("中文.md")] = 0xff;
  await expect(parseSkillArchive(bytes)).rejects.toMatchObject({ status: 400, messageKey: "skill.invalidFilename" });

  const conflict = await makeZip({ "SKILL.md": entry, "中文.md": "text" });
  conflict.write("别名.md", conflict.lastIndexOf("中文.md")); // JSZip's Unicode path extra field
  await expect(parseSkillArchive(conflict)).rejects.toMatchObject({ messageKey: "skill.invalidArchive" });
});

it("rejects exact duplicates before name-keyed readers could overwrite them", async () => {
  const bytes = await makeZip({ "SKILL.md": entry, "aa.txt": "first", "bb.txt": "second" });
  bytes.write("aa.txt", bytes.indexOf("bb.txt"));
  bytes.write("aa.txt", bytes.lastIndexOf("bb.txt"));
  await expect(parseSkillArchive(bytes)).rejects.toMatchObject({ messageKey: "skill.invalidArchive" });
});

it("rejects a directory count inconsistent with the declared byte length", async () => {
  const bytes = await makeZip({ "SKILL.md": entry, "nested/SKILL.md": entry });
  const end = bytes.lastIndexOf("PK\x05\x06");
  bytes.writeUInt16LE(1, end + 8);
  bytes.writeUInt16LE(1, end + 10);
  await expect(parseSkillArchive(bytes)).rejects.toMatchObject({ messageKey: "skill.invalidArchive" });
});

it("accepts streamed ZIPs with deferred sizes, directory records and comments", async () => {
  const bytes = await new JSZip().file("weekly/SKILL.md", entry).file("__MACOSX/._SKILL.md", "metadata")
    .file("weekly/assets/模板.txt", "Draft", { comment: "说明" })
    .generateAsync({ type: "nodebuffer", compression: "DEFLATE", streamFiles: true, comment: "周报" });
  const parsed = await parseSkillArchive(bytes);
  expect(parsed.skill.body).toBe(body);
  expect(parsed.resources).toEqual([{ path: "assets/模板.txt", text: "Draft" }]);
});

it("validates actual output even for directory entries claiming to be empty", async () => {
  const bytes = await makeZip({ "SKILL.md": entry, dirX: "not empty" });
  const local = bytes.lastIndexOf("PK\x03\x04");
  const central = bytes.lastIndexOf("PK\x01\x02");
  bytes.write("dir/", local + 30);
  bytes.write("dir/", central + 46);
  bytes.writeUInt32LE(0, local + 14);
  bytes.writeUInt32LE(0, central + 16);
  bytes.writeUInt32LE(0, local + 22);
  bytes.writeUInt32LE(0, central + 24);
  await expect(parseSkillArchive(bytes)).rejects.toMatchObject({ messageKey: "skill.invalidArchive" });
});

it("rejects symlinks even inside skipped paths, corrupt data and non-text entry points", async () => {
  const zip = new JSZip().file("SKILL.md", entry).file("__MACOSX/linked", "../target", { unixPermissions: 0o120777 });
  const link = await zip.generateAsync({ type: "nodebuffer", platform: "UNIX" });
  await expect(parseSkillArchive(link)).rejects.toMatchObject({ status: 400 });
  const corrupt = await new JSZip().file("SKILL.md", entry).file("__MACOSX/fork", "metadata").generateAsync({ type: "nodebuffer" });
  corrupt.write("broken", corrupt.lastIndexOf("metadata"));
  await expect(parseSkillArchive(corrupt)).rejects.toMatchObject({ messageKey: "skill.invalidArchive" });
  for (const data of [Buffer.of(0xc3, 0x28), "text\0more", "\u0001\u0002\u0003"]) {
    const bytes = await makeZip({ "SKILL.md": data });
    await expect(parseSkillArchive(bytes)).rejects.toMatchObject({ messageKey: "skill.invalidText" });
  }
});

it("limits entry count, total text and inflation including excluded paths, even with a forged size", async () => {
  const limit = { status: 413, messageKey: "skill.packageLimit" };
  const overflow = Object.fromEntries(Array.from({ length: 128 }, (_, i) => [`__MACOSX/file${i}`, ""]));
  const text = "x".repeat(250_000);
  for (const files of [overflow, { one: text, two: text }]) {
    await expect(parseSkillArchive(await makeZip({ "SKILL.md": entry, ...files }))).rejects.toMatchObject(limit);
  }
  const bomb = await makeZip({ "SKILL.md": entry, "__MACOSX/big": Buffer.alloc(4 * 1024 * 1024) });
  expect(bomb.length).toBeLessThan(10_000);
  await expect(parseSkillArchive(bomb)).rejects.toMatchObject(limit);
  // The actual deflate stream must still be bounded when both headers lie.
  bomb.writeUInt32LE(1, bomb.lastIndexOf("PK\x03\x04") + 22);
  bomb.writeUInt32LE(1, bomb.lastIndexOf("PK\x01\x02") + 24);
  await expect(parseSkillArchive(bomb)).rejects.toMatchObject({ status: 400, messageKey: "skill.invalidArchive" });
});
