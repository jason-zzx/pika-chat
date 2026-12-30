import "server-only";

import { SSF, utils } from "xlsx";

import { sanitizeExtractedText, type KnowledgeText } from "./knowledge";
import { extractionResult } from "./result";
import { readingLimit } from "./truncate";
import type { ExtractionResult } from "./types";
import { detached, prefixedId, relatedPart, relationships, scanXml } from "./xml-stream";
import { openZip, type ZipArchive } from "./zip";

/** About as many cell styles as Excel allows. */
const MAX_STYLES = 65_536;
/** Excel's limit. SSF parses the code again for every cell. */
const MAX_FORMAT_CODE_CHARS = 255;
/** Excel's limit. A format code may repeat the text of a cell once per character. */
const MAX_FORMATTED_CHARS = 32_767;
/** Built-in number formats that files use without defining them and that `SSF.format` does not know by id. */
const BUILT_IN_FORMATS: readonly [number, string][] = [
  [5, '"$"#,##0_);\\("$"#,##0\\)'],
  [6, '"$"#,##0_);[Red]\\("$"#,##0\\)'],
  [7, '"$"#,##0.00_);\\("$"#,##0.00\\)'],
  [8, '"$"#,##0.00_);[Red]\\("$"#,##0.00\\)'],
  [32, "h:mm:ss"],
  [33, "h:mm:ss"],
  [34, "h:mm:ss"],
  [35, "h:mm:ss"],
  [36, "m/d/yy"],
];

/** Takes the raw value of a cell, or for type `s` the decoded shared string. */
type CellFormatter = (type: string, value: string, style: number) => string;

/** `shared` numbers the shared strings in the order of their first use. They are read after the rows. */
type Cell = { column: number; text: string } | { column: number; shared: number; style: number };

interface Sheet {
  name: string;
  /** Column the CSV starts at. */
  firstColumn: number;
  rows: Cell[][];
}

/** Zero-based column of a cell reference such as `AB12`, or -1. Excel ends at `XFD`. */
function columnOf(reference: string): number {
  return utils.decode_col(/^[A-Z]{1,3}/.exec(reference)?.[0] ?? "");
}

/** Spreadsheets escape what XML cannot hold as `_x000D_`, which often precedes a line feed. */
function decodeString(text: string): string {
  return sanitizeExtractedText(
    text
      .replace(/_x([\da-f]{4})_/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
      .replaceAll("\r\n", "\n"),
  );
}

/** Day number of an ISO date cell. A bare time or an invalid date has none. */
function dayNumber(isoDate: string, date1904: boolean): number {
  const time = Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(isoDate) ? isoDate : `${isoDate}Z`);
  // 1970-01-01 as a day of the 1904 and the 1900 date system.
  return time / 86_400_000 + (date1904 ? 24_107 : 25_569);
}

async function readWorkbook(zip: ZipArchive, path: string) {
  const sheets: { name: string; link: string }[] = [];
  let date1904 = false;
  await scanXml([await zip.read(path)], {
    open(name, attributes) {
      if (name === "workbookPr") date1904 = ["1", "true"].includes(attributes.date1904 ?? "");
      if (name !== "sheet") return;
      sheets.push({ name: decodeString(attributes.name ?? ""), link: prefixedId(attributes) });
    },
  });
  return { sheets, date1904 };
}

/** Displays cell values the way SheetJS does, with the number formats of the workbook. */
async function readCellFormatter(
  zip: ZipArchive,
  path: string | undefined,
  date1904: boolean,
): Promise<CellFormatter> {
  const codes = new Map(BUILT_IN_FORMATS);
  const styles: number[] = [];
  if (path) {
    await scanXml(zip.text(path), {
      open(name, { numFmtId, formatCode = "" }, ancestors) {
        const parent = ancestors.at(-1);
        if (name === "numFmt" && parent === "numFmts" && codes.size < MAX_STYLES && formatCode.length <= MAX_FORMAT_CODE_CHARS) {
          codes.set(Number(numFmtId), formatCode);
        }
        if (name === "xf" && parent === "cellXfs" && styles.length < MAX_STYLES) styles.push(Number(numFmtId ?? 0));
      },
    });
  }

  function display(value: string | number | boolean, style: number): string {
    if (typeof value === "string" && value.length > MAX_FORMATTED_CHARS) return value;
    const id = styles[style] ?? 0;
    try {
      return SSF.format(codes.get(id) ?? id, value, { date1904 });
    } catch {
      // SSF throws on a code it cannot parse.
      return SSF.format("General", value);
    }
  }

  return (type, value, style) => {
    switch (type) {
      case "n":
        return display(parseFloat(value), style);
      case "b":
        return display(value === "1" || value === "true", style);
      case "d": {
        const day = dayNumber(value, date1904);
        return Number.isNaN(day) ? value : display(day, style);
      }
      case "e":
        return value;
      case "s":
        return display(value, style);
      default:
        return display(decodeString(value), style);
    }
  };
}

/**
 * Rows of all sheets up to the point where they print more than `limit`
 * characters. Shared strings do not count yet, so `isCut` means that the text
 * is longer than the limit unless they are blank. A damaged sheet keeps the
 * rows before the damage.
 */
async function readSheets(
  zip: ZipArchive,
  worksheets: ReadonlyMap<string, string>,
  format: CellFormatter,
  limit: number,
) {
  const sheets: Sheet[] = [];
  /** Indexes of the shared strings and the order of their first use. */
  const used = new Map<number, number>();
  const errors: unknown[] = [];
  let size = 0;
  let rowCount = 0;
  const isCut = () => size > limit || rowCount > limit;

  for (const [path, sheetName] of worksheets) {
    if (isCut()) break;
    const sheet: Sheet = { name: sheetName, firstColumn: Infinity, rows: [] };
    sheets.push(sheet);
    let row: Cell[] = [];
    let column = -1;
    let type = "n";
    let style = 0;
    let value = "";
    await scanXml(zip.text(path), {
      open(name, attributes) {
        // Writers that do not know the range yet put a single cell there.
        if (name === "dimension" && attributes.ref?.includes(":")) {
          const firstColumn = columnOf(attributes.ref);
          // A range of whole rows such as `1:10` names no column.
          if (firstColumn >= 0) sheet.firstColumn = firstColumn;
        }
        if (name === "row") {
          row = [];
          column = -1;
        }
        if (name === "c") {
          column = attributes.r ? columnOf(attributes.r) : column + 1;
          type = attributes.t ?? "n";
          style = Number(attributes.s ?? 0);
          value = "";
        }
      },
      text(text, path) {
        const parent = path.at(-1);
        const isValue = type === "inlineStr" ? parent === "t" && path.at(-2) !== "rPh" : parent === "v";
        if (isValue && value.length <= limit) value += text;
      },
      close(name) {
        if (name !== "c" || isCut()) return;
        // Of a shared string this only tells whether the format hides it.
        const text = value && format(type, value, style);
        // Cells out of order would print without making the text longer.
        if (!text || column <= (row.at(-1)?.column ?? -1)) return;
        if (!row.length) {
          const firstColumn = Math.min(sheet.firstColumn, column);
          // A row that starts further left indents the ones before it.
          if (sheet.rows.length) size += sheet.rows.length * (sheet.firstColumn - firstColumn);
          sheet.firstColumn = firstColumn;
          sheet.rows.push(row);
          rowCount++;
        }
        size += column - (row.at(-1)?.column ?? sheet.firstColumn);
        if (type !== "s") {
          size += text.length;
          row.push({ column, text: detached(text) });
          return;
        }
        const index = Number(value);
        const shared = used.get(index) ?? used.size;
        used.set(index, shared);
        row.push({ column, shared, style });
      },
    }, isCut).catch((error: unknown) => errors.push(error));
  }
  return { sheets, used, errors, isCut: isCut() };
}

/**
 * The shared strings the rows use by the order of their first use, read in one
 * pass. They print in that order, so once the earliest ones exceed the limit,
 * the later ones are never printed and need not be kept.
 */
async function readSharedStrings(zip: ZipArchive, path: string, used: ReadonlyMap<number, number>, limit: number) {
  const strings = Array.from(used, () => "");
  let index = -1;
  let value = "";
  let size = 0;
  let missing = used.size;
  await scanXml(zip.text(path), {
    open(name) {
      if (name !== "si") return;
      index++;
      value = "";
    },
    text(text, path) {
      if (path.at(-1) === "t" && path.at(-2) !== "rPh" && used.has(index) && value.length <= limit) value += text;
    },
    close(name) {
      const order = used.get(index);
      if (name !== "si" || order === undefined) return;
      missing--;
      if (order >= strings.length) return;
      const text = detached(decodeString(value).slice(0, limit + 1));
      strings[order] = text;
      size += text.length;
      // The strings that are kept take up to twice the limit.
      if (size <= 3 * limit) return;
      size = 0;
      strings.length = 1 + strings.findIndex((kept) => (size += kept.length) > limit);
    },
  }, () => missing === 0);
  return strings;
}

/** The rows of one sheet as CSV, cut soon after `limit` characters: thousands of cells may share one long string. */
function sheetCsv(
  { firstColumn, rows }: Sheet,
  strings: readonly string[],
  format: CellFormatter,
  limit: number,
): string {
  let csv = "";
  for (const row of rows) {
    let line = "";
    let column = firstColumn;
    for (const cell of row) {
      line += ",".repeat(cell.column - column);
      column = cell.column;
      const text = "text" in cell ? cell.text : format("s", strings[cell.shared] ?? "", cell.style);
      // SheetJS also quotes a leading ID, which Excel would take for a SYLK file.
      const isQuoted = /[",\n]/.test(text) || (text === "ID" && !csv && !line);
      line += isQuoted ? `"${text.replaceAll('"', '""')}"` : text;
      if (csv.length + line.length > limit) break;
    }
    if (line) csv += (csv ? "\n" : "") + line;
    if (csv.length > limit) break;
  }
  return csv;
}

/**
 * Renders every sheet as a titled CSV block. CSV keeps the table shape the
 * model needs without pulling in a markdown table writer, and survives ragged
 * rows that a markdown table would mangle.
 *
 * SheetJS only formats the numbers: it reads whole parts into memory, and a
 * workbook inflates to far more cells than the text limit lets through.
 */
export async function extractXlsx(buffer: Buffer, knowledge?: KnowledgeText): Promise<ExtractionResult> {
  const limit = readingLimit(knowledge);
  const zip = await openZip(buffer);
  const workbookPath = relatedPart(zip, await relationships(zip, ""), "officeDocument") ?? zip.partName("xl/workbook.xml");
  const links = await relationships(zip, workbookPath);
  const workbook = await readWorkbook(zip, workbookPath);
  const format = await readCellFormatter(zip, relatedPart(zip, links, "styles"), workbook.date1904);

  const linksById = new Map(links.map((link) => [link.id, link]));
  /** Names by path. A workbook could list one large sheet thousands of times. */
  const worksheets = new Map<string, string>();
  for (const { name, link } of workbook.sheets) {
    const part = linksById.get(link);
    if (!part || !zip.has(part.target) || worksheets.has(part.target)) {
      if (knowledge) knowledge.coverage = "missingSections";
      continue;
    }
    // Chart sheets have no cells.
    if (part.type === "worksheet") worksheets.set(part.target, name);
  }
  const { sheets, used, errors, isCut: isReadingCut } = await readSheets(zip, worksheets, format, limit);
  const stringsPath = relatedPart(zip, links, "sharedStrings");
  const strings = stringsPath && used.size
    ? await readSharedStrings(zip, stringsPath, used, limit)
    : [];

  const sections: string[] = [];
  let length = 0;
  let isCut = isReadingCut;
  for (const sheet of sheets) {
    const csv = sheetCsv(sheet, strings, format, limit - length);
    isCut ||= csv.length > limit - length;
    // Trimmed, a text that was cut could fall below the limit and pass for complete.
    const text = isCut ? csv : csv.trim();
    if (!text.trim()) continue;
    knowledge?.add(text, { sheet: sheet.name });
    sections.push(`## ${sheet.name}\n\n${text}`);
    length += text.length;
    if (length > limit) break;
  }
  // The cells after the cut are missing, but the text is too short to show it.
  if (isCut && length <= limit) throw new Error("too many blank cells");
  if (knowledge && errors.length) knowledge.coverage = "missingSections";
  return extractionResult(sections, errors);
}
