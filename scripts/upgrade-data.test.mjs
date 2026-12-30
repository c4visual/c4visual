// What the upgrade test compares and which tables it may leave empty (scripts/upgrade-data.mjs). The
// upgrade itself needs Docker: CI job `docker` runs it.

import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  CACHES,
  differingTables,
  errorLines,
  FILLED_AT_START,
  lostRows,
  readTables,
  UNSEEDED_TABLES,
  unseededTables,
} from "./upgrade-data.mjs";

const schema = readFileSync(new URL("../apps/server/src/db/schema.ts", import.meta.url), "utf8");
const tables = [...schema.matchAll(/pgTable\(\s*"([a-z_]+)"/g)].map(([, name]) => name);

test("the exceptions are tables of the schema, each with its reason", () => {
  expect(tables.length).toBeGreaterThan(50);
  for (const name of [...Object.keys(UNSEEDED_TABLES), ...CACHES, ...FILLED_AT_START]) {
    expect(tables, name).toContain(name);
  }
  expect(Object.values(UNSEEDED_TABLES).every((reason) => reason.length > 10)).toBe(true);
});

test("a table that is empty and no exception is named, a new one too", () => {
  const all = Object.fromEntries(tables.map((name) => [name, [{}]]));
  expect(unseededTables(all)).toEqual([]);
  expect(unseededTables({ ...all, brand_new: [], pictures: [] }).sort()).toEqual([
    "brand_new",
    "pictures",
  ]);
  expect(unseededTables({ ...all, direct_commit_intents: [] })).toEqual([]);
});

test("a stored row may gain columns, never lose, change or merge with another", () => {
  const before = {
    pictures: [
      { id: 1, name: "a" },
      { id: 2, name: null },
    ],
  };
  const lost = (after, mayGo) => lostRows(before, after, mayGo).map(({ row }) => row.id);
  expect(
    lost({
      pictures: [
        { id: 2, name: null },
        { id: 1, name: "a", added: 1 },
      ],
    }),
  ).toEqual([]);
  expect(lost({ pictures: [{ id: 1, name: "a" }] })).toEqual([2]);
  expect(
    lost({
      pictures: [
        { id: 1, name: "b" },
        { id: 2, name: null },
      ],
    }),
  ).toEqual([1]);
  expect(lost({ pictures: [{ id: 1, name: "a" }, { id: 2 }] })).toEqual([2]);
  expect(lost({})).toEqual([1, 2]);
  // Two equal rows are two rows.
  expect(lostRows({ pictures: [{ a: 1 }, { a: 1 }] }, { pictures: [{ a: 1 }] })).toHaveLength(1);
  expect(lost({}, (_, row) => row.id === 1)).toEqual([2]);
});

test("a cache may go, and when something was used last may move", () => {
  expect(lostRows({ compiled_models: [{ commit: "a" }] }, { compiled_models: [] })).toEqual([]);
  const session = (at, user = 1) => ({ sessions: [{ user_id: user, last_seen_at: at }] });
  expect(lostRows(session("a"), session("b"))).toEqual([]);
  expect(lostRows(session("a"), session("b", 2))).toHaveLength(1);
});

test("a restored table is the same only with every value of every row, in any order", () => {
  const rows = {
    a: [
      { id: 1, text: "x" },
      { id: 2, text: null },
    ],
    b: [],
    c: [{ content: "\\x00ff" }],
  };
  expect(differingTables(rows, { ...rows, a: [...rows.a].reverse() })).toEqual([]);
  // A changed value, a row too few, a row too many, a table too few, a table too many.
  expect(
    differingTables(
      { ...rows, d: [], e: [{ id: 1 }] },
      {
        a: [
          { id: 1, text: "x" },
          { id: 2, text: "" },
        ],
        b: [{ id: 1 }],
        c: [],
        e: [{ id: 1 }],
        f: [],
      },
    ),
  ).toEqual(["a", "b", "c", "d", "f"]);
});

test("the tables are read with two queries, whatever their names", async () => {
  const asked = [];
  const sql = async (query) => {
    asked.push(query);
    return asked.length === 1
      ? "a\nb"
      : '{"table": "a", "rows": [{"id": 1}]}\n{"table": "b", "rows": []}';
  };
  expect(await readTables(sql)).toEqual({ a: [{ id: 1 }], b: [] });
  expect(asked).toHaveLength(2);
  expect(asked[1]).toContain('FROM "a" t');
});

test("only the server's error and fatal lines count", () => {
  const line = (level, msg) => `c4visual-1  | {"level":${level},"time":1,"msg":"${msg}"}`;
  const log = [line(30, "server ready"), line(40, "retry"), line(50, "a"), line(60, "b")];
  expect(errorLines(log.join("\r\n"))).toEqual([line(50, "a"), line(60, "b")]);
  // The one the issue names (documents/approvals.ts).
  expect(errorLines(line(50, "document approvals not recorded"))).toHaveLength(1);
});
