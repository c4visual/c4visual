// A measure's `formula` (spec 1.1, ADR-0040 §5): its operands and its text as the DSL writes it.
// The formula cycle rule (C4V-KPI-005), the derived business model, the
// Kennzahlenhandbuch and the planners read it through these. Pure; every walk is a
// loop with its own stack, never a recursion.

import type { MeasureKey } from "./keys";
import type { FormulaOperator, MeasureFormula } from "./types/measure";

/**
 * The measures `formula` computes with, in source order, each once (`(umsatz - nettoumsatz) /
 * umsatz` → `measure:umsatz`, `measure:nettoumsatz`). A dangling operand (C4V-REF-001) is listed
 * as its key too: `model.elements` tells whether it names a measure.
 */
export function formulaOperands(formula: MeasureFormula): MeasureKey[] {
  const operands: MeasureKey[] = [];
  const seen = new Set<MeasureKey>();
  // Depth first, left to right: the stack holds the remaining parts in reverse.
  const stack: MeasureFormula[] = [formula];
  for (let part = stack.pop(); part !== undefined; part = stack.pop()) {
    if ("measure" in part) {
      if (!seen.has(part.measure)) {
        seen.add(part.measure);
        operands.push(part.measure);
      }
    } else if ("operands" in part) {
      for (let index = part.operands.length - 1; index >= 0; index--) {
        const operand = part.operands[index];
        if (operand !== undefined) stack.push(operand);
      }
    }
  }
  return operands;
}

/** The precedence level of an operation: 1 for `+` and `-`, 2 for `*` and `/`. */
function level(operators: readonly FormulaOperator[]): number {
  return operators[0] === "*" || operators[0] === "/" ? 2 : 1;
}

/**
 * A formula as the DSL writes it (spec 1.1): measures by their id (or by `operandText`, the text a
 * planner writes for the key), numbers as written, one space around each operator
 * (`(umsatz - nettoumsatz) / umsatz * 100`). A nested operation gets parentheses unless it binds
 * tighter than the operation around it (`*` and `/` inside `+` and `-`), so the text parses back
 * to the same formula.
 */
export function formulaText(
  formula: MeasureFormula,
  operandText: (measure: MeasureKey) => string = (measure) =>
    measure.slice(measure.indexOf(":") + 1),
): string {
  // A loop over a stack of pieces: text already written, or a part with the precedence level of
  // the operation around it (0 at the top).
  type Piece = string | { readonly part: MeasureFormula; readonly outer: number };
  const out: string[] = [];
  const stack: Piece[] = [{ part: formula, outer: 0 }];
  for (let piece = stack.pop(); piece !== undefined; piece = stack.pop()) {
    if (typeof piece === "string") {
      out.push(piece);
      continue;
    }
    const { part, outer } = piece;
    if ("number" in part) {
      out.push(part.number);
    } else if ("measure" in part) {
      out.push(operandText(part.measure));
    } else {
      const own = level(part.operators);
      const grouped = outer >= own;
      const pieces: Piece[] = grouped ? ["("] : [];
      part.operands.forEach((operand, index) => {
        if (index > 0) pieces.push(` ${part.operators[index - 1] ?? "+"} `);
        pieces.push({ part: operand, outer: own });
      });
      if (grouped) pieces.push(")");
      for (let index = pieces.length - 1; index >= 0; index--) stack.push(pieces[index] as Piece);
    }
  }
  return out.join("");
}

/**
 * How deep a formula's operations may nest: the parentheses of spec 1.1's `formula` nest at most
 * 32 levels (C4V-SYN-007), and `formulaText` writes fewer parentheses than the data nests.
 */
export const FORMULA_MAX_DEPTH = 32;

/** A number of a `formula` as the DSL writes it: an integer or a decimal with a point. */
const FORMULA_NUMBER = /^[0-9]+(\.[0-9]+)?$/;

/** A measure key `measure:<id>` (measure ids are global, one segment). */
const MEASURE_OPERAND = /^measure:[^.:\s]+$/;

/**
 * `true` if `value` is a `MeasureFormula` that `formulaText` writes and the DSL reads back as the
 * same data: numbers as the DSL writes them, measure keys `measure:<id>`,
 * operations of at least two operands with one operator fewer, all of one precedence level (`+`
 * and `-`, or `*` and `/`), nested at most `FORMULA_MAX_DEPTH` deep and with at most `maxParts`
 * parts in all. Objects carry exactly their own fields. A loop over a stack, never a recursion, so
 * a hostile value cannot exhaust the stack.
 */
export function isMeasureFormula(value: unknown, maxParts: number): boolean {
  const stack: { readonly part: unknown; readonly depth: number }[] = [{ part: value, depth: 1 }];
  let parts = 0;
  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    parts++;
    const { part, depth } = next;
    if (parts > maxParts || typeof part !== "object" || part === null || Array.isArray(part)) {
      return false;
    }
    const keys = Object.keys(part);
    const record = part as Readonly<Record<string, unknown>>;
    if (keys.length === 1 && keys[0] === "number") {
      if (typeof record.number !== "string" || !FORMULA_NUMBER.test(record.number)) return false;
      continue;
    }
    if (keys.length === 1 && keys[0] === "measure") {
      if (typeof record.measure !== "string" || !MEASURE_OPERAND.test(record.measure)) {
        return false;
      }
      continue;
    }
    const { operands, operators } = record;
    if (keys.length !== 2 || !Array.isArray(operands) || !Array.isArray(operators)) return false;
    if (depth > FORMULA_MAX_DEPTH || operands.length < 2) return false;
    if (operators.length !== operands.length - 1) return false;
    const additive = operators.every((operator) => operator === "+" || operator === "-");
    const multiplicative = operators.every((operator) => operator === "*" || operator === "/");
    if (!additive && !multiplicative) return false;
    for (const operand of operands) stack.push({ part: operand, depth: depth + 1 });
  }
  return true;
}
