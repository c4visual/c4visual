/**
 * What „Genutzt von“ on a process page lists (ADR-0048, #489), pure: the steps of other, active
 * processes that name this one as the process that describes them, from `processCallers` of
 * `packages/model`, never recomputed, in its order (the calling process's key, then the step).
 */
import { type CompanyModel, type ProcessKey, processCallers } from "@c4visual/model";

export interface UsedByEntry {
  readonly process: ProcessKey;
  readonly name: string;
  readonly departmentName: string;
  /** The calling step's id, for `?step=`. */
  readonly step: string;
  readonly stepName: string;
}

/** One entry per calling step; empty when nothing calls `key`. */
export function usedByView(model: CompanyModel, key: ProcessKey): readonly UsedByEntry[] {
  return (processCallers(model)[key] ?? []).map((caller) => ({
    process: caller.process,
    name: model.elements[caller.process]?.name ?? caller.process,
    departmentName: model.elements[caller.department]?.name ?? caller.department,
    step: caller.step,
    stepName: caller.name ?? caller.step,
  }));
}
