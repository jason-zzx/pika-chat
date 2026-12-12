import type { ChatFilePart, ChatUIMessage } from "@/lib/schemas/chat";
import {
  CONVERSATION_FILE_FORMAT,
  CONVERSATION_FILE_NAME,
  CONVERSATION_FILE_PREFIX,
  conversationFileSchema,
} from "@/lib/schemas/conversation-file";
import { buildShareMessages, sharesToMarkdown } from "@/lib/share/content";

import { exportFilename } from "./export-html";

/** One archive name per distinct file URL: original name with illegal
 * characters replaced, numbered case-insensitively on collisions
 * (`a.png`, `a (2).png`). */
export function assignZipNames(
  files: { url: string; filename?: string }[],
): Map<string, string> {
  const names = new Map<string, string>();
  const taken = new Set<string>();
  for (const file of files) {
    if (names.has(file.url)) {
      continue;
    }
    const clean =
      (file.filename ?? "")
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
        .trim()
        .replace(/^\.+/, "") || "file";
    const dot = clean.lastIndexOf(".");
    // A suffix too long to fit is no extension: the whole name is truncated.
    const extension = dot > 0 && clean.length - dot < 120 ? clean.slice(dot) : "";
    // Truncate the stem by code points: a UTF-16 slice can leave half a
    // surrogate pair, which encodeURIComponent rejects.
    const stem = Array.from(extension ? clean.slice(0, dot) : clean)
      .slice(0, 120 - Array.from(extension).length)
      .join("");
    let name = `${stem}${extension}`;
    for (let n = 2; taken.has(name.toLowerCase()); n += 1) {
      name = `${stem} (${n})${extension}`;
    }
    taken.add(name.toLowerCase());
    names.set(file.url, name);
  }
  return names;
}

export async function buildShareZip(input: {
  title: string;
  assistantName: string;
  messages: ChatUIMessage[];
  includeAttachments: boolean;
  labels: { you: string; sources: string; attachmentOmitted: string };
}): Promise<Blob> {
  const messages = buildShareMessages(input.messages, {
    includeAttachments: input.includeAttachments,
  });
  const fileParts = messages.flatMap((message) =>
    message.parts.filter((part): part is ChatFilePart => part.type === "file"),
  );
  const names = assignZipNames(fileParts);
  const JSZip = (await import("jszip")).default;
  const zip = new JSZip();
  zip.file(
    exportFilename(input.title, "md"),
    sharesToMarkdown({
      title: input.title,
      assistantName: input.assistantName,
      messages,
      // encodeURIComponent leaves `(` `)` alone, and an unbalanced one ends
      // a Markdown link destination early.
      fileHref: (part) =>
        `files/${encodeURIComponent(names.get(part.url) ?? "")
          .replaceAll("(", "%28")
          .replaceAll(")", "%29")}`,
      labels: input.labels,
    }),
  );
  const conversation = conversationFileSchema.parse({
    format: CONVERSATION_FILE_FORMAT,
    version: 1,
    title: input.title,
    messages: messages.map((message) => ({
      ...message,
      parts: message.parts.map((part) =>
        part.type === "file"
          ? {
              type: "file",
              url: `${CONVERSATION_FILE_PREFIX}${names.get(part.url)}`,
              mediaType: part.mediaType,
              filename: part.filename,
            }
          : part,
      ),
    })),
  });
  zip.file(CONVERSATION_FILE_NAME, JSON.stringify(conversation));
  await Promise.all(
    [...names].map(async ([url, name]) => {
      const response = await fetch(`${url}?relay=1`);
      if (!response.ok) {
        throw new Error(`file fetch failed: ${response.status}`);
      }
      zip.file(`files/${name}`, await response.blob());
    }),
  );
  return zip.generateAsync({ type: "blob" });
}
