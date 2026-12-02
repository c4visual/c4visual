import { zip } from "./import-fixtures.ts";

// Builders for constructed `.ods` and `.xls` workbooks: what the real files of
// fixtures/import/ do not show (hidden sheets, repeats, Continue records, limits, damage).

export const ODS_MIMETYPE = "application/vnd.oasis.opendocument.spreadsheet";

const ODS_NS = [
  'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"',
  'xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"',
  'xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"',
  'xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"',
  'xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0"',
  'xmlns:calcext="urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0"',
].join(" ");

/** A `content.xml` with these automatic styles and the `table:table` elements of `tables`. */
export function odsContent(tables: string, styles = ""): string {
  return `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${ODS_NS}><office:automatic-styles>${styles}</office:automatic-styles><office:body><office:spreadsheet>${tables}</office:spreadsheet></office:body></office:document-content>`;
}

/** An `.ods` zip: `mimetype`, `content.xml` and, when given, the manifest. */
export function ods(
  content: string,
  options: { readonly mimetype?: string; readonly manifest?: string } = {},
): Uint8Array {
  return zip({
    mimetype: options.mimetype ?? ODS_MIMETYPE,
    "content.xml": content,
    ...(options.manifest === undefined ? {} : { "META-INF/manifest.xml": options.manifest }),
  });
}

/** One string cell of an `.ods` table. */
export function odsCell(text: string, attrs = ""): string {
  return `<table:table-cell office:value-type="string"${attrs}><text:p>${text}</text:p></table:table-cell>`;
}

// --- .xls -----------------------------------------------------------------------------------

/** One BIFF record: type, length, data. */
export function record(type: number, data: readonly number[] | Uint8Array = []): Uint8Array {
  const bytes = new Uint8Array(4 + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, type, true);
  view.setUint16(2, data.length, true);
  bytes.set(data, 4);
  return bytes;
}

export function u16(value: number): number[] {
  return [value & 0xff, (value >> 8) & 0xff];
}

export function u32(value: number): number[] {
  return [value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff];
}

export function f64(value: number): number[] {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value, true);
  return [...new Uint8Array(view.buffer)];
}

/** Characters as BIFF8 stores them: 1 byte each (`wide` false) or UTF-16LE. */
export function chars(text: string, wide: boolean): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    bytes.push(code & 0xff);
    if (wide) bytes.push(code >> 8);
  }
  return bytes;
}

/** An XLUnicodeString (2-byte length, flags, characters), wide when any character is > U+00FF. */
export function xlString(text: string): number[] {
  const wide = [...text].some((char) => (char.codePointAt(0) ?? 0) > 0xff);
  return [...u16(text.length), wide ? 1 : 0, ...chars(text, wide)];
}

export const XLS = {
  bof: 0x0809,
  eof: 0x000a,
  date1904: 0x0022,
  boundSheet: 0x0085,
  sst: 0x00fc,
  continue: 0x003c,
  filePass: 0x002f,
  labelSst: 0x00fd,
  label: 0x0204,
  number: 0x0203,
  rk: 0x027e,
  mulRk: 0x00bd,
  boolErr: 0x0205,
  formula: 0x0006,
  string: 0x0207,
} as const;

export function bof(kind: "globals" | "worksheet" | "chart", version = 0x0600): Uint8Array {
  const dt = { globals: 0x0005, worksheet: 0x0010, chart: 0x0020 }[kind];
  return record(XLS.bof, [...u16(version), ...u16(dt), ...new Array(12).fill(0)]);
}

export interface XlsSheet {
  readonly name: string;
  /** hsState: 0 visible, 1 hidden, 2 very hidden. */
  readonly state?: 0 | 1 | 2;
  /** dt: 0 worksheet, 2 chart. */
  readonly kind?: 0 | 2;
  /** The cell records between the worksheet's BOF and EOF. */
  readonly records: readonly Uint8Array[];
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/**
 * A BIFF8 `Workbook` stream: the globals (BOF, `before` such as FilePass, one BoundSheet8 per
 * sheet, `sst` such as an SST with its Continue records, EOF), then each sheet's substream.
 */
export function workbookStream(
  sheets: readonly XlsSheet[],
  options: { readonly sst?: readonly Uint8Array[]; readonly before?: readonly Uint8Array[] } = {},
): Uint8Array {
  const boundSheet = (sheet: XlsSheet, offset: number) =>
    record(XLS.boundSheet, [
      ...u32(offset),
      sheet.state ?? 0,
      sheet.kind ?? 0,
      sheet.name.length,
      0,
      ...chars(sheet.name, false),
    ]);
  const globals = (offsets: readonly number[]) =>
    concat([
      bof("globals"),
      ...(options.before ?? []),
      ...sheets.map((sheet, i) => boundSheet(sheet, offsets[i] ?? 0)),
      ...(options.sst ?? []),
      record(XLS.eof),
    ]);
  const substreams = sheets.map((sheet) =>
    concat([bof(sheet.kind === 2 ? "chart" : "worksheet"), ...sheet.records, record(XLS.eof)]),
  );
  const offsets: number[] = [];
  let at = globals(sheets.map(() => 0)).length;
  for (const substream of substreams) {
    offsets.push(at);
    at += substream.length;
  }
  return concat([globals(offsets), ...substreams]);
}

const END_OF_CHAIN = 0xfffffffe;
const FREE = 0xffffffff;
const FAT_SECTOR = 0xfffffffd;

/**
 * A version 3 compound file (512-byte sectors) with one stream: in the mini stream when `mini`
 * (a stream under 4096 bytes, as Excel writes small workbooks), else in regular sectors (padded to
 * 4096 bytes, so it is not read from the mini stream). Sector order: FAT, directory, [mini FAT],
 * stream or mini stream.
 */
export function compoundFile(
  name: string,
  stream: Uint8Array,
  options: { readonly mini?: boolean } = {},
): Uint8Array {
  const mini = options.mini === true;
  if (mini && stream.length >= 4096) throw new Error("A mini stream holds less than 4096 bytes");
  const content =
    mini || stream.length >= 4096 ? stream : concat([stream, new Uint8Array(4096 - stream.length)]);
  const sectorsOf = (bytes: number, unit: number) => Math.max(1, Math.ceil(bytes / unit));
  const miniSectors = mini ? sectorsOf(content.length, 64) : 0;
  const dataBytes = mini ? miniSectors * 64 : content.length;
  const dataSectors = sectorsOf(dataBytes, 512);
  const fat = 0;
  const directory = 1;
  const miniFat = mini ? 2 : END_OF_CHAIN;
  const firstData = mini ? 3 : 2;
  const total = firstData + dataSectors;
  if (total > 128) throw new Error("One FAT sector holds 128 sectors");

  const file = new Uint8Array(512 * (total + 1));
  const view = new DataView(file.buffer);
  file.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(0x18, 0x003e, true);
  view.setUint16(0x1a, 3, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, 9, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x2c, 1, true);
  view.setUint32(0x30, directory, true);
  view.setUint32(0x38, 4096, true);
  view.setUint32(0x3c, miniFat, true);
  view.setUint32(0x40, mini ? 1 : 0, true);
  view.setUint32(0x44, END_OF_CHAIN, true);
  for (let i = 0; i < 109; i++) view.setUint32(0x4c + 4 * i, i === 0 ? fat : FREE, true);

  const sector = (id: number) => 512 * (id + 1);
  // FAT: each sector's next one.
  const next = new Array<number>(128).fill(FREE);
  next[fat] = FAT_SECTOR;
  next[directory] = END_OF_CHAIN;
  if (mini) next[miniFat] = END_OF_CHAIN;
  for (let i = 0; i < dataSectors; i++) {
    next[firstData + i] = i === dataSectors - 1 ? END_OF_CHAIN : firstData + i + 1;
  }
  next.forEach((id, i) => {
    view.setUint32(sector(fat) + 4 * i, id, true);
  });
  // Mini FAT: the stream's mini sectors in a row.
  if (mini) {
    for (let i = 0; i < 128; i++) {
      const id = i < miniSectors ? (i === miniSectors - 1 ? END_OF_CHAIN : i + 1) : FREE;
      view.setUint32(sector(miniFat) + 4 * i, id, true);
    }
  }
  // Directory: the root entry (holding the mini stream) and the stream.
  const entry = (index: number, entryName: string, type: number, start: number, size: number) => {
    const at = sector(directory) + 128 * index;
    for (let i = 0; i < entryName.length; i++) {
      view.setUint16(at + 2 * i, entryName.charCodeAt(i), true);
    }
    view.setUint16(at + 0x40, 2 * (entryName.length + 1), true);
    view.setUint8(at + 0x42, type);
    view.setUint32(at + 0x44, FREE, true);
    view.setUint32(at + 0x48, FREE, true);
    view.setUint32(at + 0x4c, type === 5 ? 1 : FREE, true);
    view.setUint32(at + 0x74, start, true);
    view.setUint32(at + 0x78, size, true);
  };
  entry(0, "Root Entry", 5, mini ? firstData : END_OF_CHAIN, mini ? dataBytes : 0);
  entry(1, name, 2, mini ? 0 : firstData, content.length);
  file.set(content, sector(firstData));
  return file;
}

/** An `.xls` file of these sheets (`workbookStream` in a compound file). */
export function xls(
  sheets: readonly XlsSheet[],
  options: Parameters<typeof workbookStream>[1] & { readonly mini?: boolean } = {},
): Uint8Array {
  return compoundFile("Workbook", workbookStream(sheets, options), options);
}

/** A LabelSst cell. */
export function labelSst(row: number, column: number, index: number): Uint8Array {
  return record(XLS.labelSst, [...u16(row), ...u16(column), ...u16(15), ...u32(index)]);
}

/** An SST record of these strings, unsplit. */
export function sst(strings: readonly string[]): Uint8Array {
  return record(XLS.sst, [
    ...u32(strings.length),
    ...u32(strings.length),
    ...strings.flatMap((text) => xlString(text)),
  ]);
}
