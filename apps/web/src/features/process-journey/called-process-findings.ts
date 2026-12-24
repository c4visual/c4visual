/**
 * The findings about a step's called process (`calls`, ADR-0048 §5): C4V-PR-010 (a process that
 * calls itself) and C4V-PR-011 (an active process that calls an archived one). Both stand at the
 * process and name no step, so `stepFindings` never has them: the step details, the diagram's marks
 * and the process editor's panel match them through the process the step names, and the editor's live
 * findings leave out those that only a step the save removes causes. Pure.
 */
import {
  type CompanyModel,
  type Diagnostic,
  isArchivedProcess,
  type Process,
  type ProcessKey,
  processesOnCallLoops,
  type StepsWithoutCalls,
} from "@c4visual/model";

const CALL_LOOP = "C4V-PR-010";
const CALLS_ARCHIVED = "C4V-PR-011";

function processAt(model: CompanyModel, key: ProcessKey): Process | undefined {
  const element = model.elements[key];
  return element?.kind === "process" ? element : undefined;
}

/** Whether the calls of active processes lead from `from` to `to` (`from` may be `to`, too). */
function leadsTo(model: CompanyModel, from: ProcessKey, to: ProcessKey): boolean {
  const seen = new Set<ProcessKey>();
  const open = [from];
  for (let key = open.pop(); key !== undefined; key = open.pop()) {
    if (key === to) return true;
    if (seen.has(key)) continue;
    seen.add(key);
    const process = processAt(model, key);
    if (process === undefined || isArchivedProcess(model, process)) continue;
    for (const step of process.steps) if (step.calls !== undefined) open.push(step.calls);
  }
  return false;
}

/**
 * The findings of `process` that a step naming `calls` has a part in: the loop when that process
 * leads back to this one, and the archived process it names.
 */
export function calledProcessFindings(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
  process: ProcessKey,
  calls: ProcessKey | undefined,
): Diagnostic[] {
  if (calls === undefined) return [];
  return diagnostics.filter(
    (diagnostic) =>
      diagnostic.target === process &&
      ((diagnostic.code === CALLS_ARCHIVED && diagnostic.params.calledProcess === calls) ||
        (diagnostic.code === CALL_LOOP && leadsTo(model, calls, process))),
  );
}

/**
 * The findings that go when the save removes `steps` of `process`: a loop, at whichever process,
 * that no other call closes, and an archived process that no other step names.
 */
export function findingsOfRemovedCalls(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
  process: ProcessKey,
  steps: readonly string[],
): Diagnostic[] {
  const leftOut: StepsWithoutCalls = { process, steps: new Set(steps) };
  const caller = processAt(model, process);
  if (!caller?.steps.some((step) => step.calls !== undefined && leftOut.steps.has(step.id))) {
    return [];
  }
  const kept = caller.steps.filter((step) => !leftOut.steps.has(step.id));
  // Once for all loop findings, not once per finding.
  const looping = processesOnCallLoops(model, leftOut);
  return diagnostics.filter((diagnostic) => {
    if (diagnostic.code === CALLS_ARCHIVED) {
      return (
        diagnostic.target === process &&
        !kept.some((step) => step.calls === diagnostic.params.calledProcess)
      );
    }
    return diagnostic.code === CALL_LOOP && !looping.has(diagnostic.target as ProcessKey);
  });
}
