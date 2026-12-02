import type { ProcessJoinApproximation } from "./analysis/process-join-approximations";
import type { ProcessKey } from "./keys";
import type { ProcessOpenPoint } from "./process-description";

/** Canonical carry-forward metadata; not architecture facts or new compiler diagnostics. */
export type ProcessDraftOpenPoint =
  | ProcessJoinApproximation
  | (ProcessOpenPoint & { readonly kind: "unsupported" });
/** A drafted lane's original label: the BPMN id of the lane and the name the interview drew. */
export interface ProcessDraftLaneName {
  readonly id: string;
  readonly name: string;
}
/** Shared by engine, session persistence and proposal contracts without an engine dependency. */
export interface ProcessDraftSummary {
  readonly process: ProcessKey;
  readonly tasks: number;
  readonly lanes: number;
  /**
   * The named lanes of the server's verified process binding, in drawn order, so stored
   * evidence names the lane a `setLanePerformer` summary describes. Absent on summaries frozen
   * before it: those lanes keep the unavailable-name fallback, and their result hashes are
   * unchanged.
   */
  readonly laneNames?: readonly ProcessDraftLaneName[];
  readonly approximate: boolean;
  readonly openPoints: readonly ProcessDraftOpenPoint[];
}
