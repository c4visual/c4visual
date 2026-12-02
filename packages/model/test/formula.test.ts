import { describe, expect, test } from "vitest";
import { FORMULA_MAX_DEPTH, formulaOperands, formulaText, isMeasureFormula } from "../src/formula";
import type { MeasureFormula } from "../src/types/measure";

const m = (id: string): MeasureFormula => ({ measure: `measure:${id}` });
const n = (text: string): MeasureFormula => ({ number: text });

// (umsatz - nettoumsatz) / umsatz * 100
const quote: MeasureFormula = {
  operands: [
    { operands: [m("umsatz"), m("nettoumsatz")], operators: ["-"] },
    m("umsatz"),
    n("100"),
  ],
  operators: ["/", "*"],
};

describe("formulaOperands (spec 1.1)", () => {
  test("the measures in source order, each once", () => {
    expect(formulaOperands(quote)).toEqual(["measure:umsatz", "measure:nettoumsatz"]);
    expect(formulaOperands(n("42"))).toEqual([]);
    expect(formulaOperands(m("a"))).toEqual(["measure:a"]);
  });

  test("a long chain is read with a loop", () => {
    const operands = Array.from({ length: 50_000 }, (_, index) => m(`k${index % 7}`));
    const chain: MeasureFormula = { operands, operators: operands.slice(1).map(() => "+") };
    expect(formulaOperands(chain)).toHaveLength(7);
  });
});

describe("formulaText (spec 1.1)", () => {
  test("as the DSL writes it: ids, numbers as written, parentheses where they are needed", () => {
    expect(formulaText(quote)).toBe("(umsatz - nettoumsatz) / umsatz * 100");
    expect(
      formulaText({
        operands: [m("a"), { operands: [m("b"), n("0.5")], operators: ["*"] }],
        operators: ["+"],
      }),
    ).toBe("a + b * 0.5");
    // A nested operation of the same level keeps its parentheses: `a - (b - c)` is no `a - b - c`.
    expect(
      formulaText({
        operands: [m("a"), { operands: [m("b"), m("c")], operators: ["-"] }],
        operators: ["-"],
      }),
    ).toBe("a - (b - c)");
    expect(
      formulaText({
        operands: [m("a"), { operands: [m("b"), m("c")], operators: ["*"] }],
        operators: ["/"],
      }),
    ).toBe("a / (b * c)");
    expect(formulaText(n("90"))).toBe("90");
    expect(formulaText(m("dso"))).toBe("dso");
  });
});

describe("formulaText with operand texts", () => {
  test("a planner's text for each operand, the grouping unchanged", () => {
    expect(formulaText(quote, (key) => key.toUpperCase())).toBe(
      "(MEASURE:UMSATZ - MEASURE:NETTOUMSATZ) / MEASURE:UMSATZ * 100",
    );
  });
});

describe("isMeasureFormula", () => {
  test("accepts what formulaText writes and the DSL reads back", () => {
    for (const formula of [quote, n("90"), n("0.5"), m("dso")]) {
      expect(isMeasureFormula(formula, 200), JSON.stringify(formula)).toBe(true);
    }
  });

  test("refuses malformed parts", () => {
    for (const value of [
      null,
      "a + b",
      [],
      n("-1"),
      n("1e3"),
      n(".5"),
      { measure: "data:kunde" },
      { measure: "measure:a.b" },
      { measure: "measure:a", number: "1" },
      { operands: [m("a")], operators: [] },
      { operands: [m("a"), m("b")], operators: [] },
      { operands: [m("a"), m("b"), m("c")], operators: ["+", "*"] },
      { operands: [m("a"), m("b")], operators: ["%"] },
      { operands: [m("a"), m("b")], operators: ["+"], extra: true },
    ]) {
      expect(isMeasureFormula(value, 200), JSON.stringify(value)).toBe(false);
    }
  });

  test("bounds the depth and the parts with a loop", () => {
    const nested = (depth: number): MeasureFormula => {
      let formula: MeasureFormula = m("a");
      for (let level = 0; level < depth; level++) {
        formula = { operands: [formula, m("b")], operators: ["+"] };
      }
      return formula;
    };
    expect(isMeasureFormula(nested(FORMULA_MAX_DEPTH), 200)).toBe(true);
    expect(isMeasureFormula(nested(FORMULA_MAX_DEPTH + 1), 200)).toBe(false);
    expect(isMeasureFormula(nested(50_000), 200)).toBe(false);
    const operands = Array.from({ length: 300 }, () => m("a"));
    const chain = { operands, operators: operands.slice(1).map(() => "+") };
    expect(isMeasureFormula(chain, 200)).toBe(false);
    expect(isMeasureFormula(chain, 400)).toBe(true);
  });
});
