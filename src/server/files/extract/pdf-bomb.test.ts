import { deflateSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { buildTextPdf } from "@test/fixtures/pdf";

import { extractKnowledge } from "./index";
import { extractPdf } from "./pdf";

const MIB = 1024 * 1024;

/** A flate stream whose decoded content is `bytes` spaces (a valid empty content stream). */
function spaceStream(bytes: number): Buffer {
  const data = deflateSync(Buffer.alloc(bytes, 0x20));
  return Buffer.concat([
    Buffer.from(`<< /Filter /FlateDecode /Length ${data.length} >>\nstream\n`, "latin1"),
    data,
    Buffer.from("\nendstream", "latin1"),
  ]);
}

/**
 * A PDF with one page per entry of `pages`; each page's `/Contents` lists the
 * given streams (a lone stream is written as a direct reference, several as an
 * array). Offsets are exact so pdf.js stays on its strict parsing path.
 */
function buildBombPdf(pages: readonly (readonly Buffer[])[]): Buffer {
  const objects: Buffer[] = [];
  const addObject = (body: Buffer | string) => {
    objects.push(typeof body === "string" ? Buffer.from(body, "latin1") : body);
    return objects.length;
  };
  addObject("<< /Type /Catalog /Pages 2 0 R >>");
  addObject("");
  const pageIds = pages.map((streams) => {
    const streamIds = streams.map((stream) => addObject(stream));
    const contents =
      streamIds.length === 1
        ? `${streamIds[0]} 0 R`
        : `[${streamIds.map((id) => `${id} 0 R`).join(" ")}]`;
    return addObject(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contents} >>`,
    );
  });
  objects[1] = Buffer.from(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`,
    "latin1",
  );

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets: number[] = [];
  let position = chunks[0]?.length ?? 0;
  objects.forEach((body, index) => {
    const wrapped = Buffer.concat([
      Buffer.from(`${index + 1} 0 obj\n`, "latin1"),
      body,
      Buffer.from("\nendobj\n", "latin1"),
    ]);
    offsets.push(position);
    position += wrapped.length;
    chunks.push(wrapped);
  });
  const xref = [
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${position}\n%%EOF\n`,
  ].join("");
  chunks.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(chunks);
}

const LIMIT_ERROR = "PDF inflates beyond the extraction limit";

describe("extractPdf inflate bound", () => {
  it("refuses a single stream that inflates beyond the budget", async () => {
    const bomb = buildBombPdf([[spaceStream(105 * MIB)]]);
    expect(bomb.length).toBeLessThan(MIB);

    expect(await extractKnowledge(bomb, "application/pdf", "terms.pdf")).toEqual({ status: "failed" });
    expect(await extractPdf(bomb)).toEqual({
      status: "failed",
      text: "",
      truncated: false,
      error: LIMIT_ERROR,
    });
  });

  it("refuses many pages whose streams add up beyond the budget", async () => {
    const stream = spaceStream(40 * MIB);
    const bomb = buildBombPdf([[stream], [stream], [stream]]);

    expect(await extractPdf(bomb)).toMatchObject({ status: "failed", error: LIMIT_ERROR });
  });

  it("refuses a /Contents array whose parts add up beyond the budget", async () => {
    const stream = spaceStream(40 * MIB);
    const bomb = buildBombPdf([[stream, stream, stream]]);

    expect(await extractPdf(bomb)).toMatchObject({ status: "failed", error: LIMIT_ERROR });
  });

  it("still extracts an ordinary multi-page document afterwards", async () => {
    const lines = Array.from({ length: 120 }, (_, index) => `line ${index}`).join(" ");
    const result = await extractPdf(buildTextPdf(lines.repeat(40)));

    expect(result.status).toBe("ok");
    expect(result.text).toContain("line 0 line 1");
    expect(globalThis.__pikaPdfInflateBudget).toBeUndefined();
  });

  it("serializes concurrent extractions so one bomb does not fail its neighbour", async () => {
    const bomb = buildBombPdf([[spaceStream(105 * MIB)]]);
    const [first, second, third] = await Promise.all([
      extractPdf(buildTextPdf("before the bomb")),
      extractPdf(bomb),
      extractPdf(buildTextPdf("after the bomb")),
    ]);

    expect(first.text).toContain("before the bomb");
    expect(second).toMatchObject({ status: "failed", error: LIMIT_ERROR });
    expect(third.text).toContain("after the bomb");
  });
});
