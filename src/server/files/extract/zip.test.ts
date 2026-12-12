import JSZip from "jszip";
import { describe, expect, it } from "vitest";

import { archiveInflateFailure } from "./zip";

const MIB = 1024 * 1024;

async function deflatedZeros(bytes: number): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("word/document.xml", Buffer.alloc(bytes));
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}

describe("archiveInflateFailure", () => {
  it("rejects an archive that inflates beyond the limit", async () => {
    const bomb = await deflatedZeros(2 * MIB);
    expect(bomb.length).toBeLessThan(64 * 1024);

    expect(await archiveInflateFailure(bomb, MIB)).toMatchObject({
      status: "failed",
      error: "archive inflates beyond the extraction limit",
    });
  });

  it("accepts an archive within the limit", async () => {
    expect(await archiveInflateFailure(await deflatedZeros(2 * MIB), 4 * MIB)).toBeNull();
  });

  it("refuses a buffer without the ZIP signature", async () => {
    expect(await archiveInflateFailure(Buffer.from("\0PK\x03\x04"), MIB)).toMatchObject({
      status: "failed",
      error: "not a ZIP container",
    });
  });

  it("reports a corrupt archive instead of throwing", async () => {
    const corrupt = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.alloc(64, 0xff),
    ]);

    expect(await archiveInflateFailure(corrupt, MIB)).toMatchObject({ status: "failed" });
  });
});
