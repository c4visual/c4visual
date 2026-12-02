import { describe, expect, test } from "vitest";
import { diagnosticsDelta, introducesErrors } from "../../../src/diagnostics-delta";
import { MAX_CYCLE_KEYS } from "../../../src/rules/cycles";
import { kpi005 } from "../../../src/rules/kpi/kpi-005";
import type { MeasureFormula } from "../../../src/types/measure";
import { department, measure, model, range } from "../../builders";

/** A formula that adds the measures `ids` (`a + b`), or the one measure. */
function sum(...ids: string[]): MeasureFormula {
  const operands = ids.map((id) => ({ measure: `measure:${id}` as const }));
  return operands.length === 1
    ? (operands[0] as MeasureFormula)
    : { operands, operators: operands.slice(1).map(() => "+" as const) };
}

/** A measure of Controlling with `formula`, declared on `line`. */
function computed(id: string, formula: MeasureFormula | undefined, line?: number) {
  return measure(id, {
    department: "controlling",
    ...(formula === undefined ? {} : { formula }),
    ...(line === undefined ? {} : { line }),
  });
}

describe("C4V-KPI-005: formula cycle", () => {
  test("is an error", () => {
    expect(kpi005.code).toBe("C4V-KPI-005");
    expect(kpi005.severity).toBe("error");
  });

  test("a measure whose formula names itself: one error, its cycle starts and ends with it", () => {
    const found = kpi005.check(
      model(
        department("controlling"),
        computed("marge", { operands: [sum("marge"), { number: "2" }], operators: ["*"] }, 3),
      ),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-005",
        severity: "error",
        params: { cycle: ["measure:marge", "measure:marge"] },
        target: "measure:marge",
        source: { file: "departments/controlling/controlling.c4v", range: range(3) },
      },
    ]);
  });

  test("an indirect cycle: each measure on it gets the cycle from itself", () => {
    const found = kpi005.check(
      model(
        computed("a", sum("b"), 1),
        computed("b", { operands: [sum("c"), { number: "100" }], operators: ["/"] }, 2),
        computed("c", sum("a"), 3),
      ),
    );
    expect(found.map((d) => [d.target, d.params.cycle])).toEqual([
      ["measure:a", ["measure:a", "measure:b", "measure:c", "measure:a"]],
      ["measure:b", ["measure:b", "measure:c", "measure:a", "measure:b"]],
      ["measure:c", ["measure:c", "measure:a", "measure:b", "measure:c"]],
    ]);
  });

  test("a cycle deep in parentheses counts as one at the top", () => {
    const nested: MeasureFormula = {
      operands: [
        { number: "1" },
        { operands: [{ operands: [sum("b"), { number: "2" }], operators: ["-"] }], operators: [] },
      ],
      operators: ["+"],
    };
    const found = kpi005.check(model(computed("a", nested, 1), computed("b", sum("a"), 2)));
    expect(found.map((d) => d.target)).toEqual(["measure:a", "measure:b"]);
  });

  test("the shortest cycle through each measure, of two that share a measure", () => {
    // a → b → a and a → c → d → a: the component is {a, b, c, d}.
    const found = kpi005.check(
      model(
        computed("a", sum("c", "b"), 1),
        computed("b", sum("a"), 2),
        computed("c", sum("d"), 3),
        computed("d", sum("a"), 4),
      ),
    );
    expect(found.map((d) => [d.target, d.params.cycle])).toEqual([
      ["measure:a", ["measure:a", "measure:b", "measure:a"]],
      ["measure:b", ["measure:b", "measure:a", "measure:b"]],
      ["measure:c", ["measure:c", "measure:d", "measure:a", "measure:c"]],
      ["measure:d", ["measure:d", "measure:a", "measure:c", "measure:d"]],
    ]);
  });

  test("a measure that only leads into a cycle, or computes from one, is not on it", () => {
    const found = kpi005.check(
      model(
        computed("vorher", sum("a"), 1),
        computed("a", sum("b"), 2),
        computed("b", sum("a"), 3),
        computed("nachher", sum("vorher", "basis"), 4),
        computed("basis", undefined, 5),
      ),
    );
    expect(found.map((d) => d.target)).toEqual(["measure:a", "measure:b"]);
  });

  test("no formula, an acyclic chain, a measure used twice or a dangling operand: none", () => {
    const found = kpi005.check(
      model(
        computed("umsatz", undefined),
        computed("netto", sum("umsatz", "umsatz")),
        computed("quote", { operands: [sum("netto"), sum("umsatz")], operators: ["/"] }),
        computed("tippfehler", sum("tippfehler_x")),
      ),
    );
    expect(found).toEqual([]);
  });

  test("a long ring of formulas is found without recursion", () => {
    const length = 2000;
    const ring = Array.from({ length }, (_, index) =>
      computed(`m${index}`, sum(`m${(index + 1) % length}`), index + 1),
    );
    const chain = Array.from({ length }, (_, index) =>
      computed(`k${index}`, index + 1 < length ? sum(`k${index + 1}`) : undefined),
    );
    const found = kpi005.check(model(...ring, ...chain));
    expect(found).toHaveLength(length);
    expect(found[0]?.params.cycle).toHaveLength(MAX_CYCLE_KEYS);
  });

  test(`a cycle of more than ${MAX_CYCLE_KEYS} keys is reported by its first ${MAX_CYCLE_KEYS}`, () => {
    const id = (index: number) => `m${String(index).padStart(5, "0")}`;
    const short = Array.from({ length: MAX_CYCLE_KEYS - 1 }, (_, index) =>
      computed(`k${index}`, sum(`k${(index + 1) % (MAX_CYCLE_KEYS - 1)}`)),
    );
    const length = 16_000;
    const ring = Array.from({ length }, (_, index) =>
      computed(id(index), sum(id((index + 1) % length))),
    );
    const found = kpi005.check(model(...short, ...ring));
    expect(found).toHaveLength(length + MAX_CYCLE_KEYS - 1);
    // A cycle that fits is whole: from the measure back to it.
    const k0 = found.find((d) => d.target === "measure:k0")?.params.cycle;
    expect(k0).toHaveLength(MAX_CYCLE_KEYS);
    expect((k0 as readonly string[]).at(-1)).toBe("measure:k0");
    // One that does not: its first keys, along the formulas, from the measure.
    const last = found.find((d) => d.target === `measure:${id(length - 1)}`)?.params.cycle;
    expect(last).toEqual([
      `measure:${id(length - 1)}`,
      ...Array.from({ length: MAX_CYCLE_KEYS - 1 }, (_, index) => `measure:${id(index)}`),
    ]);
    for (const diagnostic of found) {
      expect(diagnostic.params.cycle).toHaveLength(MAX_CYCLE_KEYS);
    }
  });

  test("the same model gives the same findings, whatever the element order", () => {
    const elements = [
      computed("b", sum("a"), 2),
      computed("a", sum("b"), 1),
      computed("c", sum("c"), 3),
    ];
    expect(kpi005.check(model(...elements))).toEqual(
      kpi005.check(model(...[...elements].reverse())),
    );
  });

  test("fixing one cycle changes no other cycle: the change introduces no error", () => {
    // A dense ring of 300 (each measure computes from the next three), a measure `zz` on it that
    // also names itself, and a measure `a_y` on a cycle with `zz` only: `a_y` is the smallest key
    // of the whole component. Fixing `a_y` (no longer computed from `zz`) leaves every other cycle
    // as it is, so each other measure keeps its finding.
    const id = (index: number) => `r${String(index % 300).padStart(3, "0")}`;
    const ring = Array.from({ length: 300 }, (_, index) =>
      computed(id(index), sum(id(index + 1), id(index + 2), id(index + 3)), index + 1),
    );
    const last = computed("r299", sum("r000", "r001", "r002", "zz"), 300);
    const zz = computed("zz", sum("zz", "r000", "a_y"), 301);
    const before = kpi005.check(
      model(...ring.slice(0, 299), last, zz, computed("a_y", sum("zz"), 302)),
    );
    const after = kpi005.check(
      model(...ring.slice(0, 299), last, zz, computed("a_y", undefined, 302)),
    );
    expect(before).toHaveLength(302);
    expect(after).toHaveLength(301);
    expect(after.find((d) => d.target === "measure:zz")?.params.cycle).toEqual([
      "measure:zz",
      "measure:zz",
    ]);
    const delta = diagnosticsDelta(before, after);
    expect(delta.resolved.map((d) => d.target)).toEqual(["measure:a_y"]);
    expect(delta.introduced).toEqual([]);
    expect(introducesErrors(delta)).toBe(false);
  });
});
