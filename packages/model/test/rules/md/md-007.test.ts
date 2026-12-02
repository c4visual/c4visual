import { describe, expect, test } from "vitest";
import { MAX_CYCLE_KEYS } from "../../../src/rules/cycles";
import { md007 } from "../../../src/rules/md/md-007";
import { masterData, model, range, transactionData } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const FILE = "catalog/masterdata.c4v";

describe("C4V-MD-007 a partOf cycle between transaction data", () => {
  test("is an error", () => {
    expect(md007.code).toBe("C4V-MD-007");
    expect(md007.severity).toBe("error");
  });

  test("headers with lines have no finding", () => {
    const m = model(
      transactionData("auftrag"),
      transactionData("position", { partOf: "auftrag" }),
      transactionData("einteilung", { partOf: "position" }),
      transactionData("rechnung"),
      transactionData("rechnungsposition", { partOf: "rechnung" }),
    );
    expect(md007.check(m)).toEqual([]);
  });

  test("every transaction data on a cycle gets the cycle, starting with itself", () => {
    const m = model(
      transactionData("a", { partOf: "b", line: 1 }),
      transactionData("b", { partOf: "c", line: 2 }),
      transactionData("c", { partOf: "a", line: 3 }),
    );
    expect(md007.check(m)).toStrictEqual([
      {
        code: "C4V-MD-007",
        severity: "error",
        params: { cycle: ["data:a", "data:b", "data:c", "data:a"] },
        target: "data:a",
        source: { file: FILE, range: range(1) },
      },
      {
        code: "C4V-MD-007",
        severity: "error",
        params: { cycle: ["data:b", "data:c", "data:a", "data:b"] },
        target: "data:b",
        source: { file: FILE, range: range(2) },
      },
      {
        code: "C4V-MD-007",
        severity: "error",
        params: { cycle: ["data:c", "data:a", "data:b", "data:c"] },
        target: "data:c",
        source: { file: FILE, range: range(3) },
      },
    ]);
  });

  test("transaction data that is partOf itself", () => {
    const findings = md007.check(model(transactionData("a", { partOf: "a" })));
    expect(findings.map((d) => [d.target, d.params])).toEqual([
      ["data:a", { cycle: ["data:a", "data:a"] }],
    ]);
  });

  test("lines leading into a cycle are not on it", () => {
    const findings = md007.check(
      model(
        transactionData("x", { partOf: "a" }),
        transactionData("y", { partOf: "x" }),
        transactionData("a", { partOf: "b" }),
        transactionData("b", { partOf: "a" }),
      ),
    );
    expect(findings.map((d) => d.target)).toEqual(["data:a", "data:b"]);
  });

  test("a dangling or wrongly typed partOf is no cycle", () => {
    const findings = md007.check(
      model(
        masterData("kunde"),
        transactionData("a", { partOf: "fehlt" }),
        transactionData("b", { partOf: "kunde" }),
        transactionData("c", { partOf: "b" }),
      ),
    );
    expect(findings).toEqual([]);
  });

  test("a long chain of headers into a cycle: linear, without recursion", () => {
    const length = 20_000;
    const chain = Array.from({ length }, (_, index) =>
      transactionData(`t${String(index).padStart(5, "0")}`, {
        partOf: `t${String(index + 1).padStart(5, "0")}`,
      }),
    );
    // The chain's end is part of itself; a second, long cycle beside it.
    const end = transactionData(`t${length}`, { partOf: `t${length}` });
    const ring = Array.from({ length: 200 }, (_, index) =>
      transactionData(`ring${String(index).padStart(3, "0")}`, {
        partOf: `ring${String((index + 1) % 200).padStart(3, "0")}`,
      }),
    );
    const findings = md007.check(model(...chain, end, ...ring));
    expect(findings).toHaveLength(201);
    expect(findings.filter((d) => d.target === `data:t${length}`).map((d) => d.params)).toEqual([
      { cycle: [`data:t${length}`, `data:t${length}`] },
    ]);
    // The ring's cycle is longer than the cap: its first keys, from the transaction data on.
    const cycle = findings.find((d) => d.target === "data:ring150")?.params.cycle;
    expect(cycle).toEqual(
      Array.from(
        { length: MAX_CYCLE_KEYS },
        (_, index) => `data:ring${String((150 + index) % 200).padStart(3, "0")}`,
      ),
    );
  });

  test("finds nothing in the example", () => {
    expect(md007.check(musterMasterData())).toEqual([]);
  });
});
