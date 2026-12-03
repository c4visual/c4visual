import { describe, expect, test } from "vitest";
import { MAX_CYCLE_KEYS } from "../../../src/rules/cycles";
import { src006 } from "../../../src/rules/src/src-006";
import { model, range, schema, table } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

describe("C4V-SRC-006 a loadsFrom cycle of two or more tables", () => {
  test("is an error", () => {
    expect(src006.code).toBe("C4V-SRC-006");
    expect(src006.severity).toBe("error");
  });

  test("reports every table on the cycle, its cycle starting and ending with it", () => {
    const m = model(
      schema("s", { name: "s" }),
      table("s.a", { name: "A", loadsFrom: ["s.b"], line: 1 }),
      table("s.b", { name: "B", loadsFrom: ["s.c"], line: 2 }),
      table("s.c", { name: "C", loadsFrom: ["s.a"], line: 3 }),
    );
    expect(src006.check(m)).toEqual([
      {
        code: "C4V-SRC-006",
        severity: "error",
        params: { cycle: ["schema:s.a", "schema:s.b", "schema:s.c", "schema:s.a"] },
        target: "schema:s.a",
        source: { file: "catalog/schemas.c4v", range: range(1) },
      },
      {
        code: "C4V-SRC-006",
        severity: "error",
        params: { cycle: ["schema:s.b", "schema:s.c", "schema:s.a", "schema:s.b"] },
        target: "schema:s.b",
        source: { file: "catalog/schemas.c4v", range: range(2) },
      },
      {
        code: "C4V-SRC-006",
        severity: "error",
        params: { cycle: ["schema:s.c", "schema:s.a", "schema:s.b", "schema:s.c"] },
        target: "schema:s.c",
        source: { file: "catalog/schemas.c4v", range: range(3) },
      },
    ]);
  });

  test("a cycle of two tables, across schemas; the shortest cycle through each", () => {
    const m = model(
      schema("s", { name: "s" }),
      schema("t", { name: "t" }),
      table("s.a", { name: "A", loadsFrom: ["t.b", "s.c"] }),
      table("t.b", { name: "B", loadsFrom: ["s.a"] }),
      table("s.c", { name: "C", loadsFrom: ["t.b"] }),
    );
    expect(src006.check(m).map((d) => d.params.cycle)).toEqual([
      ["schema:s.a", "schema:t.b", "schema:s.a"],
      ["schema:s.c", "schema:t.b", "schema:s.a", "schema:s.c"],
      ["schema:t.b", "schema:s.a", "schema:t.b"],
    ]);
  });

  test("a self-load is allowed; a table that only loads from a cycle is not on it", () => {
    const m = model(
      schema("s", { name: "s" }),
      table("s.inkrementell", { name: "INK", loadsFrom: ["s.inkrementell", "s.a"] }),
      table("s.a", { name: "A", loadsFrom: ["s.b"] }),
      table("s.b", { name: "B", loadsFrom: ["s.a", "s.b"] }),
    );
    expect(src006.check(m).map((d) => d.target)).toEqual(["schema:s.a", "schema:s.b"]);
  });

  test("a target that is no table ends a path", () => {
    const m = model(
      schema("s", { name: "s" }),
      table("s.a", { name: "A", loadsFrom: ["s.fehlt", "s"] }),
    );
    expect(src006.check(m)).toEqual([]);
  });

  test("a long chain of loads needs no deep stack", () => {
    const tables = Array.from({ length: 5000 }, (_, i) =>
      table(`s.t${i}`, { name: `T${i}`, loadsFrom: i === 4999 ? ["s.t4998"] : [`s.t${i + 1}`] }),
    );
    // One cycle of two at the end of the chain: the walk reaches it through all the others.
    expect(src006.check(model(schema("s", { name: "s" }), ...tables)).map((d) => d.target)).toEqual(
      ["schema:s.t4998", "schema:s.t4999"],
    );
  });

  test(`a long ring of loads: each cycle capped at ${MAX_CYCLE_KEYS} keys`, () => {
    const id = (index: number) => `s.t${String(index).padStart(4, "0")}`;
    const length = 4000;
    const tables = Array.from({ length }, (_, i) =>
      table(id(i), { name: `T${i}`, loadsFrom: [id((i + 1) % length)] }),
    );
    const findings = src006.check(model(schema("s", { name: "s" }), ...tables));
    expect(findings).toHaveLength(length);
    for (const diagnostic of findings) {
      expect(diagnostic.params.cycle).toHaveLength(MAX_CYCLE_KEYS);
    }
    expect(findings[0]?.params.cycle).toEqual(
      Array.from({ length: MAX_CYCLE_KEYS }, (_, i) => `schema:${id(i)}`),
    );
  });

  test("finds nothing in the example", () => {
    expect(src006.check(musterMasterData())).toEqual([]);
  });
});
