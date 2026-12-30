import { strict as assert } from "node:assert";
import JSZip from "jszip";
import * as XLSX from "xlsx";
import { expect, it } from "vitest";

import { DOCX_MEDIA_TYPE, PPTX_MEDIA_TYPE, XLSX_MEDIA_TYPE } from "@/lib/files/media-types";
import { buildDocx, buildDocxDocument } from "@test/fixtures/docx";
import { buildEpub } from "@test/fixtures/epub";
import { buildBrokenPdf, buildScannedPdf, buildTextPdf } from "@test/fixtures/pdf";
import { buildPptx } from "@test/fixtures/pptx";
import { extractDocument, extractKnowledge } from "./index";

it.each([100_006, 500_000, 500_001])("checks the entire sanitized %i-character original without changing the chat cache", async (length) => {
  const text = "首条".padEnd(1599, "甲") + "😀" + "乙".repeat(length - 1603) + "末条";
  const bytes = Buffer.from(`\x00${text}`);
  expect((await extractDocument(bytes, "text/plain")).text).not.toContain("末条");
  const result = await extractKnowledge(bytes, "text/plain", "file.txt");
  if (length > 500_000) return expect(result).toEqual({ status: "tooLong" });
  assert(result.status === "ok");
  let body = "";
  for (const chunk of result.chunks) {
    expect(chunk.body).toHaveLength(Math.min(chunk.body.length, 1600));
    expect(chunk.body).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/);
    body += chunk.body.slice(body.length - chunk.start);
  }
  expect(body).toBe(text);
});

it("reports a readable but oversized chapter even when an earlier EPUB section is missing", async () => {
  const epub = buildEpub([
    { id: "missing", body: "", omitFile: true },
    { id: "long", body: `<p>${"x".repeat(500_001)}</p>` },
  ]);
  expect(await extractKnowledge(epub, "application/epub+zip", "book.epub")).toEqual({ status: "tooLong" });
});

it("reports an oversized readable slide even after a broken slide", async () => {
  const zip = await JSZip.loadAsync(buildPptx([{}, { body: ["x".repeat(500_001)] }]));
  zip.file("ppt/slides/slide1.xml", "");
  const bytes = await zip.generateAsync({ type: "nodebuffer" });
  expect(await extractKnowledge(bytes, PPTX_MEDIA_TYPE, "deck.pptx")).toEqual({ status: "tooLong" });
});

it("keeps the rows before the damage and the other sheets of a workbook", async () => {
  const workbook = XLSX.utils.book_new();
  for (const name of ["Cut", "Whole"]) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([[name]]), name);
  const zip = await JSZip.loadAsync(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
  const extract = async () => extractKnowledge(await zip.generateAsync({ type: "nodebuffer" }), XLSX_MEDIA_TYPE, "a.xlsx");
  zip.file("xl/worksheets/sheet1.xml", "<worksheet><sheetData><row><c><v>1</v></c></row><row><c><v>2");
  expect(await extract()).toMatchObject({ status: "ok", coverage: "missingSections", chunks: [{ body: "1\n\nWhole" }] });
  zip.file("xl/worksheets/sheet1.xml", "").file("xl/worksheets/sheet2.xml", "<worksheet>");
  expect(await extract()).toEqual({ status: "failed" });
});

it("does not repeat a link target or the width of a column until a small document fills the memory", async () => {
  const run = (text: string) => `<w:r><w:t>${text}</w:t></w:r>`;
  const row = (text: string) => `<w:tr><w:tc><w:p>${run(text)}</w:p></w:tc></w:tr>`;
  const link = `<w:hyperlink xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="link">${run("a")}</w:hyperlink>`;
  const extract = (body: string) => extractKnowledge(buildDocxDocument(body, [{
    name: "word/_rels/document.xml.rels",
    data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="link" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/${"x".repeat(8000)}" TargetMode="External"/></Relationships>`,
  }]), DOCX_MEDIA_TYPE, "small.docx");
  expect(await extract(`<w:p>${(link + run("b")).repeat(100)}</w:p>`)).toMatchObject({ status: "ok" });
  expect(await extract(`<w:tbl>${row("x".repeat(5000))}${row("y").repeat(200)}</w:tbl>`)).toMatchObject({ status: "ok" });
});

it("uses actual PDF page numbers and distinguishes partial, scanned, and corrupt documents", async () => {
  const pdf = buildTextPdf("First".padEnd(3600, " ") + " ".repeat(3600) + "Third");
  const extract = (bytes: Buffer) => extractKnowledge(bytes, "application/pdf", "terms.pdf");
  expect(await extract(pdf)).toMatchObject({ status: "ok", coverage: "blankPages", chunks: [{
    body: "First\n\nThird", locations: [{ location: { page: 1 } }, { location: { page: 3 } }],
  }] });
  expect(await extract(buildScannedPdf())).toEqual({ status: "empty" });
  expect(await extract(buildBrokenPdf())).toEqual({ status: "failed" });
});

it("resolves slide order and speaker notes independently of internal part numbers", async () => {
  const zip = await JSZip.loadAsync(buildPptx([{ body: ["Last"], notes: ["First note"] }, { body: ["First"] }]));
  zip.file("ppt/presentation.xml", '<p:presentation xmlns:p="p" xmlns:r="r"><p:sldIdLst><p:sldId id="1" r:id="b"/><p:sldId id="2" r:id="a"/></p:sldIdLst></p:presentation>');
  zip.file("ppt/_rels/presentation.xml.rels", '<Relationships><Relationship Id="a" Type="r/slide" Target="slides/slide1.xml"/><Relationship Id="b" Type="r/slide" Target="slides/slide2.xml"/></Relationships>');
  zip.file("ppt/slides/_rels/slide2.xml.rels", '<Relationships><Relationship Id="n" Type="r/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>');
  const result = await extractKnowledge(await zip.generateAsync({ type: "nodebuffer" }), PPTX_MEDIA_TYPE, "deck.pptx");
  expect(result).toMatchObject({ status: "ok", chunks: [{ body: "First\n\nFirst note\n\nLast",
    locations: [{ location: { slide: 1 } }, { location: { slide: 2 } }],
  }] });
});

it("retains real sheet and chapter names, but never invents them from code or plain text", async () => {
  const workbook = XLSX.utils.book_new();
  for (const name of ["East", "West"]) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["price"], [name]]), name);
  const bytes: Buffer = XLSX.write(workbook, { type: "buffer", bookType: "xlsx" });
  expect(await extractKnowledge(bytes, XLSX_MEDIA_TYPE, "prices.xlsx")).toMatchObject({ chunks: [{
    body: "price\nEast\n\nprice\nWest", locations: [{ location: { sheet: "East" } }, { location: { sheet: "West" } }],
  }] });
  expect(await extractKnowledge(buildDocx(["only text"]), DOCX_MEDIA_TYPE, "word.docx")).toMatchObject({
    chunks: [{ body: "only text", locations: [] }],
  });
  const epub = buildEpub([{ id: "a", body: "<h1>One</h1><p>first</p>" }, { id: "b", body: "", omitFile: true }]);
  expect(await extractKnowledge(epub, "application/epub+zip", "a.epub")).toMatchObject({
    coverage: "missingSections", chunks: [{ locations: [{ location: { heading: "One" } }] }],
  });
  const text = Buffer.from("# First\n```\n# fake\n```\n## Second\ntext");
  expect(await extractKnowledge(text, "text/plain", "a.md")).toMatchObject({ chunks: [{
    locations: [{ location: { heading: "First" } }, { location: { heading: "Second" } }],
  }] });
  for (const ext of ["py", "yaml", "csv", "txt"]) {
    expect(await extractKnowledge(text, "", `file.${ext}`)).toMatchObject({ chunks: [{ locations: [] }] });
  }
  for (const mediaType of ["image/png", "audio/wav", "video/mp4"]) {
    expect(await extractKnowledge(text, mediaType, "file.txt")).toEqual({ status: "unsupported" });
  }
});
