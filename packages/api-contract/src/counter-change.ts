import { z } from "zod";
import { CommitId, WritableRef } from "./primitives";
import { ReviewConflict, ReviewFile } from "./proposal-review";
import { ProposalDescription, ProposalNumber, ProposalTitle } from "./proposals";

// "Gegenänderung vorschlagen" (ADR-0023 update 2026-11-15): a new proposal that takes back
// what the merge of a merged proposal brought into its target, laid onto the target's current
// head (the revert of the merge commit's first-parent diff). The original history stays.

/**
 * Answer of `GET /api/v1/proposals/:number/counter-change`: what a counter-change of the merged
 * proposal would change on its target now, before anything is written. `files` are the workspace
 * files it adds, changes or deletes on `targetHead` (empty when the target already holds none of
 * the merge, or while it conflicts); `conflicts` the paths later changes on the target touched as
 * well (sorted by path; `.bpmn` whole, ADR-0025): then it cannot be created. `open` names an open
 * counter-change of the proposal (one at a time), `null` when there is none.
 */
export const CounterChangePreview = z.strictObject({
  number: ProposalNumber,
  target: WritableRef,
  /** The target head the counter-change is laid onto; `createCounterChange` sends it back. */
  targetHead: CommitId,
  /** The merge commit whose first-parent diff is taken back. */
  mergeCommit: CommitId,
  files: z.array(ReviewFile),
  conflicts: z.array(ReviewConflict),
  open: ProposalNumber.nullable(),
});

export type CounterChangePreview = z.infer<typeof CounterChangePreview>;

/**
 * Body of `POST /api/v1/proposals/:number/counter-change`: the new proposal's title and
 * description, and the target head the dialog showed (`CounterChangePreview.targetHead`, ADR-0021
 * "commit what you saw"): a target that moved since is 409 `ref_changed` (`{ expected, actual }`)
 * and nothing is created. The change set is the server's; there is no base, change or origin to
 * send (origin `review`).
 */
export const CreateCounterChangeRequest = z.strictObject({
  title: ProposalTitle,
  description: ProposalDescription.optional(),
  expectedTargetHead: CommitId,
});

export type CreateCounterChangeRequest = z.infer<typeof CreateCounterChangeRequest>;

/**
 * `details` of the 409 `proposal_open` a `createCounterChange` gets while a counter-change of the
 * same merged proposal is still open (`proposal`), or while the proposal itself is still open
 * (`proposal` is then its own number).
 */
export const CounterChangeOpenDetails = z.strictObject({
  proposal: ProposalNumber,
});

export type CounterChangeOpenDetails = z.infer<typeof CounterChangeOpenDetails>;
