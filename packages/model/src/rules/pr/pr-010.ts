import { compareDiagnostics } from "../../diagnostic";
import { compareElementKeys, type ProcessKey } from "../../keys";
import type { CompanyModel } from "../../model";
import { activeProcesses } from "../../portfolio";
import { type CycleGraph, componentCycles, cyclicComponents } from "../cycles";
import { finding, type Rule } from "../rule";

/**
 * C4V-PR-010 (warning, spec §13, spec 1.5, ADR-0048 §5): a process that calls itself, directly (a
 * step's `calls` names its own process) or through the processes its steps call. Every active
 * process on such a loop gets a finding whose `cycle` is a shortest loop through it, starting and
 * ending with it, like C4V-KPI-005 for formulas (at most `MAX_CYCLE_KEYS` keys, bounded searches).
 * A process that only leads into a loop is not on it and gets none. An archived process's calls
 * count for nothing, so a loop through one is none; an unresolved `calls` ends a path. A warning,
 * not an error: the "no new errors" gate (ADR-0021) must not refuse one department's save because
 * of another department's call.
 */
export const pr010: Rule = {
  code: "C4V-PR-010",
  severity: "warning",
  check(model) {
    const graph = callGraph(model);
    return cyclicComponents(graph)
      .flatMap((component) => {
        const cycles = componentCycles(graph, component);
        return component.flatMap((key) => {
          const process = model.elements[key];
          const cycle = cycles.get(key);
          return cycle === undefined || process?.kind !== "process"
            ? []
            : [finding(pr010, process, { process: key, cycle })];
        });
      })
      .sort(compareDiagnostics);
  },
};

/** Steps of one process whose `calls` do not count. */
export interface StepsWithoutCalls {
  readonly process: ProcessKey;
  readonly steps: ReadonlySet<string>;
}

/**
 * The active processes on a loop of calls (those C4V-PR-010 names), with the calls of `without`
 * left out: which loops stay when a process loses these steps.
 */
export function processesOnCallLoops(
  model: CompanyModel,
  without?: StepsWithoutCalls,
): ReadonlySet<ProcessKey> {
  return new Set(cyclicComponents(callGraph(model, without)).flat());
}

/** Each active process's called active processes, each once, sorted by key. */
function callGraph(model: CompanyModel, without?: StepsWithoutCalls): CycleGraph<ProcessKey> {
  const keys = activeProcesses(model)
    .map((process) => process.key)
    .sort(compareElementKeys);
  const active = new Set<ProcessKey>(keys);
  const graph = new Map<ProcessKey, ProcessKey[]>(keys.map((key) => [key, []]));
  for (const process of activeProcesses(model)) {
    const called = process.steps.flatMap((step) =>
      step.calls !== undefined &&
      active.has(step.calls) &&
      !(without?.process === process.key && without.steps.has(step.id))
        ? [step.calls]
        : [],
    );
    graph.set(process.key, [...new Set(called)].sort(compareElementKeys));
  }
  return graph;
}
