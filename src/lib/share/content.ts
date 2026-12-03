import { collectCitationSources } from "@/lib/citation-sources";
import type { ChatFilePart, ChatUIMessage } from "@/lib/schemas/chat";
import { fetchPageToolOutputSchema } from "@/lib/schemas/search-provider";

type Part = ChatUIMessage["parts"][number];

/** Version-group key, the same key the message list uses for React keys. */
export function shareKeyOf(message: ChatUIMessage): string {
  return message.metadata?.groupId ?? message.id;
}

function filterMessage(
  message: ChatUIMessage,
  includeAttachments: boolean,
): ChatUIMessage | null {
  const parts: Part[] = [];
  for (const part of message.parts) {
    if (part.type === "text") {
      if (part.text.length > 0) {
        parts.push(part);
      }
    } else if (
      part.type === "data-quote" ||
      part.type === "data-attachment-omitted" ||
      part.type === "tool-searchWeb"
    ) {
      parts.push(part);
    } else if (part.type === "tool-fetchPage") {
      if (part.state !== "output-available") {
        parts.push(part);
        continue;
      }
      const output = fetchPageToolOutputSchema.safeParse(part.output);
      // An output the schema cannot read may still carry the page body, so
      // the part never leaves at all.
      if (!output.success) {
        continue;
      }
      parts.push(
        "error" in output.data
          ? part
          : { ...part, output: { ...output.data, content: "" } },
      );
    } else if (part.type === "file") {
      if (message.role === "assistant" || includeAttachments) {
        parts.push(part);
      } else {
        parts.push({ type: "data-attachment-omitted", data: {} });
      }
    }
  }
  if (!parts.some((part) => part.type !== "data-quote")) {
    return null;
  }
  return {
    id: shareKeyOf(message),
    role: message.role,
    parts,
    metadata:
      message.role === "assistant"
        ? { modelId: message.metadata?.modelId }
        : undefined,
  };
}

/**
 * The single definition of what leaves the app in an export or a share
 * (PRD R2). Input is the selected-version view in topic order.
 */
export function buildShareMessages(
  messages: ChatUIMessage[],
  options: { includeAttachments: boolean },
): ChatUIMessage[] {
  return messages.flatMap((message) => {
    const kept = filterMessage(message, options.includeAttachments);
    return kept ? [kept] : [];
  });
}

/** Independent of `includeAttachments`: an omitted attachment still leaves a
 * placeholder, so the row stays shareable either way. */
export function isShareable(message: ChatUIMessage): boolean {
  return filterMessage(message, true) !== null;
}

/** Copy / `.md`: root-relative file URLs become absolute. */
export function absoluteFileHref(origin: string) {
  return (part: ChatFilePart) =>
    part.url.startsWith("/") ? `${origin}${part.url}` : part.url;
}

function fileMarkdown(part: ChatFilePart, fileHref: (part: ChatFilePart) => string): string {
  const name = (part.filename ?? "").replace(/[[\]]/g, "");
  const url = fileHref(part);
  return part.mediaType.startsWith("image/")
    ? `![${name}](${url})`
    : `[${name || url}](${url})`;
}

/** Markdown for copy / `.md` download. `messages` come from
 * `buildShareMessages`; labels are resolved by the caller's locale. */
export function sharesToMarkdown(input: {
  title: string;
  assistantName: string;
  messages: ChatUIMessage[];
  fileHref: (part: ChatFilePart) => string;
  labels: { you: string; sources: string; attachmentOmitted: string };
}): string {
  const blocks = input.messages.map((message) => {
    const header =
      message.role === "user"
        ? `**${input.labels.you}**`
        : `**${input.assistantName}**${message.metadata?.modelId ? ` · \`${message.metadata.modelId}\`` : ""}`;
    const body: string[] = [header];
    for (const part of message.parts) {
      if (part.type === "text") {
        body.push(part.text);
      } else if (part.type === "file") {
        body.push(fileMarkdown(part, input.fileHref));
      } else if (part.type === "data-attachment-omitted") {
        body.push(`*${input.labels.attachmentOmitted}*`);
      } else if (part.type === "data-quote") {
        body.push(
          part.data.text
            .split("\n")
            .map((line) => `> ${line}`)
            .join("\n"),
        );
      }
    }
    const sources = collectCitationSources(message.parts) ?? [];
    if (sources.length > 0) {
      body.push(
        `${input.labels.sources}:\n${sources
          .map(
            (source) =>
              `${source.num}. [${source.title.replace(/[[\]]/g, "")}](${source.url})`,
          )
          .join("\n")}`,
      );
    }
    return body.join("\n\n");
  });
  return `# ${input.title}\n\n${blocks.join("\n\n---\n\n")}`;
}
