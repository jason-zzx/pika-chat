import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { buildZip } from "@test/fixtures/zip";

import { openZip } from "./zip";

const MIB = 1024 * 1024;

async function deflatedZeros(bytes: number): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("word/document.xml", Buffer.alloc(bytes));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

describe("openZip", () => {
  it("rejects an archive that inflates beyond the limit", async () => {
    const bomb = await deflatedZeros(2 * MIB);
    expect(bomb.length).toBeLessThan(64 * 1024);

    await expect(openZip(bomb, MIB)).rejects.toThrow("archive inflates beyond the extraction limit");
  });

  it("accepts an archive within the limit", async () => {
    expect((await openZip(await deflatedZeros(2 * MIB), 4 * MIB)).has("word/document.xml")).toBe(true);
  });

  it("refuses a buffer without the ZIP signature", async () => {
    await expect(openZip(Buffer.from("\0PK\x03\x04"))).rejects.toThrow("not a ZIP container");
  });

  it("refuses a corrupt archive", async () => {
    const corrupt = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.alloc(64, 0xff),
    ]);

    await expect(openZip(corrupt)).rejects.toThrow();
  });

  it("reads UTF-8 names without their flag and ignores bytes after the archive", async () => {
    const zip = await openZip(
      Buffer.concat([buildZip([{ name: "第一章.xhtml", data: "正文" }]), Buffer.from("\0\0PK\x05\x06")]),
    );
    expect(zip.names).toEqual(["第一章.xhtml"]);
    expect(await zip.read("第一章.xhtml")).toBe("正文");
  });
});
