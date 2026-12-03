import {
  CONVERSATION_FILE_NAME,
  CONVERSATION_FILE_PREFIX,
} from "@/lib/schemas/conversation-file";

/** Unpacks an exported ZIP in the browser. Returns `null` when it is not a
 * zip or has no `conversation.json`; the import route validates the content. */
export async function readConversationZip(
  file: File,
): Promise<{ conversation: string; files: File[] } | null> {
  const JSZip = (await import("jszip")).default;
  try {
    const zip = await JSZip.loadAsync(file);
    const text = await zip.file(CONVERSATION_FILE_NAME)?.async("string");
    if (text === undefined) {
      return null;
    }
    const files = await Promise.all(
      zip
        .file(new RegExp(`^${CONVERSATION_FILE_PREFIX}`))
        .map(async (entry) => new File([await entry.async("blob")], entry.name)),
    );
    return { conversation: text, files };
  } catch {
    return null;
  }
}
