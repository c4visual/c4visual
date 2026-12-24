// The plan of a push to a proposal branch, a leaf without imports: `db/schema.ts` types the stored
// plan (`proposal_push_intents`) with it and must not depend on a service.

/** How a push moves a proposal branch (ADR-0023, ADR-0024). */
export type ProposalPushKind =
  /** A branch without a proposal: the push registers one with a number. */
  | "create"
  /** A fast-forward of the old head: commits added. */
  | "commit"
  /** A force push: the review starts again. */
  | "restart";

/** An accepted push to a proposal branch, judged in `pre-receive` (git/push-policy.ts). */
export interface ProposalPushPlan {
  /** `proposal/<slug>` or `proposal/<n>`. */
  readonly branch: string;
  /** The head before the push; `null` if the branch is new. */
  readonly old: string | null;
  /** The pushed head. */
  readonly head: string;
  readonly kind: ProposalPushKind;
  /** The proposal; `null` for a `create`. */
  readonly number: number | null;
  readonly target: string;
  /** The merge base of the target head and the pushed head: the proposal's new base. */
  readonly base: string;
  /** What the proposal changes: `changedPaths(base, head)`, sorted. */
  readonly paths: readonly string[];
  /** A `create`'s title and description (from its one commit, else the slug); else `""`. */
  readonly title: string;
  readonly description: string;
}
