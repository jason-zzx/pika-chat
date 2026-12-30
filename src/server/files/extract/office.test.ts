import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";

import { buildDocx, buildDocxDocument, buildDocxTable } from "@test/fixtures/docx";
import { buildZip } from "@test/fixtures/zip";
import {
  DOCX_MEDIA_TYPE,
  XLSX_MEDIA_TYPE,
} from "@/lib/files/media-types";
import { MAX_EXTRACTED_CHARS } from "@/lib/files/constants";

import { extractOffice } from "./office";

type Cell = string | number;

function buildXlsx(sheets: Record<string, Cell[][]>): Buffer {
  const workbook = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) {
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), name);
  }
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

const WORD = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

describe("extractOffice — docx", () => {
  it("extracts paragraph text", async () => {
    const result = await extractOffice(
      buildDocx(["Hello docx", "Second paragraph"]),
      DOCX_MEDIA_TYPE,
    );
    expect(result.status).toBe("ok");
    expect(result.truncated).toBe(false);
    expect(result.text).toContain("Hello docx");
    expect(result.text).toContain("Second paragraph");
  });

  it("renders tables as Markdown so the structure survives", async () => {
    const result = await extractOffice(
      buildDocxTable([
        ["name", "age"],
        ["Ada", "36"],
      ]),
      DOCX_MEDIA_TYPE,
    );
    expect(result.status).toBe("ok");
    expect(result.text).toContain("| name | age |");
    // GFM separator row (dash widths are column-padded by the converter).
    expect(result.text).toMatch(/\|\s*-{3,}\s*\|\s*-{3,}\s*\|/);
    expect(result.text).toContain("Ada");
    expect(result.text).toContain("36");
  });

  it("keeps the formatting of a Word document", async () => {
    const run = (text: string, format = "") =>
      `<w:r><w:rPr>${format}</w:rPr><w:t xml:space="preserve">${text}</w:t></w:r>`;
    const item = (text: string, list: number, level = 0) =>
      `<w:p><w:pPr><w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${list}"/></w:numPr></w:pPr>${run(text)}</w:p>`;
    const levels = (format: string) =>
      [0, 1].map((level) => `<w:lvl w:ilvl="${level}"><w:numFmt w:val="${format}"/></w:lvl>`).join("");
    const result = await extractOffice(
      buildDocxDocument(
        `<w:p><w:pPr><w:pStyle w:val="H1"/></w:pPr>${run("Title")}</w:p>` +
          `<w:p>${run("bold", "<w:b/>")}${run(" ")}${run("italic", "<w:i/>")}${run(" ")}${run("struck", "<w:strike/>")}` +
          `${run(" x")}${run("2", '<w:vertAlign w:val="superscript"/>')}${run(" H")}${run("2", '<w:vertAlign w:val="subscript"/>')}${run("O ")}` +
          `<w:hyperlink xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="link">${run("site")}</w:hyperlink><w:r><w:footnoteReference w:id="2"/></w:r></w:p>` +
          item("first", 1) + item("nested", 1, 1) + item("dot", 2),
        [
          {
            name: "word/_rels/document.xml.rels",
            data: '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="link" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.com/" TargetMode="External"/></Relationships>',
          },
          {
            name: "word/styles.xml",
            data: `<w:styles ${WORD}><w:style w:type="paragraph" w:styleId="H1"><w:name w:val="heading 1"/></w:style></w:styles>`,
          },
          {
            name: "word/numbering.xml",
            data: `<w:numbering ${WORD}><w:abstractNum w:abstractNumId="1">${levels("decimal")}</w:abstractNum><w:abstractNum w:abstractNumId="2">${levels("bullet")}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="2"/></w:num></w:numbering>`,
          },
          {
            name: "word/footnotes.xml",
            data: `<w:footnotes ${WORD}><w:footnote w:id="2"><w:p>${run("the note")}</w:p></w:footnote></w:footnotes>`,
          },
        ],
      ),
      DOCX_MEDIA_TYPE,
    );
    expect(result.text).toBe(
      [
        "# Title",
        "",
        "**bold** _italic_ ~~struck~~ x<sup>2</sup> H<sub>2</sub>O [site](https://example.com/)[\\[1\\]](#footnote-2)",
        "",
        "1. first",
        "  1. nested",
        "* dot",
        "1. the note [↑](#footnote-ref-2)",
      ].join("\n"),
    );
  });

  it("loses nothing when a long document is converted in pieces", async () => {
    const indexes = Array.from({ length: 400 }, (_, i) => i);
    const run = (text: string) => `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`;
    const result = await extractOffice(
      buildDocxDocument(
        indexes
          .map(
            (i) =>
              `<w:p>${run(`paragraph ${i}; `)}${run("w ").repeat(8)}<w:r><w:footnoteReference w:id="${i}"/></w:r>` +
              `<w:r><w:pict><w:txbxContent><w:p>${run(`box ${i};`)}</w:p></w:txbxContent></w:pict></w:r></w:p>`,
          )
          .join(""),
        [
          {
            name: "word/footnotes.xml",
            data: `<w:footnotes ${WORD}>${indexes.map((i) => `<w:footnote w:id="${i}"><w:p>${run(`note ${i}; `)}${run("n").repeat(10)}</w:p></w:footnote>`).join("")}</w:footnotes>`,
          },
        ],
      ),
      DOCX_MEDIA_TYPE,
    );
    expect(result).toMatchObject({ status: "ok", truncated: false });
    for (const kind of ["paragraph", "box", "note"]) {
      const found = Array.from(result.text.matchAll(new RegExp(`${kind} (\\d+);`, "g")), (match) => Number(match[1]));
      expect(found).toEqual(indexes);
    }
  });

  it("fails a document made of a single huge paragraph", async () => {
    const result = await extractOffice(buildDocx(["word ".repeat(140_000)]), DOCX_MEDIA_TYPE);
    expect(result).toMatchObject({ status: "failed", text: "" });
  });

  it("reports a document with only blank paragraphs as empty", async () => {
    const result = await extractOffice(buildDocx([""]), DOCX_MEDIA_TYPE);
    expect(result.status).toBe("empty");
    expect(result.text).toBe("");
  });

  it("reports a corrupt docx as failed", async () => {
    const result = await extractOffice(
      Buffer.from("not a zip file at all"),
      DOCX_MEDIA_TYPE,
    );
    expect(result.status).toBe("failed");
    expect(result.text).toBe("");
    expect(result.error).toBeTruthy();
  });
});

describe("extractOffice — xlsx", () => {
  it("renders each sheet as a titled CSV block", async () => {
    const result = await extractOffice(
      buildXlsx({
        People: [
          ["name", "age"],
          ["Ada", 36],
        ],
        Totals: [["sum"], [36]],
      }),
      XLSX_MEDIA_TYPE,
    );
    expect(result.status).toBe("ok");
    expect(result.text).toContain("## People");
    expect(result.text).toContain("name,age");
    expect(result.text).toContain("Ada,36");
    expect(result.text).toContain("## Totals");
  });

  it("shows cells the way a spreadsheet displays them", async () => {
    const relationship = (id: string, type: string, target: string) =>
      `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`;
    const sheet = (rows: string) => `<worksheet><dimension ref="1:3"/><sheetData>${rows}</sheetData></worksheet>`;
    const result = await extractOffice(
      buildZip([
        {
          name: "xl/workbook.xml",
          data: '<workbook xmlns:r="r"><sheets><sheet name="Orders" r:id="b"/><sheet name="Names" r:id="a"/></sheets></workbook>',
        },
        {
          name: "xl/_rels/Workbook.xml.rels",
          data: `<Relationships>${relationship("a", "worksheet", "worksheets/sheet1.xml")}${relationship("b", "worksheet", "/xl/worksheets/sheet2.xml")}${relationship("s", "styles", "styles.xml")}${relationship("t", "sharedStrings", "sharedStrings.xml")}</Relationships>`,
        },
        {
          name: "xl/styles.xml",
          data: '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/><xf numFmtId="10"/></cellXfs></styleSheet>',
        },
        {
          name: "xl/sharedStrings.xml",
          data: "<sst><si><t>unused</t></si><si><r><t>東</t></r><r><t>京</t></r><rPh><t>トウキョウ</t></rPh></si><si><t>two_x000D_\nlines</t></si></sst>",
        },
        {
          name: "xl/worksheets/sheet1.xml",
          data: sheet('<row r="1"><c r="A1" t="s"><v>1</v></c><c r="B1" t="s"><v>2</v></c></row>'),
        },
        {
          name: "xl/worksheets/sheet2.xml",
          data: sheet(
            '<row r="1"><c r="A1" s="1"><v>45306</v></c><c r="B1" s="2"><v>0.1234</v></c><c r="D1" t="inlineStr"><is><t>a, b</t></is></c></row>' +
              '<row r="2"><c r="A2" s="1"/></row><row r="3"><c r="B3" t="b"><v>1</v></c></row>',
          ),
        },
      ]),
      XLSX_MEDIA_TYPE,
    );
    expect(result.text).toBe('## Orders\n\n2024-01-15,12.34%,,"a, b"\n,TRUE\n\n## Names\n\n東京,"two\nlines"');
  });

  it("reports a workbook with no cells as empty", async () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([]), "Empty");
    const buffer = XLSX.write(workbook, {
      type: "buffer",
      bookType: "xlsx",
    }) as Buffer;
    const result = await extractOffice(buffer, XLSX_MEDIA_TYPE);
    expect(result.status).toBe("empty");
  });

  it("truncates long workbooks and flags it", async () => {
    const rows = Array.from({ length: 4000 }, (_, index) => [
      `row-${index}`,
      "x".repeat(50),
    ]);
    const result = await extractOffice(buildXlsx({ Sheet1: rows }), XLSX_MEDIA_TYPE);
    expect(result.status).toBe("ok");
    expect(result.truncated).toBe(true);
    expect(result.text).toHaveLength(MAX_EXTRACTED_CHARS);
  });

  it("reports a corrupt xlsx as failed", async () => {
    const result = await extractOffice(
      Buffer.from("not a workbook"),
      XLSX_MEDIA_TYPE,
    );
    expect(result.status).toBe("failed");
    expect(result.error).toBeTruthy();
  });
});

describe("extractOffice — unsupported type", () => {
  it("fails cleanly for a non-office media type", async () => {
    const result = await extractOffice(
      Buffer.from("x"),
      "application/vnd.ms-excel",
    );
    expect(result.status).toBe("failed");
    expect(result.error).toContain("unsupported office media type");
  });
});
