import JSZip from "jszip";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChatUIMessage } from "@/lib/schemas/chat";
import { conversationFileSchema } from "@/lib/schemas/conversation-file";

import { assignZipNames, buildShareZip } from "./export-zip";

describe("assignZipNames", () => {
  it("sanitizes illegal characters and falls back to `file`", () => {
    const names = assignZipNames([
      { url: "/api/files/1", filename: 'a/b:c*?"<>|.png' },
      { url: "/api/files/2" },
      { url: "/api/files/3", filename: "..hidden" },
    ]);
    expect([...names.values()]).toEqual(["a_b_c______.png", "file", "hidden"]);
  });

  it("numbers case-insensitive collisions and reuses a name for the same url", () => {
    const names = assignZipNames([
      { url: "/api/files/1", filename: "a.png" },
      { url: "/api/files/2", filename: "A.PNG" },
      { url: "/api/files/3", filename: "a.png" },
      { url: "/api/files/1", filename: "a.png" },
    ]);
    expect([...names.values()]).toEqual(["a.png", "A (2).PNG", "a (3).png"]);
    expect(names.get("/api/files/1")).toBe("a.png");
  });
});

describe("assignZipNames truncation", () => {
  it("never splits a surrogate pair, so the link encoding cannot throw", () => {
    const names = assignZipNames([
      { url: "/api/files/1", filename: `${"a".repeat(119)}😀.png` },
      { url: "/api/files/2", filename: `${"😀".repeat(200)}.png` },
    ]);
    for (const name of names.values()) {
      expect(() => encodeURIComponent(name)).not.toThrow();
      expect(Array.from(name).length).toBeLessThanOrEqual(120);
      expect(name.endsWith(".png")).toBe(true);
    }
    expect(names.get("/api/files/1")).toBe(`${"a".repeat(116)}.png`);
  });

  it("keeps the extension of a long name", () => {
    const name = assignZipNames([
      { url: "/api/files/1", filename: `${"n".repeat(200)}.pdf` },
    ]).get("/api/files/1");
    expect(name).toBe(`${"n".repeat(116)}.pdf`);
  });

  it("truncates the whole name when its suffix is too long to be an extension", () => {
    const name = assignZipNames([
      { url: "/api/files/1", filename: `a.${"x".repeat(200)}` },
    ]).get("/api/files/1");
    expect(name).toBe(`a.${"x".repeat(118)}`);
  });
});

describe("buildShareZip", () => {
  afterEach(() => vi.unstubAllGlobals());

  const messages: ChatUIMessage[] = [
    {
      id: "u",
      role: "user",
      parts: [
        { type: "text", text: "look" },
        {
          type: "file",
          url: "/api/files/up",
          mediaType: "image/png",
          filename: "pic one.png",
        },
      ],
    },
    {
      id: "a",
      role: "assistant",
      parts: [
        {
          type: "file",
          url: "/api/files/gen",
          mediaType: "image/png",
          filename: "pic one.png",
        },
      ],
    },
  ];
  const labels = {
    you: "You",
    sources: "Sources",
    attachmentOmitted: "Omitted",
  };

  async function build(includeAttachments: boolean) {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      return new Response(new Blob([url]), { status: 200 });
    });
    const blob = await buildShareZip({
      title: "T",
      assistantName: "Bot",
      messages,
      includeAttachments,
      labels,
    });
    return { zip: await JSZip.loadAsync(await blob.arrayBuffer()), fetched };
  }

  it("packs generated images and attachments with relative links", async () => {
    const { zip, fetched } = await build(true);

    expect(Object.keys(zip.files).sort()).toEqual([
      "T.md",
      "conversation.json",
      "files/",
      "files/pic one (2).png",
      "files/pic one.png",
    ]);
    expect(fetched.sort()).toEqual([
      "/api/files/gen?relay=1",
      "/api/files/up?relay=1",
    ]);
    const md = await zip.file("T.md")?.async("string");
    expect(md).toContain("![pic one.png](files/pic%20one.png)");
    expect(md).toContain("![pic one.png](files/pic%20one%20%282%29.png)");

    const conversation = conversationFileSchema.parse(
      JSON.parse((await zip.file("conversation.json")?.async("string")) ?? ""),
    );
    const paths = conversation.messages.flatMap((message) =>
      message.parts.flatMap((part) => (part.type === "file" ? [part.url] : [])),
    );
    expect(paths).toEqual(["files/pic one.png", "files/pic one (2).png"]);
    expect(paths.every((path) => zip.file(path) !== null)).toBe(true);
  });

  it("percent-encodes `#` and parentheses in Markdown links", async () => {
    vi.stubGlobal("fetch", async () => new Response(new Blob(["x"])));
    const blob = await buildShareZip({
      title: "T",
      assistantName: "Bot",
      messages: [
        {
          id: "a",
          role: "assistant",
          parts: [
            {
              type: "file",
              url: "/api/files/gen",
              mediaType: "image/png",
              filename: "chart #1 (draft.png",
            },
          ],
        },
      ],
      includeAttachments: false,
      labels,
    });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());

    expect(zip.file("files/chart #1 (draft.png")).not.toBeNull();
    expect(await zip.file("T.md")?.async("string")).toContain(
      "(files/chart%20%231%20%28draft.png)",
    );
  });

  it("leaves user attachments out when the switch is off", async () => {
    const { zip, fetched } = await build(false);

    expect(fetched).toEqual(["/api/files/gen?relay=1"]);
    expect(Object.keys(zip.files).sort()).toEqual([
      "T.md",
      "conversation.json",
      "files/",
      "files/pic one.png",
    ]);
    expect(await zip.file("T.md")?.async("string")).toContain("*Omitted*");
  });
});
