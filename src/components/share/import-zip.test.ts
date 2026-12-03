import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChatUIMessage } from "@/lib/schemas/chat";

import { buildShareZip } from "./export-zip";
import { readConversationZip } from "./import-zip";

afterEach(() => vi.unstubAllGlobals());

const messages: ChatUIMessage[] = [
  {
    id: "u",
    role: "user",
    parts: [
      { type: "text", text: "look" },
      { type: "file", url: "/api/files/up", mediaType: "image/png", filename: "p.png" },
    ],
  },
];

describe("readConversationZip", () => {
  it("round-trips an exported archive", async () => {
    vi.stubGlobal("fetch", async () => new Response(new Blob(["bytes"])));
    const blob = await buildShareZip({
      title: "T",
      assistantName: "Bot",
      messages,
      includeAttachments: true,
      labels: { you: "You", sources: "Sources", attachmentOmitted: "Omitted" },
    });

    const result = await readConversationZip(new File([blob], "T.zip"));

    expect(JSON.parse(result?.conversation ?? "{}").title).toBe("T");
    expect(result?.files.map((file) => file.name)).toEqual(["files/p.png"]);
    expect(await result?.files[0]?.text()).toBe("bytes");
  });

  it("returns null for an archive without conversation.json or a non-zip", async () => {
    const zip = new JSZip();
    zip.file("T.md", "# T");
    const old = await zip.generateAsync({ type: "blob" });

    expect(await readConversationZip(new File([old], "old.zip"))).toBeNull();
    expect(await readConversationZip(new File(["nope"], "x.zip"))).toBeNull();
  });
});
