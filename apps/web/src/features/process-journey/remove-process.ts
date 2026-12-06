/**
 * What „Prozess löschen“ shows before the delete (#264, ADR-0022 update 2026-12-06), pure: the
 * other processes whose `triggers` or `notTriggers` name the process, split into the own
 * department's (which the delete may take along, `removeReferences`) and another department's
 * (which that department removes itself; while they stand the gate refuses), and what ends with
 * the process: its diagram, its capability support and its places on value streams. Spec 1.3 has
 * no other reference to a process: a KPI or a report names data and systems, never a process.
 */
import {
  type CompanyModel,
  compareElementKeys,
  type ElementKey,
  elementsOfKind,
  type OrgKey,
  type Process,
  type ProcessKey,
  type RemoveProcess,
} from "@c4visual/model";
import { type HandOffPlace, processHandOffView } from "./hand-offs";

/** Another process's statement that names the process. */
export interface ProcessReference {
  readonly key: ProcessKey;
  readonly name: string;
  readonly kind: "triggers" | "notTriggers";
}

/** The references of one other department. */
export interface DepartmentReferences {
  readonly department: OrgKey;
  readonly departmentName: string;
  readonly references: readonly ProcessReference[];
}

export interface RemoveProcessView {
  readonly process: Process;
  readonly departmentName: string;
  /** The own department's references, which `removeReferences` takes along. */
  readonly own: readonly ProcessReference[];
  /** Another department's, by department name. */
  readonly others: readonly DepartmentReferences[];
  /** The capabilities it supports, by name. */
  readonly capabilities: readonly string[];
  /** Its places on value streams. */
  readonly places: readonly HandOffPlace[];
  /** Its `.bpmn` file, which goes with it. */
  readonly bpmnFile?: string;
}

/** The dialog's data for `key`, or `undefined` for a key that is no process. */
export function removeProcessView(
  model: CompanyModel,
  key: ProcessKey,
): RemoveProcessView | undefined {
  const process = model.elements[key];
  if (process?.kind !== "process") return undefined;
  const nameOf = (element: ElementKey) => model.elements[element]?.name ?? element;
  const own: ProcessReference[] = [];
  const others = new Map<OrgKey, ProcessReference[]>();
  const processes = elementsOfKind(model, "process")
    .filter((other) => other.key !== key)
    .sort((a, b) => compareElementKeys(a.key, b.key));
  for (const other of processes) {
    const kinds = [
      ...(other.triggers.includes(key) ? (["triggers"] as const) : []),
      ...(other.notTriggers.includes(key) ? (["notTriggers"] as const) : []),
    ];
    for (const kind of kinds) {
      const reference: ProcessReference = { key: other.key, name: other.name, kind };
      if (other.department === process.department) own.push(reference);
      else others.set(other.department, [...(others.get(other.department) ?? []), reference]);
    }
  }
  return {
    process,
    departmentName: nameOf(process.department),
    own,
    others: [...others]
      .map(([department, references]) => ({
        department,
        departmentName: nameOf(department),
        references,
      }))
      .sort((a, b) => a.departmentName.localeCompare(b.departmentName)),
    capabilities: [...new Set(process.capabilities)].map(nameOf),
    places: processHandOffView(model, key)?.places ?? [],
    ...(process.bpmnFile === undefined ? {} : { bpmnFile: process.bpmnFile }),
  };
}

/** The operation the dialog sends: the own department's references along when asked. */
export function removeProcessOperation(key: ProcessKey, removeReferences: boolean): RemoveProcess {
  return removeReferences
    ? { op: "removeProcess", process: key, removeReferences: true }
    : { op: "removeProcess", process: key };
}
