import type { DataKey, ProcessKey } from "../keys";

/**
 * Why a drafted process's handovers stayed approximate, in sessions and proposals stored by older
 * versions. The analysis counts every reaching writer (ADR-0030), so no draft gets such a point;
 * the type stays so those still parse and show theirs.
 */
export const PROCESS_APPROXIMATION_REASONS = [
  "multiple_branch_writers",
  "parallel_branch_writers",
  "loop_writers",
] as const;
export type ProcessApproximationReason = (typeof PROCESS_APPROXIMATION_REASONS)[number];
/**
 * ADR-0030: evidence that the analysis picked one writer although a run could see another. The
 * analysis does not produce it, because every reaching writer gives its own handover, after a
 * join, in parallel branches and over a loop flow; the type stays for readers of older data. `split` and
 * `join` name the block; `writers` are the steps behind the approximation.
 *
 * - `multiple_branch_writers`: the flows into a paired XOR join carry different last writers of
 *   the same data, so a read after the join could see more than one writer. One writer may sit
 *   before the split (it reaches the join through a branch that does not write).
 * - `parallel_branch_writers`: two or more branches of a parallel split write the same
 *   data; every branch runs, and which write came last before the join depended on the run.
 * - `loop_writers`: steps in a loop's repeated part write data that another step of that
 *   part reads before them, so the next pass reads their write. A writer after the reader did not
 *   count in those versions, so that handover was not shown. `split` is the loop split (the
 *   repeat question), `join` the loop join.
 */
export interface ProcessJoinApproximation {
  readonly kind: "approximation";
  readonly reason: ProcessApproximationReason;
  readonly process: ProcessKey;
  readonly split: string;
  readonly join: string;
  readonly data: DataKey;
  readonly writers: readonly string[];
}
