import { describe, expect, test } from "vitest";
import { MAX_CYCLE_KEYS } from "../../../src/rules/cycles";
import { org001 } from "../../../src/rules/org/org-001";
import { department, model, range, site } from "../../builders";

describe("C4V-ORG-001: cycle in the partOf hierarchy", () => {
  test("a tree has no finding", () => {
    const tree = model(
      department("gf"),
      department("einkauf", { partOf: "gf" }),
      department("strategischer_einkauf", { partOf: "einkauf" }),
    );
    expect(org001.check(tree)).toEqual([]);
  });

  test("every department on a cycle gets the cycle, starting with itself", () => {
    const cyclic = model(
      department("a", { partOf: "b" }),
      department("b", { partOf: "c" }),
      department("c", { partOf: "a" }),
    );
    expect(org001.check(cyclic)).toStrictEqual([
      {
        code: "C4V-ORG-001",
        severity: "error",
        params: { cycle: ["org:a", "org:b", "org:c", "org:a"] },
        target: "org:a",
        source: { file: "departments/a/a.c4v", range: range(0) },
      },
      {
        code: "C4V-ORG-001",
        severity: "error",
        params: { cycle: ["org:b", "org:c", "org:a", "org:b"] },
        target: "org:b",
        source: { file: "departments/b/b.c4v", range: range(0) },
      },
      {
        code: "C4V-ORG-001",
        severity: "error",
        params: { cycle: ["org:c", "org:a", "org:b", "org:c"] },
        target: "org:c",
        source: { file: "departments/c/c.c4v", range: range(0) },
      },
    ]);
  });

  test("a department that is part of itself", () => {
    const findings = org001.check(model(department("a", { partOf: "a" })));
    expect(findings.map((d) => d.params)).toEqual([{ cycle: ["org:a", "org:a"] }]);
  });

  test("departments leading into a cycle are not on it", () => {
    const findings = org001.check(
      model(
        department("x", { partOf: "a" }),
        department("a", { partOf: "b" }),
        department("b", { partOf: "a" }),
      ),
    );
    expect(findings.map((d) => d.target)).toEqual(["org:a", "org:b"]);
  });

  test("dangling or wrongly typed partOf is not a cycle", () => {
    const findings = org001.check(
      model(
        department("a", { partOf: "fehlt" }),
        department("b", { partOf: "werk_a" }),
        site("werk_a"),
      ),
    );
    expect(findings).toEqual([]);
  });

  test(`a long ring: linear, each cycle capped at ${MAX_CYCLE_KEYS} keys`, () => {
    const id = (index: number) => `d${String(index).padStart(5, "0")}`;
    const length = 16_000;
    const ring = Array.from({ length }, (_, index) =>
      department(id(index), { partOf: id((index + 1) % length) }),
    );
    const findings = org001.check(model(...ring));
    expect(findings).toHaveLength(length);
    expect(findings.find((d) => d.target === `org:${id(10)}`)?.params.cycle).toEqual(
      Array.from({ length: MAX_CYCLE_KEYS }, (_, index) => `org:${id(10 + index)}`),
    );
  });
});
