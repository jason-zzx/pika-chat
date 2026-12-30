// Writes hostile and unusual documents, e.g. a cell list that never advances or a page laid out in one table cell, for upload-bench.mjs.
//   node edge-cases.cjs <case> <file>     from the repository root
const JSZip = require("node:module").createRequire(`${process.cwd()}/package.json`)("jszip");
const O = "http://schemas.openxmlformats.org/", R = `${O}officeDocument/2006/relationships`, W = `xmlns:w="${O}wordprocessingml/2006/main" xmlns:r="${R}"`, S = `xmlns="${O}spreadsheetml/2006/main" xmlns:r="${R}"`;
const zip = async (parts) => { const z = new JSZip(); for (const [k, v] of Object.entries(parts)) z.file(k, v); return z.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }); };
const rels = (list) => `<Relationships xmlns="${O}package/2006/relationships">${list.map(([id, t, target, x = ""]) => `<Relationship Id="${id}" Type="${R}/${t}" Target="${target}" ${x}/>`).join("")}</Relationships>`;
const run = (t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`, para = (t) => `<w:p>${run(t)}</w:p>`;
const doc = (body, more = {}, r = []) => zip({ "_rels/.rels": rels([["a", "officeDocument", "word/document.xml"]]), "word/_rels/document.xml.rels": rels(r), "word/document.xml": `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`, ...more });
const book = (sheets, sst, target = (i) => `worksheets/s${i}.xml`) => zip({ "_rels/.rels": rels([["a", "officeDocument", "xl/workbook.xml"]]), "xl/_rels/workbook.xml.rels": rels([...sheets.map((_, i) => [`r${i}`, "worksheet", target(i)]), ["ss", "sharedStrings", "sharedStrings.xml"]]),
  "xl/workbook.xml": `<workbook ${S}><sheets>${sheets.map((_, i) => `<sheet name="S${i}" sheetId="${i + 1}" r:id="r${i}"/>`).join("")}</sheets></workbook>`, ...Object.fromEntries(sheets.map((x, i) => [`xl/worksheets/s${i}.xml`, `<worksheet ${S}><sheetData>${x}</sheetData></worksheet>`])), "xl/sharedStrings.xml": `<sst ${S}>${sst}</sst>` });
const ebook = (parts) => zip({ "META-INF/container.xml": '<container><rootfiles><rootfile full-path="a.opf"/></rootfiles></container>', "a.opf": '<package><manifest><item id="c" href="c.xhtml"/></manifest><spine><itemref idref="c"/></spine></package>', ...parts });
const cases = {
  async manyParts() { const x = {}; for (let i = 0; i < 80; i++) x[`customXml/item${i}.xml`] = `<a>${"<b/>".repeat(250000)}</a>`; return doc(para("kept"), x); },
  async denseStyles() { return doc(para("kept").repeat(4000), { "word/styles.xml": `<w:styles ${W}>${"<w:x/>".repeat(170000)}</w:styles>` }, [["s", "styles", "styles.xml"]]); },
  async denseBlock() { return doc(`<w:p>${"<w:r/>".repeat(80000)}${run("kept")}</w:p>`.repeat(20)); },
  async headBomb() { return doc(`<w:sdt x="${"y".repeat(500000)}"><w:sdtContent>${para("a").repeat(400000)}</w:sdtContent></w:sdt>`); },
  async deepNesting() { return doc("<w:sdt>".repeat(200000) + para("a")); },
  async denseAll() { return doc(`<w:p>${"<w:r/>".repeat(80000)}${run("kept")}</w:p>`.repeat(20), { "word/styles.xml": `<w:styles ${W}>${"<w:x/>".repeat(43000)}</w:styles>`, "word/numbering.xml": `<w:numbering ${W}>${"<w:x/>".repeat(40000)}</w:numbering>` }, [["s", "styles", "styles.xml"], ["n", "numbering", "numbering.xml"]]); },
  async denseHuge() { return doc(`<w:p>${"<w:r/>".repeat(80000)}${run("kept")}</w:p>`.repeat(190)); },
  async layoutTable() { return doc(`<w:tbl><w:tr><w:tc>${Array.from({ length: 4000 }, (_, i) => para(`line${i} ${"word ".repeat(120)}`)).join("")}</w:tc></w:tr></w:tbl>`); },
  async noText() { return doc("<w:p/>".repeat(8000000)); },
  async textBox() { const box = `<w:p>${run("outer")}<w:r><w:pict><w:txbxContent>${para("inner ".repeat(30)).repeat(40)}</w:txbxContent></w:pict></w:r></w:p>`; return doc(box.repeat(60)); },
  async missingNote() { return doc(`<w:p>${run("text")}<w:r><w:footnoteReference w:id="7"/></w:r></w:p>`); },
  async bigNotes() { return doc(Array.from({ length: 3000 }, (_, i) => `<w:p>${run(`p${i}`)}<w:r><w:footnoteReference w:id="${i}"/></w:r></w:p>`).join(""), { "word/footnotes.xml": `<w:footnotes ${W}>${Array.from({ length: 3000 }, (_, i) => `<w:footnote w:id="${i}">${para(`note${i} ${"z".repeat(400)}`)}</w:footnote>`).join("")}</w:footnotes>` }, [["f", "footnotes", "footnotes.xml"]]); },
  async emptyMain() { return zip({ "_rels/.rels": rels([["a", "officeDocument", "word/document.xml"]]), "word/document.xml": "" }); },
  async xManySheets() { return book(Array.from({ length: 100 }, (_, i) => `<row r="1"><c r="A1" t="s"><v>${i}</v></c></row>`), Array.from({ length: 1300000 }, (_, i) => `<si><t>string number ${i} ${"q".repeat(30)}</t></si>`).join(""), (i) => `/xl/worksheets/s${i}.xml`); },
  async xSparse() { return book([Array.from({ length: 500 }, (_, i) => `<row r="${i + 1}"><c r="XFD${i + 1}"><v>1</v></c></row>`).join("")], ""); },
  async xRepeated() { return book([Array.from({ length: 50000 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="s"><v>0</v></c></row>`).join("")], `<si><t>${"r".repeat(10000)}</t></si>`); },
  async xReversed() { const n = 60000; return book([Array.from({ length: n }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" t="s"><v>${n - 1 - i}</v></c></row>`).join("")], Array.from({ length: n }, (_, i) => `<si><t>row${n - 1 - i} ${"c".repeat(600)}</t></si>`).join("")); },
  async xEmptyStyled() { return book([Array.from({ length: 300000 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}" s="0"/><c r="B${i + 1}" s="0"/></row>`).join("") + `<row r="300001"><c r="A300001"><v>42</v></c></row>`], ""); },
  async xSameCell() { return book([`<row r="1">${'<c r="A1" t="s"><v>0</v></c>'.repeat(3400000)}</row>`], "<si><t>a</t></si>"); },
  async xStyles() { const b = await JSZip.loadAsync(await book(['<row r="1"><c r="A1" s="1"><v>1</v></c></row>'], "")); b.file("xl/styles.xml", `<styleSheet ${S}><cellXfs>${'<xf numFmtId="1"/>'.repeat(5000000)}</cellXfs></styleSheet>`); b.file("xl/_rels/workbook.xml.rels", rels([["r0", "worksheet", "worksheets/s0.xml"], ["st", "styles", "styles.xml"]])); return b.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }); },
  async xGiantText() { return book(['<row r="1"><c r="A1" t="s"><v>0</v></c></row>'], `<si><t>${"中".repeat(32000000)}</t></si>`); },
  async xGiantAttr() { return book([`<row r="1" x="${"中".repeat(32000000)}"><c r="A1"><v>1</v></c></row>`], ""); },
  async pGiantText() { return zip({ "ppt/slides/slide1.xml": `<p:sld xmlns:p="p" xmlns:a="a"><a:p><a:r><a:t>${"中".repeat(32000000)}</a:t></a:r></a:p></p:sld>` }); },
  async heavyFormat() { const f = '<w:rPr><w:rFonts w:ascii="Times New Roman" w:eastAsia="SimSun" w:hAnsi="Times New Roman" w:cs="Times New Roman"/><w:color w:val="000000"/><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>'; return doc(Array.from({ length: 8500 }, (_, i) => `<w:p>${`<w:r w:rsidRPr="00A12345">${f}<w:t xml:space="preserve">w${i % 1000} </w:t></w:r>`.repeat(12)}</w:p>`).join("")); },
  async eDense() { return ebook({ "c.xhtml": `<html><body>${`<p>${"<i></i>".repeat(8000)}kept</p>`.repeat(1700)}</body></html>` }); },
  async eEmpty() { return ebook({ "c.xhtml": `<html><body>${"<p></p>".repeat(13000000)}</body></html>` }); },
  async eVoid() { const p = `<p>one<br>two&nbsp;three</p><hr><img src="a.png">`; return ebook({ "c.xhtml": `<?xml version="1.0"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><meta charset="utf-8"><link rel="x"></head><body>${p.repeat(8000)}</body></html>` }); },
};
cases[process.argv[2]]().then((file) => require("node:fs").writeFileSync(process.argv[3], file));
