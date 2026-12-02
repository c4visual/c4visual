import { compareDiagnostics } from "../../diagnostic";
import { formulaOperands } from "../../formula";
import { compareElementKeys, type MeasureKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import { type CycleGraph, componentCycles, cyclicComponents } from "../cycles";
import { finding, type Rule } from "../rule";

/** Each measure's operands that are measures of the model, each once, sorted by key. */
type OperandGraph = CycleGraph<MeasureKey>;

/**
 * C4V-KPI-005 (error, spec §12, spec 1.1): a cycle in the formulas of the measures. A measure
 * whose `formula` reaches itself, directly (`formula marge * 2` in `marge`) or through the
 * formulas of its operands, can never be computed. Every measure on a cycle gets a finding whose
 * `cycle` is a shortest cycle through it, starting and ending with it (`["measure:a",
 * "measure:b", "measure:a"]`; a measure that names itself gives `["measure:a", "measure:a"]`),
 * like C4V-MD-007 for headers. A measure that only leads into a cycle is not on it and gets none;
 * an operand that names no measure (C4V-REF-001) ends a path. Parse errors are C4V-SYN-001.
 *
 * The cycles are the strongly connected components of the operand graph (`cyclicComponents`), and
 * the cycle through a measure is a breadth-first search inside its component (`componentCycles`):
 * no walk recurses, so neither a long chain of formulas nor a deep one depends on the stack size.
 * Operands are visited by key, so the result is the same in every runtime. A cycle is reported by
 * at most `MAX_CYCLE_KEYS` keys and the searches are bounded, so a long ring of formulas costs
 * linear time and output.
 */
export const kpi005: Rule = {
  code: "C4V-KPI-005",
  severity: "error",
  check(model) {
    const graph = operandGraph(model);
    return cyclicComponents(graph)
      .flatMap((component) => {
        const cycles = componentCycles(graph, component);
        return component.flatMap((key) => {
          const measure = model.elements[key];
          const cycle = cycles.get(key);
          return cycle === undefined || measure?.kind !== "measure"
            ? []
            : [finding(kpi005, measure, { cycle })];
        });
      })
      .sort(compareDiagnostics);
  },
};

function operandGraph(model: CompanyModel): OperandGraph {
  const graph = new Map<MeasureKey, MeasureKey[]>();
  const measures = [...elementsOfKind(model, "measure")].sort((a, b) =>
    compareElementKeys(a.key, b.key),
  );
  for (const measure of measures) {
    const operands =
      measure.formula === undefined
        ? []
        : formulaOperands(measure.formula)
            .filter((key) => model.elements[key]?.kind === "measure")
            .sort(compareElementKeys);
    graph.set(measure.key, operands);
  }
  return graph;
}
