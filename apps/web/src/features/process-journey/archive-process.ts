/**
 * What „Prozess archivieren“ and „Prozess wiederherstellen“ show (#272, ADR-0022 update
 * 2026-12-06), pure: the process, its department, whether it is archived (`lifecycle
 * end_of_life`, `isArchivedProcess`), the active processes whose `triggers` still name it, which
 * get C4V-VS-009 once it is archived, and those with a step that calls it (ADR-0048), which get
 * the warning C4V-PR-011.
 */
import {
  type ArchiveProcess,
  activeProcesses,
  type CompanyModel,
  isArchivedProcess,
  type Process,
  type ProcessKey,
  processCallers,
  type RestoreProcess,
} from "@c4visual/model";

export interface ArchiveProcessView {
  readonly process: Process;
  readonly departmentName: string;
  readonly archived: boolean;
  /** The active processes that name it as a follow-up, by name. */
  readonly followedBy: readonly string[];
  /** The other active processes with a step that calls it, each once, by name. */
  readonly calledBy: readonly string[];
}

/** The dialog's data for `key`, or `undefined` for a key that is no process. */
export function archiveProcessView(
  model: CompanyModel,
  key: ProcessKey,
): ArchiveProcessView | undefined {
  const process = model.elements[key];
  if (process?.kind !== "process") return undefined;
  const followedBy = activeProcesses(model)
    .filter((other) => other.key !== key && other.triggers.includes(key))
    .map((other) => other.name)
    .sort(byName);
  const callers = new Set((processCallers(model)[key] ?? []).map((caller) => caller.process));
  const calledBy = [...callers]
    .map((caller) => model.elements[caller]?.name ?? caller)
    .sort(byName);
  return {
    process,
    departmentName: model.elements[process.department]?.name ?? process.department,
    archived: isArchivedProcess(model, process),
    followedBy,
    calledBy,
  };
}

function byName(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The operation that archives (`restore` false) or restores the process. */
export function archiveOperation(
  process: ProcessKey,
  restore: boolean,
): ArchiveProcess | RestoreProcess {
  return restore ? { op: "restoreProcess", process } : { op: "archiveProcess", process };
}
