// Generates the measurement files. Run from the repository root:
//   node <this file> <output directory>
// All of them are valid documents below the app's 20 MiB upload and 100 MiB inflate limits.
const { createRequire } = require("node:module");
const { join } = require("node:path");
const { writeFileSync } = require("node:fs");
const JSZip = createRequire(join(process.cwd(), "package.json"))("jszip");

const out = process.argv[2];
const MIB = 1048576;
const TEXT = "The quick brown fox jumps over the lazy dog and keeps running.";
const PKG = "http://schemas.openxmlformats.org/";
const REL = `${PKG}officeDocument/2006/relationships/`;
const SHEET = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const fill = (piece, mib) => piece.repeat(Math.floor((mib * MIB) / piece.length));
const rels = (...items) =>
  `<?xml version="1.0"?><Relationships xmlns="${PKG}package/2006/relationships">${items
    .map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${REL}${type}" Target="${target}"/>`).join("")}</Relationships>`;
const types = (...items) =>
  `<?xml version="1.0"?><Types xmlns="${PKG}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${items
    .map(([part, type]) => `<Override PartName="${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`).join("")}</Types>`;

async function save(name, parts) {
  const zip = new JSZip();
  for (const [path, data] of Object.entries(parts)) zip.file(path, data);
  const bytes = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  writeFileSync(join(out, name), bytes);
  console.log(name, `${(bytes.length / 1024).toFixed(0)} KB`);
}

const docx = (mib) => save(`doc-${mib}.docx`, {
  "[Content_Types].xml": types(["/word/document.xml", "wordprocessingml.document.main"]),
  "_rels/.rels": rels(["officeDocument", "word/document.xml"]),
  "word/document.xml": `<?xml version="1.0"?><w:document xmlns:w="${PKG}wordprocessingml/2006/main"><w:body>${fill(`<w:p><w:r><w:t>${TEXT}</w:t></w:r></w:p>`, mib)}</w:body></w:document>`,
});

const xlsx = (name, rows, strings) => save(name, {
  "[Content_Types].xml": types(["/xl/workbook.xml", "spreadsheetml.sheet.main"], ["/xl/worksheets/sheet1.xml", "spreadsheetml.worksheet"],
    ["/xl/styles.xml", "spreadsheetml.styles"], ["/xl/sharedStrings.xml", "spreadsheetml.sharedStrings"]),
  "_rels/.rels": rels(["officeDocument", "xl/workbook.xml"]),
  "xl/workbook.xml": `<?xml version="1.0"?><workbook ${SHEET} xmlns:r="${REL.slice(0, -1)}"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": rels(["worksheet", "worksheets/sheet1.xml"], ["styles", "styles.xml"], ["sharedStrings", "sharedStrings.xml"]),
  "xl/worksheets/sheet1.xml": `<?xml version="1.0"?><worksheet ${SHEET}><sheetData>${rows.join("")}</sheetData></worksheet>`,
  // Style 1 is a yyyy-mm-dd date, style 2 a 0.00% percentage.
  "xl/styles.xml": `<?xml version="1.0"?><styleSheet ${SHEET}><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy\\-mm\\-dd"/></numFmts><fonts count="1"><font/></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="10" applyNumberFormat="1"/></cellXfs></styleSheet>`,
  "xl/sharedStrings.xml": `<?xml version="1.0"?><sst ${SHEET}>${strings.join("")}</sst>`,
});
const numberRows = (mib) => {
  const rows = [];
  for (let r = 1, size = 0; size < mib * MIB; r++) {
    const row = `<row r="${r}">${[..."ABCDEFGHIJ"].map((c) => `<c r="${c}${r}"><v>${(r * 7919 + c.charCodeAt(0)) % 100000}</v></c>`).join("")}</row>`;
    rows.push(row);
    size += row.length;
  }
  return rows;
};
const strings = (count) => Array.from({ length: count }, (_, i) =>
  `<si><t>Order ${i + 1} for customer ${((i + 1) * 7919) % 99991}, "north" &amp; east</t></si>`);
const mixedRows = (count) => Array.from({ length: count }, (_, i) => {
  const r = i + 1;
  return `<row r="${r}"><c r="A${r}" t="s"><v>${i}</v></c><c r="B${r}" s="1"><v>${45000 + (r % 700)}</v></c><c r="C${r}" s="2"><v>0.${(r % 89) + 10}</v></c><c r="E${r}"><v>${r * 3}</v></c></row>`;
});

const pptx = (mib) => save(`deck-${mib}.pptx`, {
  "[Content_Types].xml": types(["/ppt/presentation.xml", "presentationml.presentation.main"], ["/ppt/slides/slide1.xml", "presentationml.slide"]),
  "_rels/.rels": rels(["officeDocument", "ppt/presentation.xml"]),
  "ppt/presentation.xml": `<?xml version="1.0"?><p:presentation xmlns:p="${PKG}presentationml/2006/main" xmlns:r="${REL.slice(0, -1)}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>`,
  "ppt/_rels/presentation.xml.rels": rels(["slide", "slides/slide1.xml"]),
  "ppt/slides/slide1.xml": `<?xml version="1.0"?><p:sld xmlns:p="${PKG}presentationml/2006/main" xmlns:a="${PKG}drawingml/2006/main">${fill(`<a:p><a:r><a:t>${TEXT}</a:t></a:r></a:p>`, mib)}</p:sld>`,
});

const epub = (mib) => save(`book-${mib}.epub`, {
  mimetype: "application/epub+zip",
  "META-INF/container.xml": `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  "book.opf": `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf"><manifest><item id="c" href="c.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="c"/></spine></package>`,
  "c.xhtml": `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body>${fill(`<p>${TEXT}</p>`, mib)}</body></html>`,
});

(async () => {
  for (const mib of [1, 5, 10, 60, 95]) await docx(mib);
  for (const mib of [50, 90]) await xlsx(`numbers-${mib}.xlsx`, numberRows(mib), []);
  await xlsx("mixed.xlsx", mixedRows(200_000), strings(200_000));
  await xlsx("strings-90.xlsx", mixedRows(50), strings(1_400_000));
  for (const mib of [5, 25]) await pptx(mib);
  for (const mib of [1, 5]) await epub(mib);
})();
