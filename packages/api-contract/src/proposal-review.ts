import { z } from "zod";
import { EditFileChange } from "./edits";
import { DiagnosticSchema, ModelDiffSchema } from "./payloads";
import { CommitId, SafeRelativePath } from "./primitives";
import { ProposalNumber, ProposalStatus } from "./proposals";
import { ReviewAddedElements } from "./review-additions";
import { ElementNames, ElementParents, StepNames } from "./upload";

// The review of a change proposal (ADR-0023 "Merge"): what merging it would change on the current
// target head, before an Expert decides. The server merges the two heads without a working tree
// (`git merge-tree --write-tree`), compiles the result and compares it with the target head; on
// conflicts it compares the merge base with the proposal head instead, and the merge is disabled.

/**
 * Why a path conflicts, as `git merge-tree` reports it. `content`: both sides changed the same
 * lines, or both changed a `.bpmn` file (ADR-0025: never merged line by line, one whole-file
 * conflict). `add-add`: both added the file with different content. `modify-delete`: one side
 * changed it, the other deleted it. `file-directory`: a file where the other side has a folder.
 * `rename`: a rename on one side collides with a change on the other. `other`: anything else.
 */
export const MERGE_CONFLICT_KINDS = [
  "content",
  "add-add",
  "modify-delete",
  "file-directory",
  "rename",
  "other",
] as const;

export const MergeConflictKind = z.enum(MERGE_CONFLICT_KINDS);

export type MergeConflictKind = z.infer<typeof MergeConflictKind>;

/** One path the merge of the proposal into its target cannot merge. */
export const ReviewConflict = z.object({
  /** Repository-relative POSIX path, as in the merged tree (any file, not only workspace files). */
  path: SafeRelativePath,
  kind: MergeConflictKind,
});

export type ReviewConflict = z.infer<typeof ReviewConflict>;

/**
 * `details` of `merge_conflict` (409) from `mergeProposal`: the paths `git merge-tree` cannot
 * merge (a `.bpmn` changed on both sides included, ADR-0025), sorted by path.
 * `reason: "unrelated-histories"` (no conflicts listed): the proposal and its target share no
 * history (a pushed branch); a refresh cannot help either.
 */
export const MergeConflictDetails = z.object({
  conflicts: z.array(ReviewConflict),
  reason: z.literal("unrelated-histories").optional(),
});

export type MergeConflictDetails = z.infer<typeof MergeConflictDetails>;

/**
 * What a review compares (`ProposalReview.compared`), from → to:
 * - `merge`: the target head → the merge result (an open proposal that merges cleanly). Exactly
 *   what a merge would change on the target now, including what the target gained meanwhile.
 * - `head`: the merge base of target and proposal → the proposal head. For an open proposal with
 *   conflicts (the merge result holds conflict markers), one whose target is gone, and a declined
 *   or withdrawn one: what the proposal itself changes.
 * - `merged`: the merge commit's first parent (the target head the merge landed on) → the merge
 *   commit, for a merged proposal: what the merge changed.
 */
export const REVIEW_COMPARISONS = ["merge", "head", "merged"] as const;

export const ReviewComparison = z.enum(REVIEW_COMPARISONS);

export type ReviewComparison = z.infer<typeof ReviewComparison>;

/** One workspace file the compared change adds, modifies or deletes. */
export const ReviewFile = z.object({
  path: SafeRelativePath,
  change: EditFileChange,
});

export type ReviewFile = z.infer<typeof ReviewFile>;

/**
 * The diagnostics delta of the compared change (`diagnosticsDelta` of `@c4visual/model`, the
 * ADR-0021 gate: ranges ignored, moved files mapped), both lists sorted with
 * `compareDiagnostics`.
 */
export const ReviewDiagnostics = z.object({
  /** Findings of the "to" side without a match in the "from" side. */
  introduced: z.array(DiagnosticSchema),
  /** Findings of the "from" side the change removes. */
  resolved: z.array(DiagnosticSchema),
});

export type ReviewDiagnostics = z.infer<typeof ReviewDiagnostics>;

/**
 * Answer of `GET /api/v1/proposals/:number/review`. Every role reads it (grant-only principals:
 * their own grant's proposals). A pure function of the proposal's status, both heads and the
 * compiler, so it carries an ETag. Closed proposals render from their archived head.
 */
export const ProposalReview = z.object({
  number: ProposalNumber,
  status: ProposalStatus,
  /** The proposal head: the branch while open, the archived head once closed. */
  head: CommitId,
  /** The target's current head; `null` when the target branch no longer exists. */
  targetHead: CommitId.nullable(),
  /** The best common ancestor of `targetHead` and `head`; `null` without a target or a common history. */
  mergeBase: CommitId.nullable(),
  /**
   * Open, and the target head is not an ancestor of `head` (the target moved since the create or
   * the last refresh). A stale proposal still merges when the merge is clean.
   */
  stale: z.boolean(),
  /**
   * Open, the target exists, and `git merge-tree` merges target and head without a conflict
   * (`.bpmn` files changed on both sides count as conflicts, ADR-0025).
   */
  mergeable: z.boolean(),
  /** The paths that conflict, sorted by path; `[]` unless an open proposal conflicts. */
  conflicts: z.array(ReviewConflict),
  /** What `files`, `diff` and `diagnostics` compare. */
  compared: ReviewComparison,
  /** The compared "from" commit; `null` for the empty tree (no common history). */
  from: CommitId.nullable(),
  /** The workspace files the compared change adds, modifies or deletes, sorted by path. */
  files: z.array(ReviewFile),
  /** Clean-open raw text range (mergeBase -> head), distinct from target -> virtual merge.
   * Target-side renames can relocate semantic files. Optional for older servers.
   */
  textFiles: z.array(ReviewFile).optional(),
  /** The model's semantic diff (`diff` of `@c4visual/model`) of the compared change. */
  diff: ModelDiffSchema,
  /** Optional for older servers; bounded present-field snapshots for diff.added only. */
  addedElements: ReviewAddedElements.optional(),
  /** What the compared change does to the findings. */
  diagnostics: ReviewDiagnostics,
  /**
   * Display names of every key in `diff`, every target and key param of `diagnostics`, plus the
   * parents of the parts and columns (a column's table) among them: from the "to" side, removed keys from the "from" side.
   */
  names: ElementNames,
  /** The parent of every part and of every column (its table, spec 1.2) in `names`. */
  parents: ElementParents,
  /** Step names of the processes in `names`, from the "to" side. */
  steps: StepNames,
  /**
   * The merge check: open, `mergeable`, and the merge result introduces no error against the
   * target head (the ADR-0021 gate; errors the target already has do not block). Says nothing
   * about the reader's rights: merging needs an Expert or admin with the `commit` scope.
   */
  canMerge: z.boolean(),
});

export type ProposalReview = z.infer<typeof ProposalReview>;
