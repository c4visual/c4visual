/**
 * What „Prozess archivieren“ and „Prozess wiederherstellen“ show (#272, ADR-0022 update
 * 2026-12-06), pure: the process, its department, whether it is archived (`lifecycle
 * end_of_life`, `isArchivedProcess`) and the active processes whose `triggers` still name it,
 * which get C4V-VS-009 once it is archived.
 */
import {
  type ArchiveProcess,
  activeProcesses,
  type CompanyModel,
  isArchivedProcess,
  type Process,
  type ProcessKey,
  type RestoreProcess,
} from "@c4visual/model";

export interface ArchiveProcessView {
  readonly process: Process;
  readonly departmentName: string;
  readonly archived: boolean;
  /** The active processes that name it as a follow-up, by name. */
  readonly followedBy: readonly string[];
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
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    process,
    departmentName: model.elements[process.department]?.name ?? process.department,
    archived: isArchivedProcess(model, process),
    followedBy,
  };
}

/** The operation that archives (`restore` false) or restores the process. */
export function archiveOperation(
  process: ProcessKey,
  restore: boolean,
): ArchiveProcess | RestoreProcess {
  return restore ? { op: "restoreProcess", process } : { op: "archiveProcess", process };
}
