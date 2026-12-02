import { isElementKey, type ProcessKey } from "@c4visual/model";
import { z } from "zod";
import { ModelDiffSchema } from "./payloads";
import { CommitId, IsoDateTime, RefOrCommit, SafeRelativePath } from "./primitives";
import { ReviewDiagnostics } from "./proposal-review";
import { ElementNames, ElementParents, StepNames } from "./upload";

// Comparing two refs: the semantic diff of any two refs, from cached compiles,
// for the scenario diff view and its "Vergleichen mit" picker. Readable by every role, like the
// models it compares.

/**
 * What `GET /api/v1/compare` compares:
 * - `fork` (the default): the merge base of `base` and `head` → `head`, as the proposal review
 *   does. It shows only what `head` changes, also after `base` moved on or when `head` was
 *   created from a snapshot.
 * - `direct`: `base` → `head` as given (a snapshot against `main`, two scenarios).
 */
export const COMPARE_MODES = ["fork", "direct"] as const;

export const CompareMode = z.enum(COMPARE_MODES);

export type CompareMode = z.infer<typeof CompareMode>;

/**
 * Query of `GET /api/v1/compare`: two refs (a ref name or a full commit id, as `:ref` of the read
 * routes) and the mode, `fork` when left out.
 */
export const CompareQuery = z.strictObject({
  base: RefOrCommit,
  head: RefOrCommit,
  mode: CompareMode.default("fork"),
});

export type CompareQuery = z.infer<typeof CompareQuery>;

/** One side of a comparison: the ref as asked and the commit it pointed to. */
export const CompareSide = z.object({
  ref: RefOrCommit,
  commit: CommitId,
});

export type CompareSide = z.infer<typeof CompareSide>;

const diagramProcess = z.custom<ProcessKey>(
  (value) => isElementKey(value, "process"),
  "Expected a process key",
);
const diagramBase = { process: diagramProcess, beforeBpmnFile: SafeRelativePath.optional() };
/** A process whose drawing changed structurally, or whose comparison is unavailable. */
export const CompareDiagramChange = z.discriminatedUnion("comparison", [
  z.object({
    ...diagramBase,
    comparison: z.literal("available"),
    bpmnFile: SafeRelativePath,
    file: z.enum(["added", "modified"]),
  }),
  // A broken model may reference a path outside the workspace. Never return it as a fetchable path.
  z.object({
    ...diagramBase,
    comparison: z.literal("unavailable"),
    bpmnFile: SafeRelativePath.optional(),
    file: z.enum(["added", "modified", "deleted"]),
  }),
]);
export type CompareDiagramChange = z.infer<typeof CompareDiagramChange>;

/**
 * Answer of `GET /api/v1/compare`. Every element of `diff` counts once in `changeCount`, a renamed
 * element too (one changed element with a `key` change), and so does every value scale
 * that differs (`diff.propertyScales`). Each changed drawing process counts once too,
 * unless that process already counts in the semantic element diff.
 */
export const CompareResponse = z.object({
  mode: CompareMode,
  base: CompareSide,
  head: CompareSide,
  /** The best common ancestor of both commits; `null` for unrelated histories (`direct` only). */
  mergeBase: CommitId.nullable(),
  /** The commit `diff` compares from: `mergeBase` in `fork` mode, `base.commit` in `direct`. */
  from: CommitId,
  /**
   * Committer date of `from`: the scenario diff view's "Gezählt ab dem Abzweig von main am …"
   * (Scenario design).
   */
  fromCommittedAt: IsoDateTime,
  /** The model's semantic diff (`diff` of `@c4visual/model`) from `from` to `head.commit`. */
  diff: ModelDiffSchema,
  /** Structural drawing changes of current processes; pure layout/XML formatting changes omitted. */
  diagrams: z.array(CompareDiagramChange),
  /**
   * `diff.added`, `diff.removed`, `diff.changed` and `diff.propertyScales` together
   * (`diffChangeCount`), plus each diagram process not already among those elements: the chip count.
   */
  changeCount: z.number().int().nonnegative(),
  /**
   * What the compared change does to the findings (`diagnosticsDelta` of `@c4visual/model`, the
   * ADR-0021 gate's: ranges ignored, moved files and renamed keys mapped), both lists sorted.
   */
  diagnosticsDelta: ReviewDiagnostics,
  /**
   * The commits `base` gained since the merge base (`mergeBase..base`), for the fork notice "main
   * hat sich seit dem Abzweig geändert (N Commits)", in both modes; `null` without a merge base.
   */
  baseCommitsSinceFork: z.number().int().nonnegative().nullable(),
  /**
   * Display names of every key in `diff` (renamed elements' old keys included), every diagram
   * process, and every target
   * and key param of `diagnosticsDelta`, plus the parents of the parts and columns (a column's table) among them: from the
   * `head` side, removed keys from the `from` side.
   */
  names: ElementNames,
  /** The parent of every part in `names`. */
  parents: ElementParents,
  /** Step names of the processes in `names`, from the `head` side. */
  steps: StepNames,
});

export type CompareResponse = z.infer<typeof CompareResponse>;

/**
 * How many changes a diff holds: every added, removed and changed element (a rename once) and
 * each changed value scale and each changed workspace setting.
 * Counts model changes only; CompareResponse adds structural diagram processes not already counted.
 */
export function diffChangeCount(diff: {
  readonly added: readonly unknown[];
  readonly removed: readonly unknown[];
  readonly changed: readonly unknown[];
  readonly propertyScales?: readonly unknown[] | undefined;
  readonly workspaceSettings?: readonly unknown[] | undefined;
}): number {
  return (
    diff.added.length +
    diff.removed.length +
    diff.changed.length +
    (diff.propertyScales?.length ?? 0) +
    (diff.workspaceSettings?.length ?? 0)
  );
}
