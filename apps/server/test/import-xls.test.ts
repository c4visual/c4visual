import { IMPORT_LIMITS } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import {
  compoundFileStream,
  DEFAULT_IMPORT_READ_LIMITS,
  importRows,
  readImportFile,
  readXls,
} from "@c4visual/import";
import { describe, expect, test } from "vitest";
import { importFixture } from "./import-fixtures.ts";
import {
  bof,
  chars,
  compoundFile,
  f64,
  labelSst,
  record,
  sst,
  u16,
  u32,
  workbookStream,
  XLS,
  xlString,
  xls,
} from "./import-legacy-fixtures.ts";

function rowsOf(data: Uint8Array): Array<Array<[number, readonly string[]]>> {
  return readXls(data).sheets.map((sheet) => sheet.rows.map((row) => [row.number, row.cells]));
}

const refusal = (reason: string) =>
  expect.objectContaining({ code: "invalid_import", details: { reason } });

/** A cell record's row, column and (unused) format index. */
const at = (row: number, column: number) => [...u16(row), ...u16(column), ...u16(15)];

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** An RK value: an integer (`int`) or the high 32 bits of a double, maybe × 100. */
function rk(value: number, kind: "int" | "double", times100 = false): number {
  const bits = kind === "int" ? ((value << 2) | 0x02) >>> 0 : highBits(value);
  return (bits | (times100 ? 0x01 : 0)) >>> 0;
}

function highBits(value: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value, true);
  if (view.getUint32(0, true) !== 0) throw new Error(`${value} needs more than 30 bits`);
  return view.getUint32(4, true) & 0xfffffffc;
}

/** The array methods that call back once per element. */
const ITERATING = [
  "every",
  "filter",
  "find",
  "findIndex",
  "flatMap",
  "forEach",
  "map",
  "reduce",
  "some",
];

/** `run`'s result and how many callbacks of `ITERATING` array methods it ran. */
function countingCallbacks<T>(run: () => T): { readonly result: T; readonly calls: number } {
  const methods = Array.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const originals = new Map(ITERATING.map((name) => [name, methods[name]]));
  let calls = 0;
  for (const [name, original] of originals) {
    methods[name] = function (this: unknown, callback: unknown, ...rest: unknown[]) {
      const counted = function (this: unknown, ...args: unknown[]) {
        calls++;
        return (callback as (...args: unknown[]) => unknown).apply(this, args);
      };
      return original?.call(this, counted, ...rest);
    };
  }
  try {
    const result = run();
    return { result, calls };
  } finally {
    for (const [name, original] of originals) {
      if (original !== undefined) methods[name] = original;
    }
  }
}

describe("readXls", () => {
  test("reads every cell record kind into the texts an .xlsx gives", () => {
    const records = [
      labelSst(0, 0, 0),
      record(XLS.label, [...at(0, 1), ...xlString("Größe €")]),
      record(XLS.number, [...at(0, 2), ...f64(0.0015)]),
      record(XLS.rk, [...at(1, 0), ...u32(rk(-7, "int"))]),
      record(XLS.rk, [...at(1, 1), ...u32(rk(1250, "int", true))]),
      record(XLS.rk, [...at(1, 2), ...u32(rk(0.5, "double"))]),
      // MulRk: row 3, columns B–D.
      record(XLS.mulRk, [
        ...u16(2),
        ...u16(1),
        ...[1, 2, 3].flatMap((n) => [...u16(15), ...u32(rk(n, "int"))]),
        ...u16(3),
      ]),
      record(XLS.boolErr, [...at(3, 0), 1, 0]),
      record(XLS.boolErr, [...at(3, 1), 0, 0]),
      record(XLS.boolErr, [...at(3, 2), 0x2a, 1]),
      // Formulas: a number, a string (in the String record after it), a boolean, an error and
      // an empty string; the expression is not read.
      record(XLS.formula, [...at(4, 0), ...f64(3000), ...u16(0), ...u32(0), ...u16(0)]),
      record(XLS.formula, [...at(4, 1), 0, 0, 0, 0, 0, 0, 0xff, 0xff, ...u16(0), ...u32(0)]),
      record(XLS.string, xlString("crm-CRM")),
      record(XLS.formula, [...at(4, 2), 1, 0, 1, 0, 0, 0, 0xff, 0xff, ...u16(0), ...u32(0)]),
      record(XLS.formula, [...at(4, 3), 2, 0, 0x07, 0, 0, 0, 0xff, 0xff, ...u16(0), ...u32(0)]),
      record(XLS.formula, [...at(4, 4), 3, 0, 0, 0, 0, 0, 0xff, 0xff, ...u16(0), ...u32(0)]),
      // Row 7 before row 6 (records are not in row order in every file); row 6 is blank.
      labelSst(6, 5, 1),
      // An embedded chart's substream: its records are not cells of the sheet.
      bof("chart"),
      labelSst(9, 0, 0),
      record(XLS.eof),
    ];
    const data = xls([{ name: "Systeme", records }], { sst: [sst(["ID", "Zeile 1\r\nZeile 2"])] });
    expect(rowsOf(data)).toEqual([
      [
        [1, ["ID", "Größe €", "0.0015"]],
        [2, ["-7", "12.5", "0.5"]],
        [3, ["", "1", "2", "3"]],
        [4, ["TRUE", "FALSE", "#N/A"]],
        [5, ["3000", "crm-CRM", "TRUE", "#DIV/0!"]],
        [7, ["", "", "", "", "", "Zeile 1\nZeile 2"]],
      ],
    ]);
    // NUMBER, RK, MULRK and a formula's number are number cells, strings and booleans not.
    expect(readXls(data).sheets[0]?.rows.map((row) => row.numeric)).toEqual([
      [2],
      [0, 1, 2],
      [1, 2, 3],
      undefined,
      [0],
      undefined,
    ]);
  });

  test("imports the same contract date from either Excel date system", async () => {
    const { model } = await compile(
      new Map([
        ["c4visual.json", '{ "dslVersion": "0" }\n'],
        ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
        ["catalog/systems.c4v", 'system erp "ERP" {\n}\n'],
      ]),
    );
    for (const [mode, serial] of [
      [undefined, 47118],
      [0, 47118],
      [1, 45656],
    ] as const) {
      const data = xls(
        [
          {
            name: "Systeme",
            records: [
              labelSst(0, 0, 0),
              labelSst(0, 1, 1),
              labelSst(0, 2, 2),
              labelSst(1, 0, 3),
              labelSst(1, 1, 4),
              record(XLS.number, [...at(1, 2), ...f64(serial)]),
            ],
          },
        ],
        {
          before: mode === undefined ? [] : [record(XLS.date1904, u16(mode))],
          sst: [sst(["ID", "Name", "contract_end", "erp", "ERP"])],
        },
      );
      const workbook = readImportFile({ name: "inventory.xls", data }, DEFAULT_IMPORT_READ_LIMITS);
      expect(
        importRows({ model, workbook, excluded: new Set(), failed: new Map() }).operations,
      ).toEqual([
        { op: "setProperty", element: "element:erp", key: "contract_end", value: "2028-12-31" },
      ]);
    }
  });

  test("refuses a malformed date system record", () => {
    const sheets = [{ name: "Systeme", records: [] }];
    for (const bytes of [[1], [2, 0]]) {
      const data = xls(sheets, { before: [record(XLS.date1904, bytes)] });
      expect(() => readXls(data)).toThrow(refusal("unsupported_format"));
    }
  });

  test("reads the mini stream of a small workbook and the regular sectors of a large one", () => {
    const sheet = { name: "Klein", records: [labelSst(0, 0, 0)] };
    const stream = workbookStream([sheet], { sst: [sst(["klein"])] });
    for (const mini of [true, false]) {
      const data = compoundFile("Workbook", stream, { mini });
      expect(compoundFileStream(data, "workbook")?.subarray(0, stream.length)).toEqual(stream);
      expect(rowsOf(data)).toEqual([[[1, ["klein"]]]]);
    }
  });

  test("a string table split by Continue records, rich runs and phonetic data skipped", () => {
    // "Größe" starts 1 byte per character and runs on into a Continue record that switches to
    // UTF-16 for "€uro"; a rich string (2 runs) and a string with 6 bytes of phonetic data
    // follow, the phonetic data split again.
    const first = [...u32(3), ...u32(3), ...u16(9), 0, ...chars("Größe", false)];
    const second = [
      1,
      ...chars("€uro", true),
      ...u16(4),
      0x08,
      ...u16(2),
      ...chars("Fett", false),
      ...u32(0),
      ...u32(0),
      ...u16(3),
      0x04,
      ...u32(6),
      ...chars("abc", false),
      1,
      2,
    ];
    const third = [3, 4, 5, 6];
    const data = xls(
      [{ name: "S", records: [labelSst(0, 0, 0), labelSst(0, 1, 1), labelSst(0, 2, 2)] }],
      {
        sst: [record(XLS.sst, first), record(XLS.continue, second), record(XLS.continue, third)],
      },
    );
    expect(rowsOf(data)).toEqual([[[1, ["Größe€uro", "Fett", "abc"]]]]);
  });

  test("hidden sheets are listed, chart sheets left out, the rest in tab order", () => {
    const one = [labelSst(0, 0, 0)];
    const workbook = readXls(
      xls(
        [
          { name: "Erstes", records: one },
          { name: "Versteckt", state: 1, records: one },
          { name: "Diagramm", kind: 2, records: [] },
          { name: "Ganz versteckt", state: 2, records: one },
          { name: "Letztes", records: one },
        ],
        { sst: [sst(["x"])] },
      ),
    );
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Erstes", "Letztes"]);
    expect(workbook.hiddenSheets).toEqual(["Versteckt", "Ganz versteckt"]);
  });

  test("a sheet over the row limit is marked, not refused", () => {
    const records = Array.from({ length: IMPORT_LIMITS.maxRows + 2 }, (_, row) =>
      record(XLS.number, [...at(row, 0), ...f64(row)]),
    );
    const [sheet] = readXls(xls([{ name: "Viele", records }])).sheets;
    expect(sheet?.overLimit).toBe(true);
    expect(sheet?.rows).toHaveLength(IMPORT_LIMITS.maxRows + 1);
  });

  test("a cell over Excel's characters per cell is refused, as in an .ods: shared and inline", () => {
    const max = IMPORT_LIMITS.cellCharacters;
    const shared = (length: number) =>
      xls([{ name: "Lang", records: [labelSst(0, 0, 0)] }], { sst: [sst(["x".repeat(length)])] });
    const inline = (length: number) =>
      xls([
        {
          name: "Lang",
          records: [record(XLS.label, [...at(0, 0), ...xlString("x".repeat(length))])],
        },
      ]);
    for (const file of [shared, inline]) {
      expect(readXls(file(max)).sheets[0]?.rows[0]?.cells[0]).toHaveLength(max);
      expect(() => readXls(file(max + 1))).toThrow(refusal("unsupported_format"));
    }
    // A long string that no cell names refuses nothing.
    const unused = xls([{ name: "Kurz", records: [labelSst(0, 0, 1)] }], {
      sst: [sst(["x".repeat(max + 1), "ok"])],
    });
    expect(readXls(unused).sheets[0]?.rows[0]?.cells).toEqual(["ok"]);
  });

  test("cells that share one long string count its characters each: the file is refused", () => {
    // 2,000 cells × 30,000 characters: 60 million from one string of the table.
    const records = Array.from({ length: 2000 }, (_, index) =>
      labelSst(Math.floor(index / 4), index % 4, 0),
    );
    const data = xls([{ name: "Geteilt", records }], { sst: [sst(["x".repeat(30_000)])] });
    expect(() => readImportFile({ name: "geteilt.xls", data }, DEFAULT_IMPORT_READ_LIMITS)).toThrow(
      refusal("unsupported_format"),
    );
    const fewer = xls([{ name: "Geteilt", records: records.slice(0, 1600) }], {
      sst: [sst(["x".repeat(30_000)])],
    });
    expect(
      readImportFile({ name: "geteilt.xls", data: fewer }, DEFAULT_IMPORT_READ_LIMITS).sheets[0]
        ?.rows,
    ).toHaveLength(400);
  });

  test("sheets that share or overlap a substream are refused, not read again for each sheet", () => {
    /** A Workbook stream: globals with these sheets (name, offset, hidden), then `substreams`. */
    const stream = (
      sheets: ReadonlyArray<readonly [string, number, boolean?]>,
      substreams: readonly Uint8Array[],
    ) =>
      concatBytes([
        bof("globals"),
        ...sheets.map(([name, offset, hidden]) =>
          record(XLS.boundSheet, [
            ...u32(offset),
            hidden === true ? 1 : 0,
            0,
            name.length,
            0,
            ...chars(name, false),
          ]),
        ),
        record(XLS.eof),
        ...substreams,
      ]);
    const cells = (count: number) =>
      Array.from({ length: count }, (_, row) => record(XLS.number, [...at(row, 0), ...f64(row)]));
    const length = (parts: readonly Uint8Array[]) =>
      parts.reduce((sum, part) => sum + part.length, 0);
    const worksheetBof = bof("worksheet");
    const sheet = (count: number) => [worksheetBof, ...cells(count), record(XLS.eof)];
    // B's BOF is nested in A's substream: A's records would be read again for B.
    const nested = (count: number) => [
      worksheetBof,
      worksheetBof,
      ...cells(count),
      record(XLS.eof),
      record(XLS.eof),
    ];
    const read = (data: Uint8Array) => () => readXls(compoundFile("Workbook", data));

    const two = stream(
      [
        ["A", 0],
        ["B", 0],
      ],
      [],
    ).length;
    // One substream listed twice.
    expect(
      read(
        stream(
          [
            ["A", two],
            ["B", two],
          ],
          sheet(300),
        ),
      ),
    ).toThrow(refusal("unsupported_format"));
    // Nested, in a stream of more than 4096 bytes and in a small one the compound file pads.
    for (const count of [300, 20]) {
      const inside = stream(
        [
          ["A", two],
          ["B", two + worksheetBof.length],
        ],
        nested(count),
      );
      expect(read(inside)).toThrow(refusal("unsupported_format"));
    }
    // Nested, with a hidden sheet whose large substream follows and is never read.
    const three = stream(
      [
        ["A", 0],
        ["B", 0],
        ["H", 0, true],
      ],
      [],
    ).length;
    const overlapping = nested(20);
    const withHidden = stream(
      [
        ["A", three],
        ["B", three + worksheetBof.length],
        ["H", three + length(overlapping), true],
      ],
      [...overlapping, ...sheet(600)],
    );
    expect(read(withHidden)).toThrow(refusal("unsupported_format"));
    // Two substreams one after the other, and a hidden one after them, read as before.
    const first = sheet(300);
    const apart = stream(
      [
        ["A", three],
        ["B", three + length(first)],
        ["H", three + 2 * length(first), true],
      ],
      [...first, ...first, ...sheet(5)],
    );
    const workbook = readXls(compoundFile("Workbook", apart));
    expect(workbook.sheets.map((entry) => entry.rows.length)).toEqual([300, 300]);
    expect(workbook.hiddenSheets).toEqual(["H"]);
  });

  test("the substream bounds of many sheets cost work in proportion to the sheets", () => {
    // 1000 empty worksheets: looking up each one's next start in the whole list was 500 000
    // comparisons; once sorted, it is one map lookup per sheet.
    const sheets = Array.from({ length: 1000 }, (_, index) => ({ name: `S${index}`, records: [] }));
    const data = xls(sheets);
    const { result, calls } = countingCallbacks(() => readXls(data));
    expect(result.sheets).toHaveLength(1000);
    expect(calls).toBeLessThan(20 * 1000);
  });

  test("a damaged sector chain or a cut file is refused or read whole, never as fewer rows", () => {
    const rows = 900;
    const records = Array.from({ length: rows }, (_, row) =>
      record(XLS.number, [...at(row, 0), ...f64(row)]),
    );
    const data = xls([{ name: "Viele", records }]);
    expect(readXls(data).sheets[0]?.rows).toHaveLength(rows);
    let refused = 0;
    const refusedOrWhole = (damaged: Uint8Array) => {
      try {
        expect(readXls(damaged).sheets[0]?.rows).toHaveLength(rows);
      } catch (error) {
        expect(error).toEqual(refusal("unsupported_format"));
        refused++;
      }
    };
    const sectors = data.length / 512 - 1;
    // The FAT is sector 0: each sector's entry marked as free, or as the chain's end.
    for (const mark of [0xffffffff, 0xfffffffe]) {
      for (let id = 1; id < sectors; id++) {
        const damaged = data.slice();
        new DataView(damaged.buffer).setUint32(512 + 4 * id, mark, true);
        refusedOrWhole(damaged);
      }
    }
    // The file cut after each sector.
    for (let kept = 1; kept <= sectors; kept++) refusedOrWhole(data.subarray(0, 512 * kept));
    expect(refused).toBeGreaterThan(2 * sectors);
  });

  test("a file whose last sector is not padded is read whole", () => {
    const records = (rows: number) =>
      Array.from({ length: rows }, (_, row) => record(XLS.number, [...at(row, 0), ...f64(row)]));
    // 465 rows fill regular sectors, 20 the mini stream. The sector after the header is the FAT.
    for (const [rows, mini] of [
      [465, false],
      [20, true],
    ] as const) {
      const stream = workbookStream([{ name: "S", records: records(rows) }]);
      const padded = compoundFile("Workbook", stream, { mini });
      const end = 512 * (mini ? 4 : 3) + stream.length;
      expect(padded.length).toBeGreaterThan(end);
      expect(readXls(padded.subarray(0, end)).sheets[0]?.rows).toHaveLength(rows);
      expect(() => readXls(padded.subarray(0, end - 1))).toThrow(refusal("unsupported_format"));
    }
  });

  test("a sector cut short inside a chain, or in the FAT or the directory, is missing", () => {
    // Ten data sectors (ids 2 to 11), the last one filled with 92 bytes. The chain's last two
    // change places, so the file ends with a sector that has a successor.
    const content = Uint8Array.from({ length: 4700 }, (_, index) => index % 251);
    const data = compoundFile("Workbook", content);
    const swapped = data.slice();
    swapped.set(data.subarray(512 * 12, 512 * 13), 512 * 11);
    swapped.set(data.subarray(512 * 11, 512 * 12), 512 * 12);
    const fat = new DataView(swapped.buffer);
    fat.setUint32(512 + 4 * 9, 11, true);
    fat.setUint32(512 + 4 * 11, 10, true);
    fat.setUint32(512 + 4 * 10, 0xfffffffe, true);
    expect(compoundFileStream(swapped, "Workbook")).toEqual(content);
    expect(() => compoundFileStream(swapped.subarray(0, 512 * 12 + 300), "Workbook")).toThrow(
      refusal("unsupported_format"),
    );
    // Cut within the FAT (sector 0) and within the directory (sector 1).
    for (const length of [700, 1200]) {
      expect(compoundFileStream(data.subarray(0, length), "Workbook")).toBeUndefined();
    }
  });

  test("globals or a worksheet without their EOF record are refused", () => {
    const sheet = { name: "S", records: [labelSst(0, 0, 0)] };
    const whole = workbookStream([sheet], { sst: [sst(["x"])] });
    // In the mini stream, whose size is the stream's: nothing is padded after the last record.
    const read = (stream: Uint8Array) => readXls(compoundFile("Workbook", stream, { mini: true }));
    expect(read(whole).sheets[0]?.rows).toHaveLength(1);
    expect(() => read(whole.subarray(0, whole.length - 4))).toThrow(refusal("unsupported_format"));
    expect(() => read(concatBytes([bof("globals"), sst(["x"])]))).toThrow(
      refusal("unsupported_format"),
    );
  });

  test("only the kept rows are padded to their last cell", () => {
    // 3,000 rows whose one cell stands in column IV: 1,001 of them are kept.
    const count = 3000;
    const records = Array.from({ length: count }, (_, index) =>
      // From the last row to the first, one row a record.
      record(XLS.number, [...at(count - 1 - index, 255), ...f64(count - 1 - index)]),
    );
    // A later record of the same cell replaces the first, its kind too.
    records.push(labelSst(0, 255, 0));
    const data = xls([{ name: "Breit", records }], { sst: [sst(["x"])] });
    const originals = { push: Array.prototype.push, fill: Array.prototype.fill };
    let padding = 0;
    Array.prototype.push = function (this: unknown[], ...items: unknown[]) {
      if (items.length === 1 && items[0] === "") padding++;
      return originals.push.apply(this, items);
    };
    Array.prototype.fill = function (this: unknown[], ...args: [unknown, number?, number?]) {
      if (args[0] === "") padding += this.length;
      return originals.fill.apply(this, args);
    } as typeof originals.fill;
    let sheet: ReturnType<typeof readXls>["sheets"][number] | undefined;
    try {
      [sheet] = readXls(data).sheets;
    } finally {
      Object.assign(Array.prototype, originals);
    }
    expect(sheet?.overLimit).toBe(true);
    expect(sheet?.rows).toHaveLength(IMPORT_LIMITS.maxRows + 1);
    expect(sheet?.rows[0]).toEqual({ number: 1, cells: [...Array(255).fill(""), "x"] });
    expect(sheet?.rows[1]).toEqual({
      number: 2,
      cells: [...Array(255).fill(""), "1"],
      numeric: [255],
    });
    expect(padding).toBeLessThanOrEqual((IMPORT_LIMITS.maxRows + 3) * 256);
  });

  test("a password, Excel 5.0/95, a foreign compound file and damage are refused", () => {
    const sheet = { name: "S", records: [labelSst(0, 0, 0)] };
    expect(() => readXls(xls([sheet], { before: [record(XLS.filePass, [0, 0])] }))).toThrow(
      refusal("encrypted"),
    );
    const biff5 = compoundFile("Workbook", record(XLS.bof, [...u16(0x0500), ...u16(5)]));
    expect(() => readXls(biff5)).toThrow(refusal("unsupported_format"));
    const book = compoundFile("Book", workbookStream([sheet], { sst: [sst(["x"])] }));
    expect(() => readXls(book)).toThrow(refusal("unsupported_format"));
    // A cell beyond column IV, alone or at the end of a MulRk run, is damage.
    const beyond = [
      record(XLS.number, [...at(0, 256), ...f64(1)]),
      record(XLS.mulRk, [
        ...u16(0),
        ...u16(254),
        ...[1, 2, 3].flatMap((n) => [...u16(15), ...u32(rk(n, "int"))]),
        ...u16(256),
      ]),
    ];
    for (const cell of beyond) {
      expect(() => readXls(xls([{ name: "S", records: [cell] }]))).toThrow(
        refusal("unsupported_format"),
      );
    }
    // A shared string that is not in the table, and a record cut off by the stream's end.
    expect(() => readXls(xls([sheet], { sst: [sst([])] }))).toThrow(refusal("unsupported_format"));
    const cut = workbookStream([sheet], { sst: [sst(["x"])] });
    expect(() =>
      readXls(compoundFile("Workbook", cut.subarray(0, cut.length - 6), { mini: true })),
    ).toThrow(refusal("unsupported_format"));
    // A real .xls cut short, and one with garbage in its sectors, never run away.
    const real = importFixture("excel.xls");
    for (const damaged of [real.subarray(0, 4096), real.slice().fill(0xab, 0x200, 0x2000)]) {
      try {
        readXls(damaged);
      } catch (error) {
        expect(error).toEqual(expect.objectContaining({ code: "invalid_import", statusCode: 422 }));
      }
    }
  });
});
