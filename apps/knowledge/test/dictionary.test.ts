// The list of tables and columns of a system, as the reader takes it out of a file (#664). Every name is invented.
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { DICTIONARY_LIMITS, DictionaryBatch, KNOWLEDGE_BATCH_BYTES } from "@c4visual/api-contract";
import { writeXlsx } from "@c4visual/import";
import { describe, expect, test } from "vitest";
import { readDictionary } from "../src/reading/dictionary";
import { PackedText } from "../src/reading/packed-text";

/** Reads a file that arrives in chunks of `size` bytes, and checks every part as the program and the server do. */
async function read(file: string | Uint8Array, size = 64 * 1024): Promise<DictionaryBatch[]> {
  const data = Buffer.from(file as Uint8Array);
  async function* chunks() {
    for (let at = 0; at < data.length; at += size) yield data.subarray(at, at + size);
  }
  const parts: DictionaryBatch[] = [];
  await readDictionary({ bytes: data.length, chunks: chunks() }, async (part) => {
    parts.push(DictionaryBatch.parse(JSON.parse(JSON.stringify(part))));
  });
  return parts;
}

const csv = (...rows: string[]) => rows.join("\n");
const column = (name: string, facts: object = {}) => ({
  name,
  type: null,
  key: null,
  description: null,
  ...facts,
});
const NOTHING_LEFT_OUT = {
  unread: {},
  unreadExamples: [],
  cut: 0,
  ignoredColumns: [],
  ignoredSheets: [],
};

test("a table with 20 columns, one of them a key, comes with all 20", async () => {
  const names = Array.from({ length: 20 }, (_, at) => `F${at}`);
  const rows = names.map((name, at) => `ERP,dbo,KOPF,${name},int,${at === 0 ? "YES" : "NO"}`);
  const parts = await read(
    csv("TABLE_CATALOG,TABLE_SCHEMA,TABLE_NAME,COLUMN_NAME,DATA_TYPE,IS_KEY", ...rows),
  );
  expect(parts).toEqual([
    {
      tables: [
        {
          database: "ERP",
          schema: "dbo",
          name: "KOPF",
          columns: names.map((name, at) => column(name, { type: "int", key: at === 0 })),
        },
      ],
    },
    NOTHING_LEFT_OUT,
  ]);
});

test("the headers of the import's sheet are read, the others are named and nothing of them is kept", async () => {
  const parts = await read(
    csv(
      "Tabelle;Spalte;Datentyp;Schlüssel;Bildet ab;Beschreibung;Zeilen",
      "A;X;char(4);ja;auftrag.nummer;Nummer  des\tAuftrags;481516",
    ),
  );
  expect(parts).toEqual([
    {
      tables: [
        {
          database: null,
          schema: null,
          name: "A",
          columns: [
            column("X", { type: "char(4)", key: true, description: "Nummer des Auftrags" }),
          ],
        },
      ],
    },
    { ...NOTHING_LEFT_OUT, ignoredColumns: ["Bildet ab", "Zeilen"] },
  ]);
});

test("rows of one table may stand apart, a table comes with its last one, and the same name in another schema or database is another table", async () => {
  const [part] = await read(
    csv(
      "Datenbank;Schema;Tabelle;Spalte",
      "D1;S;T;A",
      "D2;S;T;A",
      "D1;R;T;A",
      "D1;S;T;B",
      "D1;S;t;A",
    ),
  );
  const tables = part !== undefined && "tables" in part ? part.tables : [];
  expect(
    tables.map(({ database, schema, name, columns }) => [
      `${database}.${schema}.${name}`,
      columns.map(({ name }) => name).join(),
    ]),
  ).toEqual([
    ["D2.S.T", "A"],
    ["D1.R.T", "A"],
    ["D1.S.T", "A,B"],
    ["D1.S.t", "A"],
  ]);
});

test("a row that cannot be read is named with its number and why, the others stay", async () => {
  const parts = await read(
    csv(
      "Tabelle;Spalte;Beschreibung",
      ";X;",
      "T;;",
      "T;A;",
      "T;A;",
      `T;${"n".repeat(DICTIONARY_LIMITS.name + 1)};`,
      "T;hidden\u200bname;",
      ";;",
      "T;B;",
    ),
  );
  expect(parts[0]).toMatchObject({ tables: [{ columns: [column("A"), column("B")] }] });
  expect(parts[1]).toMatchObject({
    unread: { "no-table": 1, "no-column": 1, twice: 1, "too-long": 1, unseen: 1 },
    unreadExamples: [
      { sheet: null, row: 2, code: "no-table" },
      { sheet: null, row: 3, code: "no-column" },
      { sheet: null, row: 5, code: "twice" },
      { sheet: null, row: 6, code: "too-long" },
      { sheet: null, row: 7, code: "unseen" },
    ],
  });
});

test("all visible sheets of a workbook with the headers are one list; the others are named", async () => {
  const header = ["Tabelle", "Spalte"];
  const file = writeXlsx([
    { name: "Teil 1", header: true, rows: [header, ["T", "A"]] },
    {
      name: "Notizen",
      header: true,
      rows: [
        ["Wer", "Wann"],
        ["x", "y"],
      ],
    },
    { name: "Teil 2", header: true, rows: [header, ["T", "B"], ["", "C"]] },
  ]);
  expect(await read(file)).toEqual([
    {
      tables: [{ database: null, schema: null, name: "T", columns: [column("A"), column("B")] }],
    },
    {
      ...NOTHING_LEFT_OUT,
      unread: { "no-table": 1 },
      unreadExamples: [{ sheet: "Teil 2", row: 3, code: "no-table" }],
      ignoredSheets: ["Notizen"],
    },
  ]);
});

test("a long description loses its end, never the column its place", async () => {
  const long = "x".repeat(DICTIONARY_LIMITS.description + 1);
  const [part, rest] = await read(csv("Tabelle;Spalte;Beschreibung", `T;A;${long}`));
  expect(part).toMatchObject({ tables: [{ columns: [{ name: "A" }] }] });
  const [column] = part !== undefined && "tables" in part ? (part.tables[0]?.columns ?? []) : [];
  expect(column?.description).toBe(`${long.slice(0, DICTIONARY_LIMITS.description - 1)}…`);
  expect(rest).toMatchObject({ unread: {}, cut: 1 });
});

test("of two columns that mean the same the first is kept and the other is named", async () => {
  const [part, rest] = await read(csv("OWNER;TABLE_SCHEMA;Tabelle;Spalte", "eins;zwei;T;A"));
  expect(part).toMatchObject({ tables: [{ schema: "eins" }] });
  expect(rest).toMatchObject({ ignoredColumns: ["TABLE_SCHEMA"] });
});

test("a key that is neither yes nor no is not known", async () => {
  const [part] = await read(csv("Tabelle;Spalte;Schlüssel", "T;A;vielleicht", "T;B;", "T;C;nein"));
  expect(part).toMatchObject({
    tables: [{ columns: [{ key: null }, { key: null }, { key: false }] }],
  });
});

test("a table with more text than fits into a batch keeps what fits", async () => {
  const description = "ü".repeat(DICTIONARY_LIMITS.description);
  const rows = Array.from({ length: 500 }, (_, at) => `T;F${at};${description}`);
  const parts = await read(csv("Tabelle;Spalte;Beschreibung", ...rows));
  expect(Buffer.byteLength(JSON.stringify(parts[0]))).toBeLessThan(KNOWLEDGE_BATCH_BYTES);
  expect(parts[1]).toMatchObject({ unread: { "too-many": expect.any(Number) } });
});

test.each([
  ["headers", csv("Name;Wert", "a;b")],
  ["empty", csv("Tabelle;Spalte", ";")],
  ["format", new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])],
  ["format", new Uint8Array([1, 2, 0, 3])],
])("a file nothing can be taken from says why: %s", async (problem, file) => {
  expect(await read(file)).toEqual([{ problem }]);
});

test("many tables come in several parts, each table once", async () => {
  const count = DICTIONARY_LIMITS.tables + 1;
  const parts = await read(
    csv("Tabelle;Spalte", ...Array.from({ length: count }, (_, at) => `T${at};A`)),
  );
  expect(parts.map((part) => ("tables" in part ? part.tables.length : 0))).toEqual([
    DICTIONARY_LIMITS.tables,
    1,
    0,
  ]);
});

const LIST = csv("Tabelle;Spalte;Beschreibung", "Größe;ID;Straße – 5 €", "Größe;NR;");
const readOf = async (file: string | Uint8Array, size?: number) => {
  const [part] = await read(file, size);
  return part !== undefined && "tables" in part ? part.tables : part;
};

test("every way a list may be written in gives the same tables, however the bytes arrive", async () => {
  const expected = await readOf(LIST);
  expect(expected).toMatchObject([
    { name: "Größe", columns: [{ name: "ID", description: "Straße – 5 €" }, { name: "NR" }] },
  ]);
  const windows = Buffer.from(LIST.replaceAll("–", "\x96").replaceAll("€", "\x80"), "latin1");
  const files = {
    utf8: Buffer.from(LIST),
    signed: Buffer.from(`\ufeff${LIST}`),
    utf16: Buffer.from(`\ufeff${LIST}`, "utf16le"),
    windows,
    packed: gzipSync(LIST),
    packedWindows: gzipSync(windows),
  };
  for (const [name, file] of Object.entries(files))
    for (const size of [1, 7, 100_000]) expect(await readOf(file, size), name).toEqual(expected);
});

describe("a hostile file ends with a reason, and early", () => {
  test("of a packed file counts what comes out", async () => {
    const packed = [gzipSync(Buffer.alloc(1_000_000, " "))];
    expect(packed[0]?.length).toBeLessThan(2000);
    const chunks = () => Readable.from(packed);
    await expect(PackedText.take(chunks(), true, 999_999)).rejects.toMatchObject({
      reason: "too-large",
    });
    await PackedText.take(chunks(), true, 1_000_000);
  });

  test("a packed file that is cut off or damaged", async () => {
    const packed = gzipSync(LIST);
    expect(await read(packed.subarray(0, packed.length - 9))).toEqual([{ problem: "format" }]);
    const damaged = Buffer.from(packed);
    damaged.fill(0xff, 12, 30);
    expect(await read(damaged)).toEqual([{ problem: "format" }]);
  });

  test("a quote that is never closed", async () => {
    const file = `Tabelle;Spalte\n"${"x".repeat(3 * 1024 * 1024)}`;
    expect(await read(file)).toEqual([{ problem: "format" }]);
  });

  test("a first line a million columns wide", async () => {
    expect(await read(`${"a;".repeat(1_000_000)}\nT;S\n`)).toEqual([{ problem: "format" }]);
    const wide = `Tabelle;Spalte${";a".repeat(200_000)}\nT;S\n`;
    expect(await read(wide)).toMatchObject([
      { tables: [{ name: "T" }] },
      { ignoredColumns: ["a"] },
    ]);
  });

  test("a table's name in every way of writing it: each is a table of its own", async () => {
    const names = Array.from({ length: 1024 }, (_, at) =>
      [..."abcdefghij"].map((c, bit) => (at & (1 << bit) ? c.toUpperCase() : c)).join(""),
    );
    const tables = (await read(csv("Tabelle;Spalte", ...names.map((name) => `${name};X`)))).flatMap(
      (part) => ("tables" in part ? part.tables : []),
    );
    expect(new Set(tables.map(({ name }) => name)).size).toBe(1024);
  });
});
