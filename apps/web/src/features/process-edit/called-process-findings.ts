/**
 * The findings about a step's called process (`calls`, ADR-0048 §5): C4V-PR-010 (a process that
 * calls itself) and C4V-PR-011 (an active process that calls an archived one). Both stand at the
 * process and name no step, so `stepFindings` never has them: the panel matches them through the
 * process the step names, and the live findings leave out those that only a step the save removes
 * causes. Pure.
 */
import {
  type CompanyModel,
  type Diagnostic,
  isArchivedProcess,
  type Process,
  type ProcessKey,
} from "@c4visual/model";

const CALL_LOOP = "C4V-PR-010";
const CALLS_ARCHIVED = "C4V-PR-011";

/** Steps of one process that do not count: the ones the save removes. */
interface LeftOut {
  readonly process: ProcessKey;
  readonly steps: ReadonlySet<string>;
}

function processAt(model: CompanyModel, key: ProcessKey): Process | undefined {
  const element = model.elements[key];
  return element?.kind === "process" ? element : undefined;
}

function calledBy(process: Process, leftOut: LeftOut | undefined): ProcessKey[] {
  return process.steps.flatMap((step) =>
    step.calls === undefined || (leftOut?.process === process.key && leftOut.steps.has(step.id))
      ? []
      : [step.calls],
  );
}

/** Whether the calls of active processes lead from one of `from` to `to` (one of them is `to`, too). */
function leadsTo(
  model: CompanyModel,
  from: readonly ProcessKey[],
  to: ProcessKey,
  leftOut?: LeftOut,
): boolean {
  const seen = new Set<ProcessKey>();
  const open = [...from];
  for (let key = open.pop(); key !== undefined; key = open.pop()) {
    if (key === to) return true;
    if (seen.has(key)) continue;
    seen.add(key);
    const process = processAt(model, key);
    if (process === undefined || isArchivedProcess(model, process)) continue;
    open.push(...calledBy(process, leftOut));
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
        (diagnostic.code === CALL_LOOP && leadsTo(model, [calls], process))),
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
  const leftOut: LeftOut = { process, steps: new Set(steps) };
  const caller = processAt(model, process);
  if (!caller?.steps.some((step) => step.calls !== undefined && leftOut.steps.has(step.id))) {
    return [];
  }
  const kept = calledBy(caller, leftOut);
  return diagnostics.filter((diagnostic) => {
    if (diagnostic.code === CALLS_ARCHIVED) {
      return (
        diagnostic.target === process &&
        !kept.some((key) => key === diagnostic.params.calledProcess)
      );
    }
    if (diagnostic.code !== CALL_LOOP) return false;
    const at = processAt(model, diagnostic.target as ProcessKey);
    return at !== undefined && !leadsTo(model, calledBy(at, leftOut), at.key, leftOut);
  });
}
