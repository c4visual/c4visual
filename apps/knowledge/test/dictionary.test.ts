// The list of tables and columns of a system, as the reader takes it out of a file (#664). Every name is invented.
import { DICTIONARY_LIMITS, DictionaryBatch, KNOWLEDGE_BATCH_BYTES } from "@c4visual/api-contract";
import { writeXlsx } from "@c4visual/import";
import { expect, test } from "vitest";
import { readDictionary } from "../src/reading/dictionary";

/** Reads a file and checks every part as the program and the server do. */
async function read(file: string | Uint8Array): Promise<DictionaryBatch[]> {
  const parts: DictionaryBatch[] = [];
  await readDictionary(Buffer.from(file as Uint8Array), (part) => {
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
