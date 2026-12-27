import {
  isWorkspaceFilePath,
  type ProposalReview,
  type ProposalStatus,
  type ReviewComparison,
  type ReviewConflict,
  type ReviewFile,
  withMovedPaths,
} from "@c4visual/api-contract";
import type { CompileResult } from "@c4visual/engine";
import {
  type CompanyModel,
  diff,
  type ElementKey,
  type FileChangeSet,
  isDocumentPath,
  movedPathsOf,
  type RenameCommit,
  type RenamedKeys,
  renamedKeysOf,
} from "@c4visual/model";
import {
  comparePaths,
  type GitWorkspace,
  type MergeTreeResult,
  WorkspaceError,
} from "@c4visual/workspace";
import { ApiProblem } from "../errors.ts";
import { comparableFiles } from "../model/documents.ts";
import type { CompiledFiles, ModelService } from "../model/model-service.ts";
import { elementChanges, previewNames } from "../model/preview-names.ts";
import { type WriteGate, writeGate } from "../write/gate.ts";
import {
  MOVED_PATH_TRAILER,
  type MoveCommit,
  RENAMED_KEY_TRAILER,
  recordedMovesOf,
} from "../write/trailers.ts";
import { addedElementReferences, reviewAddedElements } from "./review-additions.ts";
import type { ProposalRow } from "./store.ts";

// The review of a proposal (ADR-0023 "Merge"): what merging it would change on the current target
// head. An open proposal is merged with its target without a working tree (`git merge-tree`,
// `.bpmn` files whole, ADR-0025); a clean merge is compiled (`ModelService.compileTree`, cached
// by both heads) and compared with the target head, a conflicted one shows the merge base against
// the head instead. Closed proposals render from their archived head.

/**
 * A `.bpmn` (ADR-0025) or the text of a document (ADR-0049) changed on both sides is one whole-file
 * conflict, never merged by lines. A `.md` file elsewhere (a README in the root) merges as text.
 */
export function isWholeFile(path: string): boolean {
  return path.endsWith(".bpmn") || isDocumentPath(path);
}

/** What a review depends on: the proposal's status and both heads. Cheap to compute (git refs). */
export interface ReviewHeads {
  readonly number: number;
  readonly status: ProposalStatus;
  /** The branch head while open, the archived head once closed. */
  readonly head: string;
  /** `null` when the target branch is gone. */
  readonly targetHead: string | null;
  /** The stored row: base commit and merge commit. */
  readonly row: ProposalRow;
}

/**
 * The review's ETag: the answer is a pure function of the status, both heads and the compiler
 * (and, for a merged proposal, its merge commit, fixed by the merge).
 */
export function reviewEtag(heads: ReviewHeads, engineVersion: string): string {
  const merged = heads.status === "merged" ? `.${heads.row.mergeCommit ?? "-"}` : "";
  return `"review.v4.${heads.status}.${heads.targetHead ?? "-"}.${heads.head}${merged}.${engineVersion}"`;
}

/** What `files`, `diff` and `diagnostics` compare. */
interface Comparison {
  readonly compared: ReviewComparison;
  /** `null`: the empty tree. */
  readonly from: string | null;
  readonly fromSide: CompiledFiles | null;
  readonly toSide: CompiledFiles;
  /** The commits whose renamed keys and recorded moves the gate maps: `renames.from..renames.to`. */
  readonly renames: { readonly from: string | null; readonly to: string };
}

const EMPTY_MODEL: CompanyModel = { elements: {} };

/** The workspace files `to` adds, modifies or deletes against `from`, sorted by path. */
function fileChanges(
  from: ReadonlyMap<string, string>,
  to: ReadonlyMap<string, string>,
): { files: ReviewFile[]; changes: FileChangeSet } {
  const files: ReviewFile[] = [];
  const upsert: { path: string; content: string }[] = [];
  const deleted: string[] = [];
  for (const [path, content] of to) {
    const before = from.get(path);
    if (before === content) continue;
    files.push({ path, change: before === undefined ? "added" : "modified" });
    upsert.push({ path, content });
  }
  for (const path of from.keys()) {
    if (to.has(path)) continue;
    files.push({ path, change: "deleted" });
    deleted.push(path);
  }
  files.sort((a, b) => comparePaths(a.path, b.path));
  return { files, changes: { upsert, delete: deleted } };
}

/** What one side of a comparison changes into the other: files, moves and the gate. */
export interface SideChanges {
  /** The workspace files `to` adds, modifies or deletes against `from`, sorted by path. */
  readonly files: ReviewFile[];
  /** The "no new errors" gate (ADR-0021) from `from` to `to`, moved paths mapped. */
  readonly gate: WriteGate;
}

/**
 * The files and the write gate from `fromSide` (`null`: the empty tree) to `toSide`: the
 * review's merge check and the merge's gate, so both decide alike. The gate maps `renamedKeys`
 * (none by default; the proposal's, {@link proposalRenamedKeys}) and the moved paths: the moves
 * `moves` recorded (the `C4visual-Moved-Path` trailers of the proposal's range,
 * {@link proposalMoves}; none by default), composed and checked against the two sides
 * (`recordedMovesOf`: the source deleted, the target created), merged with the pairs of identical
 * content (`withMovedPaths` over `movedPathsOf`, as every save's gate does).
 */
export function changesBetween(
  fromSide: CompiledFiles | null,
  toSide: CompiledFiles,
  renamedKeys: RenamedKeys = {},
  moves: readonly MoveCommit[] = [],
): SideChanges {
  // A document counts by its content id: its text is not read here.
  const before = fromSide === null ? new Map<string, string>() : comparableFiles(fromSide);
  const after = comparableFiles(toSide);
  const { files, changes } = fileChanges(before, after);
  const recorded = moves.length === 0 ? {} : recordedMovesOf(moves, before, after);
  const movedPaths = withMovedPaths(recorded, movedPathsOf(changes, before));
  const options = { movedPaths, ...(Object.keys(renamedKeys).length > 0 ? { renamedKeys } : {}) };
  return { files, gate: writeGate(fromSide?.result ?? null, toSide.result, options) };
}

/** Whether the change adds, changes or removes documents and their texts, and nothing else. */
export function onlyDocuments(
  from: CompiledFiles,
  to: CompiledFiles,
  files: readonly { readonly path: string }[],
): boolean {
  const { added, removed, changed, propertyScales } = diff(from.result.model, to.result.model);
  const keys = [...added, ...removed, ...changed].map(({ key }) => key);
  return (
    propertyScales === undefined &&
    keys.every((key) => key.startsWith("document:")) &&
    files.every(({ path }) => path.endsWith(".c4v") || isDocumentPath(path))
  );
}

/**
 * The commits the app wrote on a proposal branch ({@link appCommitsOf}), each `true` when it was
 * planned from edit operations (its renamed keys are the planner's) and `false` for a change set
 * from files (a client named its renamed keys).
 */
export type AppCommits = ReadonlyMap<string, boolean>;

/**
 * The keys the proposal's commits of `from..to` rename (their `C4visual-Renamed-Key` trailers,
 * ADR-0021), composed oldest first by `renamedKeysOf` and checked against the models of the two
 * compiles the gate compares, `fromSide` and `toSide` (`renamedKeysProblem`, the rule of every
 * save; a chain planned from operations only may map onto an existing element, a
 * `mapLocal`): the proposal's renames when `from` is the merge base
 * (or the target head) and `to` the proposal head. Only the commits of `appCommits` count: a
 * pushed commit carries no renamed keys (ADR-0021, ADR-0024), whatever its message says. Commits
 * the target already holds are not in the range, so the target's own renames never count twice.
 * None without a base (`null`: the empty tree has no findings to map) or when `from` is `to`.
 * One `git log`.
 */
export async function proposalRenamedKeys(
  workspace: GitWorkspace,
  range: { readonly from: string | null; readonly to: string },
  fromSide: CompiledFiles | null,
  toSide: CompiledFiles,
  appCommits: AppCommits,
): Promise<RenamedKeys> {
  const { from, to } = range;
  if (from === null || fromSide === null || from === to || appCommits.size === 0) return {};
  const commits: RenameCommit[] = [];
  for (const { commit, values } of await workspace.trailersBetween(from, to, RENAMED_KEY_TRAILER)) {
    const planned = appCommits.get(commit);
    if (planned !== undefined) commits.push({ values, planned });
  }
  if (commits.length === 0) return {};
  return renamedKeysOf(commits, fromSide.result.model, toSide.result.model);
}

/**
 * The `C4visual-Moved-Path` trailers of the proposal's commits of `from..to` (ADR-0021 update
 * 2026-11-12 "merge gate"), oldest first, one entry per commit, for
 * {@link changesBetween}: the moves a client recorded for a save (`movedPaths`). Only the
 * commits of `appCommits` count, as for {@link proposalRenamedKeys}: a pushed commit records no
 * moves, whatever its message says. None without a base (`null`) or when `from` is `to`. One
 * `git log`.
 */
export async function proposalMoves(
  workspace: GitWorkspace,
  range: { readonly from: string | null; readonly to: string },
  appCommits: AppCommits,
): Promise<MoveCommit[]> {
  const { from, to } = range;
  if (from === null || from === to || appCommits.size === 0) return [];
  const trailers = await workspace.trailersBetween(from, to, MOVED_PATH_TRAILER);
  return trailers.filter(({ commit }) => appCommits.has(commit)).map(({ values }) => ({ values }));
}

/**
 * The commits the app wrote on a proposal branch, from its stored events: the `created` commit of
 * a proposal the app created (not one registered from a push, origin `git`, nor one made from a
 * scenario, origin `scenario`: its `created` commit is the scenario's head, whose commits the
 * `app_commits` tells apart, `appCommitsAmong`) and every `committed` commit whose origin is
 * neither `git` (a push records its tip as `committed` with origin `git`) nor `scenario` (the
 * scenario head "Vorschlag nachziehen" moved the proposal to: as for the `created` commit, the
 * scenario's `app_commits` classifies it, a pushed commit as none, one planned from operations as
 * planned). `plannedCommits` (the `proposal_operations` rows) are the ones planned from edit
 * operations. What {@link proposalRenamedKeys} reads trailers from.
 */
export function appCommitsOf(
  proposalOrigin: string,
  events: readonly { readonly type: string; readonly data: Readonly<Record<string, unknown>> }[],
  plannedCommits: Iterable<string>,
): Map<string, boolean> {
  const planned = new Set(plannedCommits);
  const commits = new Map<string, boolean>();
  for (const { type, data } of events) {
    const commit = data.commit;
    if (typeof commit !== "string") continue;
    const byApp =
      type === "created"
        ? proposalOrigin !== "git" && proposalOrigin !== "scenario"
        : type === "committed" && data.origin !== "git" && data.origin !== "scenario";
    if (byApp) commits.set(commit, planned.has(commit));
  }
  return commits;
}

/**
 * `mergeTree(ours, theirs)` with `.bpmn` files and the texts of documents merged whole (`isWholeFile`), or `null` when the
 * two histories are unrelated (a pushed branch). The review, the merge and the conflict check
 * pass the target head as `ours` and the proposal head as `theirs`; the refresh passes them the
 * other way round, so the proposal is `ours`, as its merge commit has it.
 */
export async function mergeOf(
  workspace: GitWorkspace,
  ours: string,
  theirs: string,
): Promise<MergeTreeResult | null> {
  try {
    return await workspace.mergeTree(ours, theirs, { wholeFile: isWholeFile });
  } catch (error) {
    if (error instanceof WorkspaceError && error.details.reason === "unrelated-histories") {
      return null;
    }
    throw error;
  }
}

export interface ReviewDependencies {
  readonly models: ModelService;
  readonly workspace: GitWorkspace;
  /** The commits the app wrote on the proposal ({@link appCommitsOf}): their renamed keys count. */
  readonly appCommits: AppCommits;
}

/**
 * The review of a proposal at `heads` (`ProposalReview`, see there for every field):
 * - open, target present, clean merge: target head → merge result (`merge`); `canMerge` when the
 *   merge result introduces no error against the target head (the ADR-0021 gate).
 * - open with conflicts (`.bpmn` changed on both sides included), or without a target or a common
 *   history: merge base → head (`head`), `canMerge` false.
 * - merged: the merge commit's first parent → the merge commit (`merged`); without a known merge
 *   commit, the stored base → head (once merged, the merge base is the head itself).
 * - declined, withdrawn: merge base (the stored base without a target) → head.
 *
 * @throws ApiProblem `proposal_head_missing` when the head commit is not in the repository (its
 * branch or archive ref and the stored head commit are gone: a partial restore)
 */
export async function reviewProposal(
  deps: ReviewDependencies,
  heads: ReviewHeads,
): Promise<ProposalReview> {
  try {
    return await reviewAt(deps, heads);
  } catch (error) {
    // Checked only on a failure, so a review costs no extra git call; any other missing object
    // stays an internal error.
    if (
      error instanceof WorkspaceError &&
      error.code === "not-found" &&
      (await deps.workspace.readCommit(heads.head)) === null
    ) {
      throw headMissing(heads.number, heads.head);
    }
    throw error;
  }
}

/**
 * 404 `proposal_head_missing`: the head `head` of proposal `number` is not in the repository (its
 * branch or archive ref and the commit are gone: a partial restore).
 */
export function headMissing(number: number, head: string): ApiProblem {
  return new ApiProblem(
    "proposal_head_missing",
    `The head ${head} of proposal #${number} is not in the repository`,
  );
}

async function reviewAt(deps: ReviewDependencies, heads: ReviewHeads): Promise<ProposalReview> {
  const { models, workspace } = deps;
  const { head, targetHead, row, status } = heads;
  const open = status === "open";
  let mergeBase: string | null = null;
  let conflicts: ReviewConflict[] = [];
  let mergeable = false;
  let comparison: Comparison | null = null;

  if (open && targetHead !== null) {
    const merge = await mergeOf(workspace, targetHead, head);
    if (merge !== null) {
      mergeBase = merge.mergeBase;
      if (merge.status === "clean") {
        mergeable = true;
        const [fromSide, toSide] = await Promise.all([
          models.readCompiled(targetHead),
          models.compileTree(merge),
        ]);
        comparison = {
          compared: "merge",
          from: targetHead,
          fromSide,
          toSide,
          renames: { from: merge.mergeBase, to: head },
        };
      } else {
        // The workspace's `MergeConflictKind` is the contract's (a type error here if it grows).
        conflicts = merge.conflicts.map(
          (conflict): ReviewConflict => ({ path: conflict.path, kind: conflict.kind }),
        );
      }
    }
  } else if (targetHead !== null) {
    mergeBase = await workspace.mergeBase(targetHead, head);
  }

  if (comparison === null && status === "merged" && row.mergeCommit !== null) {
    const mergeCommit = await workspace.readCommit(row.mergeCommit);
    const parent = mergeCommit?.parents[0];
    if (mergeCommit !== null && parent !== undefined) {
      const [fromSide, toSide] = await Promise.all([
        models.readCompiled(parent),
        models.readCompiled(mergeCommit.id),
      ]);
      comparison = {
        compared: "merged",
        from: parent,
        fromSide,
        toSide,
        renames: { from: parent, to: mergeCommit.id },
      };
    }
  }

  if (comparison === null) {
    // Once merged, the head is an ancestor of the target: the merge base is the head itself.
    const from =
      status === "merged" || mergeBase === null ? await models.resolve(row.baseCommit) : mergeBase;
    const [fromSide, toSide] = await Promise.all([
      from === null ? null : models.readCompiled(from),
      models.readCompiled(head),
    ]);
    comparison = { compared: "head", from, fromSide, toSide, renames: { from, to: head } };
  }

  const before: CompileResult | null = comparison.fromSide?.result ?? null;
  const after = comparison.toSide.result;
  const { renames } = comparison;
  const [renamedKeys, moves] = await Promise.all([
    proposalRenamedKeys(
      workspace,
      renames,
      comparison.fromSide,
      comparison.toSide,
      deps.appCommits,
    ),
    proposalMoves(workspace, renames, deps.appCommits),
  ]);
  const { files, gate } = changesBetween(
    comparison.fromSide,
    comparison.toSide,
    renamedKeys,
    moves,
  );
  // Raw proposal paths belong to the actual text commits. Git can relocate them while merging
  // a target-side rename, so the simulated merge's files cannot name this other range.
  const textFiles =
    comparison.compared === "merge"
      ? (await workspace.changedPaths(mergeBase, head))
          .filter(({ path }) => isWorkspaceFilePath(path))
          .map(
            ({ path, status }): ReviewFile => ({
              path,
              change: status === "A" ? "added" : status === "D" ? "deleted" : "modified",
            }),
          )
      : undefined;
  const beforeModel = before?.model ?? EMPTY_MODEL;
  const modelDiff = diff(beforeModel, after.model, { renamedKeys });
  const { introduced, resolved } = gate.delta;
  const addedElements = reviewAddedElements(after.model, modelDiff.added);
  return {
    number: heads.number,
    status,
    head,
    targetHead,
    mergeBase,
    stale: open && targetHead !== null && mergeBase !== targetHead,
    mergeable,
    conflicts,
    compared: comparison.compared,
    from: comparison.from,
    files,
    ...(textFiles === undefined ? {} : { textFiles }),
    diff: modelDiff,
    addedElements,
    diagnostics: { introduced: [...introduced], resolved: [...resolved] },
    ...previewNames(
      beforeModel,
      after.model,
      elementChanges(modelDiff),
      [...introduced, ...resolved],
      // The renamed elements' old keys, which the diff names in its `key` changes only.
      [
        ...addedElementReferences(after.model, addedElements),
        ...(Object.keys(renamedKeys) as ElementKey[]),
      ],
    ),
    canMerge: open && comparison.compared === "merge" && gate.passes,
  };
}
