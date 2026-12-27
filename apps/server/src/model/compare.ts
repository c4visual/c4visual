import { type CompareQuery, type CompareResponse, diffChangeCount } from "@c4visual/api-contract";
import {
  type CompanyModel,
  composeRenames,
  diff,
  type ElementKey,
  type RenameCommit,
  type RenamedKeys,
  renamedKeysOf,
} from "@c4visual/model";
import type { GitWorkspace } from "@c4visual/workspace";
import { ApiProblem } from "../errors.ts";
import { type AppCommits, changesBetween } from "../proposals/review.ts";
import {
  MOVED_PATH_TRAILER,
  type MoveCommit,
  RENAMED_KEY_TRAILER,
  undoneMoves,
} from "../write/trailers.ts";
import { collectDiagramPairs } from "./compare-diagrams.ts";
import type { CompiledFiles, ModelService } from "./model-service.ts";
import { elementChanges, previewNames } from "./preview-names.ts";

// Comparing two refs: the semantic diff of any two refs from their
// cached compiles, for the scenario diff view and its "Vergleichen mit" picker.

export interface CompareDependencies {
  readonly models: ModelService;
  readonly workspace: () => Promise<GitWorkspace>;
  /**
   * The commits among `commits` the app wrote (`true`: planned from edit operations), whose
   * `C4visual-Renamed-Key` and `C4visual-Moved-Path` trailers count; any other commit (a push)
   * carries no renamed keys and records no moves, whatever its message says (ADR-0021,
   * ADR-0024). In the app: the content writes `app_commits` records, planned for a form
   * or review-queue save onto `main` or a scenario and for the proposals' operation
   * batches (routes/compare.ts).
   */
  readonly appCommits: (commits: readonly string[]) => Promise<AppCommits>;
}

/**
 * `GET /api/v1/compare` (`CompareResponse`, see there for every field):
 * - `fork`: the merge base of `base` and `head` → `head`, as the proposal review compares an
 *   unmergeable proposal. 422 `unrelated_histories` without a merge base.
 * - `direct`: `base` → `head` as given.
 *
 * Both sides come from the compile cache by commit (`ModelService.readCompiled`), so a repeated
 * call compiles nothing. The diff, the findings delta (the ADR-0021 gate's) and the names take
 * the renamed keys between the two ({@link comparedRenames}), so a rename is one changed element;
 * the delta also maps the moves the app recorded between the two ({@link comparedMoves}), so a
 * moved and edited file keeps its inherited findings inherited, as in the proposal review.
 * `baseCommitsSinceFork` counts `mergeBase..base` in both modes; `fromCommittedAt` is the
 * committer date of `from` (the branch point's in `fork` mode).
 *
 * @throws ApiProblem `ref_not_found` (`details.ref`) when `base` or `head` does not exist
 */
export async function compareRefModels(
  deps: CompareDependencies,
  query: CompareQuery,
): Promise<CompareResponse> {
  const { models } = deps;
  const compared = await comparedRefs(deps, query);
  const { baseCommit, headCommit, mergeBase, from, fromSide, toSide } = compared;
  const { baseCommitsSinceFork, fromCommittedAt, trailers, renamedKeys } = compared;
  const { gate } = changesBetween(fromSide, toSide, renamedKeys, comparedMoves(trailers));
  const before = fromSide.result.model;
  const after = toSide.result.model;
  const modelDiff = diff(before, after, { renamedKeys });
  const diagrams = await models.compareDiagrams(collectDiagramPairs(fromSide, toSide, renamedKeys));
  const changedKeys = new Set(
    [...modelDiff.added, ...modelDiff.removed, ...modelDiff.changed].map((entry) => entry.key),
  );
  const changeCount =
    diffChangeCount(modelDiff) + diagrams.filter((entry) => !changedKeys.has(entry.process)).length;
  const { introduced, resolved } = gate.delta;
  return {
    mode: query.mode,
    base: { ref: query.base, commit: baseCommit },
    head: { ref: query.head, commit: headCommit },
    mergeBase,
    from,
    fromCommittedAt,
    diff: modelDiff,
    diagrams,
    changeCount,
    diagnosticsDelta: { introduced: [...introduced], resolved: [...resolved] },
    baseCommitsSinceFork,
    ...previewNames(
      before,
      after,
      elementChanges(modelDiff),
      [...introduced, ...resolved],
      // The renamed elements' old keys, which the diff names in its `key` changes only.
      [...Object.keys(renamedKeys), ...diagrams.map((entry) => entry.process)] as ElementKey[],
    ),
  };
}

/** The two versions a comparison is about, compiled, with what the app renamed and moved between them. */
export interface ComparedRefs extends ComparedSides {
  readonly baseCommit: string;
  readonly headCommit: string;
  readonly baseCommitsSinceFork: number | null;
  readonly fromCommittedAt: string;
  readonly trailers: ComparedTrailers;
  readonly renamedKeys: RenamedKeys;
}

/**
 * Which two versions `query` compares ({@link compareRefModels} says how), shared with the list of the documents a change
 * touches (`documents/affected.ts`).
 *
 * @throws ApiProblem `ref_not_found`, `unrelated_histories`
 */
export async function comparedRefs(
  deps: CompareDependencies,
  query: CompareQuery,
): Promise<ComparedRefs> {
  const { models } = deps;
  const [baseCommit, headCommit] = await Promise.all([
    models.resolve(query.base),
    models.resolve(query.head),
  ]);
  if (baseCommit === null) throw refNotFound(query.base);
  if (headCommit === null) throw refNotFound(query.head);
  const workspace = await deps.workspace();
  const mergeBase = await workspace.mergeBase(baseCommit, headCommit);
  if (query.mode === "fork" && mergeBase === null) {
    throw new ApiProblem(
      "unrelated_histories",
      `${query.base} and ${query.head} share no history; compare them directly`,
      { base: query.base, head: query.head },
    );
  }
  const from = query.mode === "fork" && mergeBase !== null ? mergeBase : baseCommit;
  const [fromSide, toSide, baseCommitsSinceFork, fromCommit] = await Promise.all([
    models.readCompiled(from),
    models.readCompiled(headCommit),
    mergeBase === null ? null : workspace.commitCount(mergeBase, baseCommit),
    workspace.readCommit(from),
  ]);
  if (fromCommit === null) throw new Error(`commit ${from} of the comparison is missing`);
  const sides = { mergeBase, from, to: headCommit, fromSide, toSide };
  const trailers = await trailersOf(deps, workspace, sides);
  const renamedKeys = await comparedRenames(deps, sides, trailers);
  return {
    ...sides,
    baseCommit,
    headCommit,
    baseCommitsSinceFork,
    fromCommittedAt: fromCommit.committer.date,
    trailers,
    renamedKeys,
  };
}

/** What the app renamed from the commit `from` to its descendant `to`, whose models are given. */
export async function renamesSince(
  deps: Pick<CompareDependencies, "workspace" | "appCommits">,
  from: { readonly commit: string; readonly model: CompanyModel },
  to: { readonly commit: string; readonly model: CompanyModel },
): Promise<RenamedKeys> {
  const { renames } = await trailersOf(deps, await deps.workspace(), {
    mergeBase: from.commit,
    from: from.commit,
    to: to.commit,
  });
  return renamedKeysOf(renames.towardTo, from.model, to.model);
}

function refNotFound(ref: string): ApiProblem {
  return new ApiProblem("ref_not_found", `No ref or commit ${ref}`, { ref });
}

/** The two compiles a comparison diffs and where they sit in the history. */
interface ComparedSides {
  /** `null`: unrelated histories. */
  readonly mergeBase: string | null;
  readonly from: string;
  readonly to: string;
  readonly fromSide: CompiledFiles;
  readonly toSide: CompiledFiles;
}

/** One trailer of the commits the app wrote, on each side from the merge base, oldest first. */
interface SideTrailers<T> {
  /** `mergeBase..to`. */
  readonly towardTo: readonly T[];
  /** `mergeBase..from`. */
  readonly towardFrom: readonly T[];
}

/** The app's renamed keys and recorded moves between the merge base and each compared side. */
interface ComparedTrailers {
  readonly renames: SideTrailers<RenameCommit>;
  readonly moves: SideTrailers<MoveCommit>;
}

const NO_TRAILERS: ComparedTrailers = {
  renames: { towardTo: [], towardFrom: [] },
  moves: { towardTo: [], towardFrom: [] },
};

/**
 * The `C4visual-Renamed-Key` and `C4visual-Moved-Path` trailers of `mergeBase..to` and
 * `mergeBase..from` (`trailersBetween`, oldest first) on the commits the app wrote
 * ({@link CompareDependencies.appCommits}, one lookup for both keys): a pushed commit's trailers
 * are the client's (ADR-0021, ADR-0024). None without a common history or when `from` is `to`.
 * Four `git log` at most.
 */
async function trailersOf(
  deps: Pick<CompareDependencies, "appCommits">,
  workspace: GitWorkspace,
  sides: Pick<ComparedSides, "mergeBase" | "from" | "to">,
): Promise<ComparedTrailers> {
  const { mergeBase, from, to } = sides;
  if (mergeBase === null || from === to) return NO_TRAILERS;
  const between = (end: string, key: string) =>
    mergeBase === end ? Promise.resolve([]) : workspace.trailersBetween(mergeBase, end, key);
  const [renamesTo, renamesFrom, movesTo, movesFrom] = await Promise.all([
    between(to, RENAMED_KEY_TRAILER),
    between(from, RENAMED_KEY_TRAILER),
    between(to, MOVED_PATH_TRAILER),
    between(from, MOVED_PATH_TRAILER),
  ]);
  const all = [...renamesTo, ...renamesFrom, ...movesTo, ...movesFrom];
  if (all.length === 0) return NO_TRAILERS;
  const appCommits = await deps.appCommits([...new Set(all.map((entry) => entry.commit))]);
  const ofApp = (entries: typeof all): RenameCommit[] =>
    entries.flatMap(({ commit, values }) => {
      const planned = appCommits.get(commit);
      return planned === undefined ? [] : [{ values, planned }];
    });
  const movesOfApp = (entries: typeof all): MoveCommit[] =>
    entries.filter(({ commit }) => appCommits.has(commit)).map(({ values }) => ({ values }));
  return {
    renames: { towardTo: ofApp(renamesTo), towardFrom: ofApp(renamesFrom) },
    moves: { towardTo: movesOfApp(movesTo), towardFrom: movesOfApp(movesFrom) },
  };
}

/**
 * The moves the app recorded from `from` to `to`, for `changesBetween`, which composes
 * and checks them against the two compiles' files (`recordedMovesOf`, the proposal review's rule)
 * and merges them with the pairs of identical content (`withMovedPaths`): the moves of
 * `mergeBase..from` undone (`undoneMoves`; none when `from` is the merge base, as in `fork` mode),
 * then those of `mergeBase..to`.
 */
function comparedMoves({ moves }: ComparedTrailers): MoveCommit[] {
  return [...undoneMoves(moves.towardFrom), ...moves.towardTo];
}

/**
 * The keys renamed from `from` to `to`: the `C4visual-Renamed-Key` trailers of the commits the
 * app wrote ({@link trailersOf}), composed and checked by `renamedKeysOf` (the proposal review's
 * rule), each side from the merge base:
 * - `from` is the merge base (`fork` mode, or `direct` onto a descendant): the renames of
 *   `mergeBase..to`.
 * - otherwise (`direct` between diverged refs, or onto an ancestor): the renames of
 *   `mergeBase..from` undone, then those of `mergeBase..to` applied. A key renamed on both sides
 *   maps from its `from` key to its `to` key; one renamed back is left out. Only the pairs that
 *   apply as `diff` applies them count (the old key in `from`, the new key in `to` only).
 *
 * None without a common history or when `from` is `to`. The merge base's compile (from the
 * cache) only when `from` is not the merge base and the app renamed something on either side.
 */
async function comparedRenames(
  deps: CompareDependencies,
  sides: ComparedSides,
  { renames }: ComparedTrailers,
): Promise<RenamedKeys> {
  const { mergeBase, from, to, fromSide, toSide } = sides;
  const { towardTo: toCommits, towardFrom: fromCommits } = renames;
  if (mergeBase === null || (toCommits.length === 0 && fromCommits.length === 0)) return {};
  if (mergeBase === from) {
    return renamedKeysOf(toCommits, fromSide.result.model, toSide.result.model);
  }
  const base = mergeBase === to ? toSide : await deps.models.readCompiled(mergeBase);
  const forward = renamedKeysOf(toCommits, base.result.model, toSide.result.model);
  const backward = renamedKeysOf(fromCommits, base.result.model, fromSide.result.model);
  return composeRenames(
    backward,
    forward,
    fromSide.result.model,
    toSide.result.model,
    base.result.model,
  );
}
