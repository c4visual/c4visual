import { compareDiagnostics } from "../../diagnostic";
import { formulaOperands } from "../../formula";
import { compareElementKeys, type MeasureKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/** Each measure's operands that are measures of the model, each once, sorted by key. */
type OperandGraph = ReadonlyMap<MeasureKey, readonly MeasureKey[]>;

/**
 * C4V-KPI-005 (error, spec §12, spec 1.1): a cycle in the formulas of the measures. A measure
 * whose `formula` reaches itself, directly (`formula marge * 2` in `marge`) or through the
 * formulas of its operands, can never be computed. Every measure on a cycle gets a finding whose
 * `cycle` is a shortest cycle through it, starting and ending with it (`["measure:a",
 * "measure:b", "measure:a"]`; a measure that names itself gives `["measure:a", "measure:a"]`),
 * like C4V-MD-007 for headers. A measure that only leads into a cycle is not on it and gets none;
 * an operand that names no measure (C4V-REF-001) ends a path. Parse errors are C4V-SYN-001.
 *
 * The cycles are the strongly connected components of the operand graph (Tarjan's algorithm with
 * an explicit stack), and the cycle through a measure is a breadth-first search inside its
 * component: no walk recurses, so neither a long chain of formulas nor a deep one depends on the
 * stack size. Operands are visited by key, so the result is the same in every runtime.
 */
export const kpi005: Rule = {
  code: "C4V-KPI-005",
  severity: "error",
  check(model) {
    const graph = operandGraph(model);
    return cyclicComponents(graph)
      .flatMap((component) => {
        const members = new Set(component);
        return component.flatMap((key) => {
          const measure = model.elements[key];
          const cycle = shortestCycle(graph, members, key);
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

/** A measure of Tarjan's walk and the index of its next operand. */
interface Frame {
  readonly key: MeasureKey;
  operand: number;
}

/**
 * The strongly connected components that hold a cycle (more than one measure, or one that names
 * itself), each sorted by key. Tarjan's algorithm with an explicit stack of frames.
 */
function cyclicComponents(graph: OperandGraph): MeasureKey[][] {
  const index = new Map<MeasureKey, number>();
  const low = new Map<MeasureKey, number>();
  const onStack = new Set<MeasureKey>();
  const stack: MeasureKey[] = [];
  const found: MeasureKey[][] = [];
  const frames: Frame[] = [];
  const visit = (key: MeasureKey): void => {
    index.set(key, index.size);
    low.set(key, index.get(key) ?? 0);
    stack.push(key);
    onStack.add(key);
    frames.push({ key, operand: 0 });
  };
  const lower = (key: MeasureKey, value: number | undefined): void => {
    low.set(key, Math.min(low.get(key) ?? 0, value ?? 0));
  };
  for (const root of graph.keys()) {
    if (index.has(root)) continue;
    visit(root);
    for (let frame = frames.at(-1); frame !== undefined; frame = frames.at(-1)) {
      const operand = graph.get(frame.key)?.[frame.operand];
      if (operand !== undefined) {
        frame.operand++;
        if (!index.has(operand)) visit(operand);
        else if (onStack.has(operand)) lower(frame.key, index.get(operand));
        continue;
      }
      frames.pop();
      const parent = frames.at(-1);
      if (parent !== undefined) lower(parent.key, low.get(frame.key));
      if (low.get(frame.key) !== index.get(frame.key)) continue;
      const component: MeasureKey[] = [];
      for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
        onStack.delete(member);
        component.push(member);
        if (member === frame.key) break;
      }
      if (component.length > 1 || (graph.get(frame.key) ?? []).includes(frame.key)) {
        found.push(component.sort(compareElementKeys));
      }
    }
  }
  return found;
}

/**
 * A shortest cycle from `start` back to it inside its component `members`, as keys from `start`
 * to `start`; `undefined` when there is none. Breadth first, operands by key: of the shortest
 * cycles the first in key order.
 */
function shortestCycle(
  graph: OperandGraph,
  members: ReadonlySet<MeasureKey>,
  start: MeasureKey,
): MeasureKey[] | undefined {
  const previous = new Map<MeasureKey, MeasureKey>();
  const queue: MeasureKey[] = [start];
  for (let at = 0; at < queue.length; at++) {
    const key = queue[at] as MeasureKey;
    for (const operand of graph.get(key) ?? []) {
      if (!members.has(operand)) continue;
      if (operand === start) {
        const back: MeasureKey[] = [start];
        for (let step: MeasureKey | undefined = key; step !== start; step = previous.get(step)) {
          if (step === undefined) return undefined;
          back.push(step);
        }
        back.push(start);
        return back.reverse();
      }
      if (previous.has(operand)) continue;
      previous.set(operand, key);
      queue.push(operand);
    }
  }
  return undefined;
}
