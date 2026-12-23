// Linked processes (spec §13, spec 1.5, ADR-0048): a step's `calls` names the process that describes
// it in full. "Used by" is derived here, never declared. A call is no hand-off, so it stays out of
// `ProcessHandOffs`. Pure and deterministic: every list is in key order.

import type { OrgKey, ProcessKey } from "../keys";
import { compareElementKeys, compareStrings } from "../keys";
import { type CompanyModel, elementsOfKind } from "../model";
import { activeProcesses } from "../portfolio";

/** A step that calls a process: one "used by" entry. */
export interface ProcessCaller {
  /** The calling process. */
  readonly process: ProcessKey;
  /** The calling process's department. */
  readonly department: OrgKey;
  /** The calling step's id: the BPMN flow-node id, or the DSL id for a process without BPMN. */
  readonly step: string;
  /** The calling step's name, when it has one. */
  readonly name?: string;
}

/**
 * Per process, the steps of other, active processes that call it ("used by", ADR-0048 §1), by the
 * calling process's key, then the step's id. Every process has an entry (inserted in key order),
 * empty without a caller. A self call and an archived process's own calls are left out; an
 * archived process that is still called keeps its active callers. A `calls` that names no process
 * (C4V-REF-001, C4V-REF-002) relates nothing.
 *
 * Not the list of what breaks when a process is removed: an archived process's `calls` still
 * references its target, so whoever deletes a process reads the raw `calls` of all processes.
 */
export function processCallers(
  model: CompanyModel,
): Readonly<Record<ProcessKey, readonly ProcessCaller[]>> {
  const result: Record<ProcessKey, ProcessCaller[]> = {};
  for (const process of elementsOfKind(model, "process")) result[process.key] = [];
  for (const process of activeProcesses(model)) {
    for (const step of process.steps) {
      if (step.calls === undefined || step.calls === process.key) continue;
      if (model.elements[step.calls]?.kind !== "process") continue;
      result[step.calls]?.push({
        process: process.key,
        department: process.department,
        step: step.id,
        ...(step.name === undefined ? {} : { name: step.name }),
      });
    }
  }
  for (const callers of Object.values(result)) {
    callers.sort(
      (a, b) => compareElementKeys(a.process, b.process) || compareStrings(a.step, b.step),
    );
  }
  return result;
}
