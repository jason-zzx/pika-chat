import "server-only";

import { isUtf8 } from "node:buffer";
import { crc32 } from "node:zlib";
import { parseDocument, stringify } from "yaml";
import { fromBufferPromise, type Entry } from "yauzl";

import {
  SKILL_ENTRY_LIMIT, SKILL_NON_TEXT, SKILL_PATH_LIMIT, SKILL_TEXT_LIMIT, skillFieldsSchema, type Skill, type SkillPreview,
} from "@/lib/schemas/skill";
import { AppError } from "@/server/errors";
import { isZipContainer } from "./extract/zip";

const MAX_INFLATED = 4 * 1024 * 1024;
const MAX_FRONT_MATTER = 8192;
const ENTRY = "SKILL.md";
const invalid = () => new AppError("VALIDATION_FAILED", 400, "skill.invalidArchive");
const invalidEntry = () => new AppError("VALIDATION_FAILED", 400, "skill.invalidEntry");
const tooLarge = () => new AppError("QUOTA_EXCEEDED", 413, "skill.packageLimit");

export function serializeSkillEntry({ name, description, body, resources }: Omit<Skill, "id" | "revision">) {
  const yaml = stringify({ name, description }, { lineWidth: 0 });
  const text = `---\n${yaml}---\n${body}`;
  if (text.length + (resources?.reduce((total, file) => total + file.text.length, 0) ?? 0) > SKILL_TEXT_LIMIT) throw tooLarge();
  return text;
}

export async function exportSkillArchive(skill: Skill) {
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  zip.file(ENTRY, serializeSkillEntry(skill));
  for (const { path, text } of skill.resources ?? []) {
    // Implicit directory entries would count against the import limit.
    zip.file(path, text, { createFolders: false });
  }
  return zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
}

function parseEntry(text: string) {
  const front = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n/.exec(text);
  if (!front?.[1] || front[1].length > MAX_FRONT_MATTER) throw invalidEntry();
  const doc = parseDocument(front[1], { stringKeys: true, resolveKnownTags: false, prettyErrors: false });
  if (doc.errors.length || doc.warnings.length) throw invalidEntry();
  // Read only two scalars, never resolve aliases, merge maps or interpret
  // other metadata (including allowed-tools) as configuration.
  const fields = skillFieldsSchema.safeParse({
    name: doc.get("name"), description: doc.get("description"), body: text.slice(front[0].length),
  });
  if (!fields.success) throw invalidEntry();
  return fields.data;
}

function entryPath(entry: Entry) {
  if (!isUtf8(entry.fileNameRaw)) throw new AppError("VALIDATION_FAILED", 400, "skill.invalidFilename");
  const raw = entry.fileNameRaw.toString("utf8");
  // Without a UTF-8 flag yauzl defaults to CP437. Only an explicit Unicode
  // path extra field can supply a conflicting name.
  if (raw !== entry.fileName && entry.extraFields.some(({ id }) => id === 0x7075)) throw invalid();
  const directory = raw.endsWith("/");
  const type = entry.externalFileAttributes >>> 28;
  if (!entry.canDecodeFileData() ||
    (type && type !== (directory ? 4 : 8)) || (entry.externalFileAttributes & 0x400) ||
    (directory ? entry.uncompressedSize !== 0 : entry.externalFileAttributes & 0x10)) throw invalid();
  const path = (directory ? raw.slice(0, -1) : raw).normalize("NFC");
  const macPath = raw.startsWith("__MACOSX/") ? raw : undefined;
  if ((macPath ?? path).length > SKILL_PATH_LIMIT || /[\p{Cc}\p{Bidi_Control}]/u.test(path) ||
    path.split("/").some((part) => !part || part === "." || part === ".." || /^[a-z]:/i.test(part))) throw invalid();
  return { entry, path, directory, macPath };
}

/** Preview and confirmation parse the same bytes independently. No archive
 * path is ever sent to the filesystem or used to resolve another entry. */
export async function parseSkillArchive(bytes: Buffer) {
  if (!isZipContainer(bytes)) throw invalid();
  try {
    const zip = await fromBufferPromise(bytes, { strictFileNames: true });
    if (zip.entryCount > SKILL_ENTRY_LIMIT) throw tooLarge();
    const entries = new Map<string, ReturnType<typeof entryPath>>();
    let directoryBytes = 0;
    let inflated = 0;
    for await (const entry of zip.eachEntry()) {
      directoryBytes += 46 + entry.fileNameLength + entry.extraFieldLength + entry.fileCommentLength;
      const item = entryPath(entry);
      if (entries.has(item.path)) throw invalid();
      // yauzl validates actual stream sizes against these declarations, including skipped files.
      inflated += entry.uncompressedSize;
      if (inflated > MAX_INFLATED) throw tooLarge();
      entries.set(item.path, item);
    }
    // yauzl stops at the declared count. Reject inconsistent central directory
    // lengths so readers agree; the trailing CP437 comment has one character per byte.
    const declaredBytes = bytes.readUInt32LE(bytes.length - zip.comment.length - 22 + 12);
    if (declaredBytes !== 0xffffffff && declaredBytes !== directoryBytes) throw invalid();
    const files = [...entries.values()].filter(({ directory }) => !directory);
    const roots = files.filter(({ path, macPath }) => !macPath && path.split("/").at(-1) === ENTRY);
    const root = roots[0]?.path;
    if (roots.length !== 1 || !root || root.split("/").length > 2 || root.startsWith(".") || root.startsWith("scripts/")) {
      throw invalidEntry();
    }
    const prefix = root.slice(0, -ENTRY.length);
    const preview: SkillPreview["files"] = [];
    const resources: { path: string; text: string }[] = [];
    let skill;
    let characters = 0;
    for (const { entry, path: fullPath, directory, macPath } of entries.values()) {
      if (!macPath && !fullPath.startsWith(prefix) && !(directory && fullPath === prefix.slice(0, -1))) throw invalidEntry();
      const path = macPath ?? fullPath.slice(prefix.length);
      if (files.some((file) => fullPath.startsWith(`${file.path}/`))) throw invalid();
      const skip = macPath || path.split("/").some((part) => part.startsWith(".")) ? "hidden"
        : path.startsWith("scripts/") ? "script" : undefined;
      const chunks: Buffer[] = [];
      let checksum = 0;
      for await (const chunk of await zip.openReadStreamPromise(entry)) {
        checksum = crc32(chunk, checksum);
        if (!directory && !skip) chunks.push(chunk);
      }
      if (checksum !== entry.crc32) throw invalid();
      if (directory) continue;
      const data = skip ? undefined : Buffer.concat(chunks);
      const text = data && isUtf8(data) ? new TextDecoder().decode(data) : undefined;
      if (text === undefined || SKILL_NON_TEXT.test(text)) {
        if (path === ENTRY) throw new AppError("VALIDATION_FAILED", 400, "skill.invalidText");
        preview.push({ path, kind: skip ?? "nonText" });
        continue;
      }
      characters += text.length;
      if (characters > SKILL_TEXT_LIMIT) throw tooLarge();
      preview.push({ path, kind: path === ENTRY ? "entry" : "resource" });
      if (path === ENTRY) skill = parseEntry(text);
      else resources.push({ path, text });
    }
    if (!skill) throw invalidEntry();
    return { skill, resources, preview: { name: skill.name, description: skill.description, files: preview } };
  } catch (error) {
    // Parser diagnostics may contain private paths, YAML or file contents.
    if (error instanceof AppError) throw error;
    throw invalid();
  }
}
