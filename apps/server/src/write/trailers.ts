import type { Origin } from "@c4visual/api-contract";
import { type MovedPaths, RENAMED_KEY_TRAILER, type RenamedKeys } from "@c4visual/model";

// The renamed-key trailer and its reading (`renamedKeysOf`) live in `@c4visual/model`, so the
// CLI's `diff` reads them as the server does.
export { RENAMED_KEY_TRAILER };

/** Trailer names of the commits the app writes (ADR-0021; `C4visual-Proposal` with ADR-0023). */
export const ORIGIN_TRAILER = "C4visual-Origin";
/**
 * `C4visual-Moved-Path: <from> -> <to>` per move a client recorded for a save (`movedPaths`): the
 * review's and the merge's gate compose them over a proposal's range ({@link recordedMovesOf}).
 */
export const MOVED_PATH_TRAILER = "C4visual-Moved-Path";
/**
 * `C4visual-Proposal: <n>` on the merge commit of proposal `<n>` (ADR-0023). The proposal service
 * skips numbers a target history already carries, and the startup reconcile marks a proposal
 * merged by it.
 */
export const PROPOSAL_TRAILER = "C4visual-Proposal";
/** Lookup hints only; SQL intent and exact Git content are the recovery authority. */
export const INTERVIEW_TRAILER = "C4visual-Interview";
export const INTERVIEW_ATTEMPT_TRAILER = "C4visual-Interview-Attempt";

export interface CommitTrailers {
  readonly interview?: { readonly id: string; readonly attemptId: string };
  readonly origin: Origin;
  readonly renamedKeys?: RenamedKeys | undefined;
  /** The moves the client recorded for the save (`movedPaths`, checked by `compileOverlay`). */
  readonly movedPaths?: MovedPaths | undefined;
  /** The merged proposal's number: `C4visual-Proposal: <n>` (merge commits only, ADR-0023). */
  readonly proposal?: number | undefined;
}

/** Characters that would end a trailer value or break git's trailer parsing. */
const LINE_BREAK = /[\r\n]/;

/** The separator of a `C4visual-Renamed-Key` and a `C4visual-Moved-Path` value. */
const ARROW = " -> ";

/** What a `<from> -> <to>` trailer value says; `undefined` for a malformed one. A path may hold spaces, but no second arrow. */
export function arrowOf(value: string): readonly [from: string, to: string] | undefined {
  const [from, to, ...more] = value.split(ARROW);
  return from && to && more.length === 0 ? [from, to] : undefined;
}

/**
 * A line git reads as the end of a commit message (its "scissors" line: the comment character,
 * a space, then `------------------------ >8 ------------------------`): git's trailer parser,
 * which `%(trailers)` uses, ignores everything from it on. Matched whatever comes before the
 * space, so a configured comment character is covered too; a line that starts with whitespace
 * never is one.
 */
const CUT_LINE = /^(?=\S).* -{24} >8 -{24}$/gm;

function sortedPairs(pairs: Readonly<Record<string, string>>): [string, string][] {
  return Object.entries(pairs).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * `message` with the app's trailers in git trailer format, in their own last paragraph:
 * `C4visual-Origin: <origin>`, then `C4visual-Proposal: <n>` for a merged proposal, then
 * `C4visual-Renamed-Key: <from> -> <to>` per renamed key, sorted by the key before, then
 * `C4visual-Moved-Path: <from> -> <to>` per recorded move, sorted by the path before. A
 * move whose path contains ` -> ` is left out, as its value could not be split again (it then
 * pairs by identical content only, as a push's move does). Trailing blank lines of `message` are
 * dropped first, then a line of it that git would read as the end of the message (a cut line,
 * {@link CUT_LINE}) is indented by one space: otherwise git would read the paragraph before it
 * as the commit's trailers and never the app's.
 *
 * @throws Error if a renamed key or a moved path contains a line break (keys and checked paths
 * never do), or the proposal number is no positive integer.
 */
export function withTrailers(message: string, trailers: CommitTrailers): string {
  const lines = [`${ORIGIN_TRAILER}: ${trailers.origin}`];
  if (trailers.proposal !== undefined) {
    if (!Number.isSafeInteger(trailers.proposal) || trailers.proposal < 1) {
      throw new Error("A proposal number is a positive integer");
    }
    lines.push(`${PROPOSAL_TRAILER}: ${trailers.proposal}`);
  }
  if (trailers.interview !== undefined) {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuid.test(trailers.interview.id) || !uuid.test(trailers.interview.attemptId))
      throw new Error("Interview lookup trailers require UUIDs");
    lines.push(
      `${INTERVIEW_TRAILER}: ${trailers.interview.id}`,
      `${INTERVIEW_ATTEMPT_TRAILER}: ${trailers.interview.attemptId}`,
    );
  }
  for (const [from, to] of sortedPairs(trailers.renamedKeys ?? {})) {
    if (LINE_BREAK.test(from) || LINE_BREAK.test(to)) {
      throw new Error("A renamed key contains a line break");
    }
    lines.push(`${RENAMED_KEY_TRAILER}: ${from} -> ${to}`);
  }
  for (const [from, to] of sortedPairs(trailers.movedPaths ?? {})) {
    if (LINE_BREAK.test(from) || LINE_BREAK.test(to)) {
      throw new Error("A moved path contains a line break");
    }
    if (from.includes(ARROW) || to.includes(ARROW)) continue;
    lines.push(`${MOVED_PATH_TRAILER}: ${from}${ARROW}${to}`);
  }
  const body = message.replace(/\s+$/, "").replace(CUT_LINE, " $&");
  return `${body}\n\n${lines.join("\n")}\n`;
}

/** One commit's `C4visual-Moved-Path` values for {@link recordedMovesOf}, in message order. */
export interface MoveCommit {
  readonly values: readonly string[];
}

/**
 * The moves of `commits` (oldest first) undone: the commits newest first, each value `from -> to`
 * as `to -> from` (a malformed value kept as it is; {@link recordedMovesOf} leaves it out). Put
 * before the commits of a second run from the same start, {@link recordedMovesOf} composes the
 * moves from the end of `commits` to the end of that run: the scenario compare's `direct` mode
 * between diverged refs (`mergeBase..base` undone, then `mergeBase..head`).
 */
export function undoneMoves(commits: readonly MoveCommit[]): MoveCommit[] {
  return [...commits].reverse().map(({ values }) => ({
    values: values.map((value) => {
      const parts = value.split(ARROW);
      return parts.length === 2 ? `${parts[1]}${ARROW}${parts[0]}` : value;
    }),
  }));
}

/**
 * The moves a run of commits recorded (`C4visual-Moved-Path` trailers of the app's commits,
 * `GitWorkspace.trailersBetween`, oldest first), composed and checked against the two file
 * sets the gate compares, `before` and `after`, as `renamedKeysOf` (`@c4visual/model`) does for
 * keys. One commit's moves happen at once; the next commit's apply to the paths the earlier ones
 * produced, so `a -> b` then `b -> c` is `a -> c`, and a file moved back is left out. A move of a
 * path
 * `before` lacks, or of one an earlier commit moved away (a file created meanwhile is no move of
 * the input), is left out, as is a malformed value (not exactly one ` -> `; the app never writes
 * one).
 *
 * A trailer is no proof of a move: a client named it. So a composed `from -> to` counts
 * only when the range moved it, by the rule of every save (`movedPathsProblem`): `from` in
 * `before` and not in `after` (deleted), `to` in `after` and not in `before` (created; a file
 * that exists on both sides is edited, never the target of a move). Pairs that share a `to` are
 * all left out (none of them is the move onto `to`). Sorted by the path before. Merge the result
 * with `movedPathsOf` through `withMovedPaths` (`changesBetween`).
 */
export function recordedMovesOf(
  commits: readonly MoveCommit[],
  before: { has(path: string): boolean },
  after: { has(path: string): boolean },
): MovedPaths {
  /** Path before → path after. */
  const composed = new Map<string, string>();
  for (const { values } of commits) {
    const step = new Map<string, string>();
    for (const value of values) {
      const arrow = arrowOf(value);
      if (arrow !== undefined) step.set(...arrow);
    }
    if (step.size === 0) continue;
    const produced = new Set(composed.values());
    for (const [from, current] of composed) {
      const to = step.get(current);
      if (to !== undefined) composed.set(from, to);
    }
    for (const [from, to] of step) {
      if (before.has(from) && !composed.has(from) && !produced.has(from)) composed.set(from, to);
    }
  }
  const moves = [...composed].filter(
    ([from, to]) => from !== to && !after.has(from) && after.has(to) && !before.has(to),
  );
  const targets = new Map<string, number>();
  for (const [, to] of moves) targets.set(to, (targets.get(to) ?? 0) + 1);
  const unique = moves.filter(([, to]) => targets.get(to) === 1);
  return Object.fromEntries(unique.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
