import { compareDiagnostics } from "../../diagnostic";
import { compareElementKeys, type SchemaKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import { tableDirectLoadSources } from "../../table-roles";
import { finding, type Rule } from "../rule";

/** Each table's direct load sources (without itself), sorted by key; tables in key order. */
type LoadGraph = ReadonlyMap<SchemaKey, readonly SchemaKey[]>;

/**
 * C4V-SRC-006 (error, spec §8, spec 1.2, ADR-0042 §7): a cycle of two or more tables in their
 * `loadsFrom`. A table that loads, directly or through the tables it loads from, from a table
 * that loads from it has no first load: its data would come from itself. A self-load (`loadsFrom`
 * the table itself, an incremental load) is allowed and is no cycle. Every table on a cycle gets
 * a finding whose `cycle` is a shortest cycle through it, starting and ending with it
 * (`["schema:a.t", "schema:a.u", "schema:a.t"]`), like C4V-KPI-005 for formulas. A table that only
 * loads from a cycle is not on it and gets none; a target that is no table (C4V-REF-001/002) ends
 * a path.
 *
 * The cycles are the strongly connected components of the load graph (Tarjan's algorithm with an
 * explicit stack), and the cycle through a table is a breadth-first search inside its component:
 * no walk recurses, so neither a long chain of loads nor a deep one depends on the stack size.
 * Sources are visited by key, so the result is the same in every runtime.
 */
export const src006: Rule = {
  code: "C4V-SRC-006",
  severity: "error",
  check(model) {
    const graph = loadGraph(model);
    return cyclicComponents(graph)
      .flatMap((component) => {
        const members = new Set(component);
        return component.flatMap((key) => {
          const table = model.elements[key];
          const cycle = shortestCycle(graph, members, key);
          return cycle === undefined || table?.kind !== "table"
            ? []
            : [finding(src006, table, { cycle })];
        });
      })
      .sort(compareDiagnostics);
  },
};

function loadGraph(model: CompanyModel): LoadGraph {
  const tables = [...elementsOfKind(model, "table")].sort((a, b) =>
    compareElementKeys(a.key, b.key),
  );
  return new Map(tables.map((table) => [table.key, tableDirectLoadSources(model, table)]));
}

/** A table of Tarjan's walk and the index of its next source. */
interface Frame {
  readonly key: SchemaKey;
  source: number;
}

/**
 * The strongly connected components of more than one table, each sorted by key (the graph has no
 * self-loads). Tarjan's algorithm with an explicit stack of frames.
 */
function cyclicComponents(graph: LoadGraph): SchemaKey[][] {
  const index = new Map<SchemaKey, number>();
  const low = new Map<SchemaKey, number>();
  const onStack = new Set<SchemaKey>();
  const stack: SchemaKey[] = [];
  const found: SchemaKey[][] = [];
  const frames: Frame[] = [];
  const visit = (key: SchemaKey): void => {
    index.set(key, index.size);
    low.set(key, index.get(key) ?? 0);
    stack.push(key);
    onStack.add(key);
    frames.push({ key, source: 0 });
  };
  const lower = (key: SchemaKey, value: number | undefined): void => {
    low.set(key, Math.min(low.get(key) ?? 0, value ?? 0));
  };
  for (const root of graph.keys()) {
    if (index.has(root)) continue;
    visit(root);
    for (let frame = frames.at(-1); frame !== undefined; frame = frames.at(-1)) {
      const source = graph.get(frame.key)?.[frame.source];
      if (source !== undefined) {
        frame.source++;
        if (!index.has(source)) visit(source);
        else if (onStack.has(source)) lower(frame.key, index.get(source));
        continue;
      }
      frames.pop();
      const parent = frames.at(-1);
      if (parent !== undefined) lower(parent.key, low.get(frame.key));
      if (low.get(frame.key) !== index.get(frame.key)) continue;
      const component: SchemaKey[] = [];
      for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
        onStack.delete(member);
        component.push(member);
        if (member === frame.key) break;
      }
      if (component.length > 1) found.push(component.sort(compareElementKeys));
    }
  }
  return found;
}

/**
 * A shortest cycle from `start` back to it inside its component `members`, as keys from `start`
 * to `start`; `undefined` when there is none. Breadth first, sources by key: of the shortest
 * cycles the first in key order.
 */
function shortestCycle(
  graph: LoadGraph,
  members: ReadonlySet<SchemaKey>,
  start: SchemaKey,
): SchemaKey[] | undefined {
  const previous = new Map<SchemaKey, SchemaKey>();
  const queue: SchemaKey[] = [start];
  for (let at = 0; at < queue.length; at++) {
    const key = queue[at] as SchemaKey;
    for (const source of graph.get(key) ?? []) {
      if (!members.has(source)) continue;
      if (source === start) {
        const back: SchemaKey[] = [start];
        for (let step: SchemaKey | undefined = key; step !== start; step = previous.get(step)) {
          if (step === undefined) return undefined;
          back.push(step);
        }
        back.push(start);
        return back.reverse();
      }
      if (previous.has(source)) continue;
      previous.set(source, key);
      queue.push(source);
    }
  }
  return undefined;
}
