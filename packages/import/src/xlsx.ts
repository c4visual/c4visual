import type { ImportReadLimits } from "./errors";
import {
  CellBudget,
  type ImportSheet,
  requireCellLength,
  requireSheetName,
  SheetRows,
  type WorkbookSheets,
} from "./sheets";
import {
  damaged,
  MAX_COLUMN,
  MAX_ROW,
  numberText,
  parseXml as parseAnyXml,
  type XmlHandlers,
  ZipPackage,
} from "./zip-xml";

// An `.xlsx` workbook (ECMA-376 SpreadsheetML, transitional or strict) read into sheets of cell
// texts: the package relationships lead to the workbook, its relationships to the worksheets and
// the shared strings. Styles, number formats, comments and drawings are not read.

/** Namespace URI → the prefix element and attribute names get (saxen's namespace mode). */
const NAMESPACES = {
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main": "s",
  "http://purl.oclc.org/ooxml/spreadsheetml/main": "s",
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships": "r",
  "http://purl.oclc.org/ooxml/officeDocument/relationships": "r",
  "http://schemas.openxmlformats.org/package/2006/relationships": "p",
} as const;

/** Relationship types by the end of their URI (transitional and strict differ in the rest). */
const OFFICE_DOCUMENT = "/officeDocument";
const WORKSHEET = "/worksheet";
const SHARED_STRINGS = "/sharedStrings";

/**
 * SpreadsheetML's escape of characters XML cannot hold (`_x000D_` for a carriage return; a
 * literal `_x` is written `_x005F_x`), undone in cell strings.
 */
function unescapeOoxml(text: string): string {
  if (!text.includes("_x")) return text;
  return text.replace(/_x([0-9a-fA-F]{4})_/g, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

function parseXml(xml: string, part: string, handlers: XmlHandlers): void {
  parseAnyXml(xml, part, NAMESPACES, handlers);
}

interface Relationship {
  readonly type: string;
  /** The target part's zip entry name. */
  readonly target: string;
}

/** The relationships part of a part: `xl/workbook.xml` → `xl/_rels/workbook.xml.rels`. */
function relsPart(part: string): string {
  const slash = part.lastIndexOf("/");
  return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`;
}

/** A relationship target as a zip entry name: relative to the source part's folder, or absolute. */
function resolveTarget(source: string, target: string): string {
  const base = target.startsWith("/") ? [] : source.split("/").slice(0, -1);
  for (const segment of target.split("/")) {
    if (segment === "..") base.pop();
    else if (segment !== "." && segment !== "") base.push(segment);
  }
  return base.join("/");
}

/** The internal relationships of `source` by id (`source` `""` is the package itself). */
function readRelationships(pkg: ZipPackage, source: string): Map<string, Relationship> {
  const part = source === "" ? "_rels/.rels" : relsPart(source);
  const xml = pkg.read([part]).get(part);
  const relationships = new Map<string, Relationship>();
  if (xml === undefined) return relationships;
  parseXml(xml, part, {
    open(name, attrs) {
      if (name !== "p:Relationship") return;
      const { Id: id, Type: type, Target: target, TargetMode: mode } = attrs();
      if (id === undefined || type === undefined || target === undefined) return;
      if (mode === "External") return;
      relationships.set(id, { type, target: resolveTarget(source, target) });
    },
  });
  return relationships;
}

function firstOfType(
  relationships: ReadonlyMap<string, Relationship>,
  type: string,
): string | undefined {
  for (const relationship of relationships.values()) {
    if (relationship.type.endsWith(type)) return relationship.target;
  }
  return undefined;
}

interface SheetEntry {
  readonly name: string;
  readonly part: string;
  readonly hidden: boolean;
}

/**
 * The worksheets in tab order, hidden ones marked (chart sheets are left out). Two sheets of one
 * part are `unsupported_format`: Excel and LibreOffice never write them, and each would parse the
 * part again.
 */
function readSheetList(
  xml: string,
  workbook: string,
  relationships: ReadonlyMap<string, Relationship>,
): SheetEntry[] {
  const sheets: SheetEntry[] = [];
  const parts = new Set<string>();
  parseXml(xml, workbook, {
    open(name, attrs) {
      if (name !== "s:sheet") return;
      const { name: sheetName, state, "r:id": id } = attrs();
      if (sheetName === undefined || id === undefined) return;
      const relationship = relationships.get(id);
      if (relationship === undefined || !relationship.type.endsWith(WORKSHEET)) return;
      if (parts.has(relationship.target)) {
        throw damaged(`The worksheet part ${relationship.target} is listed twice`);
      }
      parts.add(relationship.target);
      const hidden = state === "hidden" || state === "veryHidden";
      sheets.push({ name: requireSheetName(sheetName), part: relationship.target, hidden });
    },
  });
  return sheets;
}

/** The shared string table: the text of each `si`, phonetic runs (`rPh`) left out. */
function readSharedStrings(xml: string, part: string): string[] {
  const strings: string[] = [];
  let current: string | undefined;
  let inText = false;
  let phonetic = 0;
  parseXml(xml, part, {
    open(name) {
      if (name === "s:si") current = "";
      else if (name === "s:rPh") phonetic++;
      else if (name === "s:t") inText = phonetic === 0 && current !== undefined;
    },
    close(name) {
      if (name === "s:si") {
        strings.push(unescapeOoxml(current ?? ""));
        current = undefined;
      } else if (name === "s:rPh") phonetic--;
      else if (name === "s:t") inText = false;
    },
    text(value) {
      if (inText) current += value;
    },
  });
  return strings;
}

/** `B12` → column index 1 (A = 0); `undefined` if the reference is not a cell reference. */
function columnOf(reference: string): number | undefined {
  const match = /^([A-Z]{1,3})[1-9][0-9]*$/.exec(reference);
  if (match === null) return undefined;
  let column = 0;
  for (const letter of match[1] ?? "") column = column * 26 + (letter.charCodeAt(0) - 64);
  return column <= MAX_COLUMN ? column - 1 : undefined;
}

/**
 * The rows of one worksheet. A cell's text by its type `t`: `s` the shared string, `inlineStr`
 * its inline text, `str` (a formula's text), `e` (an error such as `#DIV/0!`) and `d` (an ISO
 * date) the cached value as written, `b` `TRUE` or `FALSE`, `n` (the default) the number in its
 * shortest form. A formula cell gives its cached value; dates and other formats stay numbers,
 * since styles are not read. A row names its `n` cells as `numeric`.
 */
function readWorksheet(
  xml: string,
  sheet: SheetEntry,
  sharedStrings: readonly string[],
  budget: CellBudget,
): ImportSheet {
  const rows = new SheetRows(sheet.name, budget);
  let rowNumber = 0;
  let cells: string[] | undefined;
  let numeric = new Set<number>();
  let column = -1;
  let type = "n";
  let value: string | undefined;
  let inline: string | undefined;
  let capture: "value" | "inline" | undefined;
  let phonetic = 0;

  const cellText = (): string => {
    switch (type) {
      case "s": {
        if (value === undefined || value.trim() === "") return "";
        const index = Number(value);
        const text = Number.isInteger(index) ? sharedStrings[index] : undefined;
        if (text === undefined) {
          throw damaged(`Sheet ${JSON.stringify(sheet.name)} refers to a missing shared string`);
        }
        return text;
      }
      case "inlineStr":
        return unescapeOoxml(inline ?? "");
      case "b":
        return value === undefined || value === "" ? "" : value.trim() === "1" ? "TRUE" : "FALSE";
      case "str":
        return unescapeOoxml(value ?? "");
      case "n":
        return numberText(value ?? "");
      default:
        return value ?? "";
    }
  };

  parseXml(xml, sheet.part, {
    open(name, attrs) {
      switch (name) {
        case "s:row": {
          const { r } = attrs();
          const number = r === undefined ? rowNumber + 1 : Number(r);
          if (!Number.isInteger(number) || number <= rowNumber || number > MAX_ROW) {
            throw damaged(`Sheet ${JSON.stringify(sheet.name)} has an invalid row number`);
          }
          rowNumber = number;
          cells = [];
          numeric = new Set();
          column = -1;
          return;
        }
        case "s:c": {
          const { r, t } = attrs();
          const at = r === undefined ? column + 1 : columnOf(r);
          if (at === undefined || at >= MAX_COLUMN) {
            throw damaged(`Sheet ${JSON.stringify(sheet.name)} has an invalid cell reference`);
          }
          column = at;
          type = t ?? "n";
          value = undefined;
          inline = undefined;
          return;
        }
        case "s:v":
          value = "";
          capture = "value";
          return;
        case "s:is":
          inline = "";
          return;
        case "s:rPh":
          phonetic++;
          return;
        case "s:t":
          if (inline !== undefined && phonetic === 0) capture = "inline";
          return;
        default:
          return;
      }
    },
    close(name) {
      switch (name) {
        case "s:v":
        case "s:t":
          capture = undefined;
          return;
        case "s:rPh":
          phonetic--;
          return;
        case "s:c": {
          // Past the row limit no row is kept: its cells are neither read nor padded.
          if (cells === undefined || rows.full) return;
          const text = cellText();
          if (text === "") return;
          // A shared string is checked where a cell takes it: one no kept cell names costs nothing.
          requireCellLength(text, "xlsx");
          while (cells.length < column) cells.push("");
          cells[column] = text;
          if (type === "n") numeric.add(column);
          else numeric.delete(column);
          return;
        }
        case "s:row":
          if (cells !== undefined && !rows.full) rows.add(rowNumber, cells, numeric);
          cells = undefined;
          return;
        default:
          return;
      }
    },
    text(text) {
      if (capture === "value") value += text;
      else if (capture === "inline") inline += text;
    },
  });
  return rows.sheet();
}

/**
 * Reads an `.xlsx` workbook into its visible worksheets, in tab order, and the names of its hidden
 * ones (not read). Inflates only the parts it needs (package and workbook relationships, the
 * workbook, the shared strings, the visible worksheets), each within `maxBytes` by its declared
 * size first. `.xlsb` (a zip without a SpreadsheetML workbook) and damaged packages are
 * `unsupported_format`, as is a workbook that keeps more than `IMPORT_LIMITS.maxCells` cells
 * (`budget`: a row whose only cell is in column XFD is 16384 cells); a sheet with more than
 * `IMPORT_LIMITS.maxRows` data rows is not refused here but marked `overLimit`. `readImportFile`
 * reads an `.ods` zip with `readOds` instead.
 *
 * @throws ImportError `invalid_import`, `payload_too_large`
 */
export function readXlsx(
  data: Uint8Array | ZipPackage,
  limits: ImportReadLimits,
  budget: CellBudget = new CellBudget(),
): WorkbookSheets {
  const pkg = data instanceof ZipPackage ? data : new ZipPackage(data, limits);
  const workbook = firstOfType(readRelationships(pkg, ""), OFFICE_DOCUMENT);
  if (workbook === undefined || !workbook.endsWith(".xml") || !pkg.has(workbook)) {
    throw damaged("The file is not an .xlsx workbook");
  }
  const xml = pkg.read([workbook]).get(workbook) ?? "";
  const relationships = readRelationships(pkg, workbook);
  const listed = readSheetList(xml, workbook, relationships);
  const sheets = listed.filter((sheet) => !sheet.hidden);
  const hiddenSheets = listed.filter((sheet) => sheet.hidden).map((sheet) => sheet.name);
  const date1904 = readDate1904(xml, workbook);
  const sharedPart = firstOfType(relationships, SHARED_STRINGS);
  const parts = pkg.read([
    ...(sharedPart === undefined ? [] : [sharedPart]),
    ...sheets.map((sheet) => sheet.part),
  ]);
  const shared = sharedPart === undefined ? undefined : parts.get(sharedPart);
  const sharedStrings =
    shared === undefined || sharedPart === undefined ? [] : readSharedStrings(shared, sharedPart);
  return {
    sheets: sheets.map((sheet) => {
      const xml = parts.get(sheet.part);
      if (xml === undefined) throw damaged(`The worksheet part ${sheet.part} is missing`);
      return readWorksheet(xml, sheet, sharedStrings, budget);
    }),
    hiddenSheets,
    ...(date1904 ? { date1904 } : {}),
  };
}

/**
 * Whether the workbook uses the 1904 date system: `workbookPr date1904`, an `xsd:boolean`, true
 * for `true` or `1` after its whitespace (spaces, tabs, line breaks) is collapsed.
 */
function readDate1904(xml: string, workbook: string): true | undefined {
  let date1904: true | undefined;
  parseXml(xml, workbook, {
    open(name, attrs) {
      if (name !== "s:workbookPr") return;
      const tokens = (attrs().date1904 ?? "").split(/[ \t\r\n]+/).filter((token) => token !== "");
      if (tokens.length === 1 && (tokens[0] === "1" || tokens[0] === "true")) date1904 = true;
    },
  });
  return date1904;
}
