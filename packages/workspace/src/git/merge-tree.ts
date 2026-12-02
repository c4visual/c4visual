import { WorkspaceError } from "../errors";
import { comparePaths } from "../file-set";
import type { DiffTreeEntry } from "./objects";
import { isObjectId } from "./refs";
import type { MergeConflict, MergeConflictKind, MergeStage } from "./types";

/** What `git merge-tree --write-tree -z` printed: the merged tree and the conflicted paths. */
export interface ParsedMergeTree {
  readonly tree: string;
  /** Sorted by path; empty for a clean merge. */
  readonly conflicts: MergeConflict[];
  /**
   * The paths a `CONFLICT` message names when none of them has stages, sorted: a conflict
   * without a conflicted file, such as git's directory rename conflicts (a split names only the
   * directory). `withUnstagedConflicts` maps them to the files they concern.
   */
  readonly unstaged: string[];
}

function unexpected(detail: string): WorkspaceError {
  return new WorkspaceError("git-failed", `Unexpected merge-tree output: ${detail}`, {
    command: "merge-tree",
  });
}

const STAGE_NAMES = { "1": "base", "2": "ours", "3": "theirs" } as const;

/**
 * Parses `git merge-tree --write-tree -z` output (git ≥ 2.38):
 *
 * - `<tree>\0`, then for a conflicted merge
 * - the conflicted file info, `<mode> <oid> <stage>\t<path>\0` per stage, ended by an empty record,
 * - the informational messages, each `<count>\0<path>\0…<type>\0<message>\0`.
 *
 * Conflicts are the paths with stages. The conflict type of the messages that name a path
 * (`CONFLICT (file/directory)`, `CONFLICT (rename/delete)`, …) refines the kind the stages imply.
 * A `CONFLICT` message none of whose paths has stages (git's directory rename conflicts:
 * `CONFLICT(directory rename unclear split)`, `CONFLICT(directory rename collision)`, …) puts its
 * paths into `unstaged`: git exits 1 for it although no file has stages.
 */
export function parseMergeTree(output: Buffer): ParsedMergeTree {
  const fields = output.toString("utf8").split("\0");
  const tree = fields[0] ?? "";
  if (!isObjectId(tree)) throw unexpected(`tree ${JSON.stringify(tree)}`);

  const stages = new Map<string, { base?: MergeStage; ours?: MergeStage; theirs?: MergeStage }>();
  let index = 1;
  for (; index < fields.length; index++) {
    const record = fields[index] as string;
    if (record === "") break;
    const tab = record.indexOf("\t");
    const [mode = "", oid = "", stage = ""] = record.slice(0, tab).split(" ");
    const side = STAGE_NAMES[stage as keyof typeof STAGE_NAMES];
    if (tab === -1 || side === undefined || !isObjectId(oid)) {
      throw unexpected(`record ${JSON.stringify(record)}`);
    }
    const path = record.slice(tab + 1);
    const entry = stages.get(path) ?? {};
    entry[side] = { mode, oid };
    stages.set(path, entry);
  }

  // Informational messages: the conflict types per path. Unknown or truncated records are ignored;
  // the stages above are authoritative for which paths conflict.
  const types = new Map<string, string[]>();
  const unstaged = new Set<string>();
  for (index += 1; index < fields.length; ) {
    const count = Number(fields[index]);
    if (!Number.isInteger(count) || count < 1 || index + count + 2 >= fields.length) break;
    const paths = fields.slice(index + 1, index + 1 + count);
    const type = fields[index + 1 + count] as string;
    for (const path of paths) types.set(path, [...(types.get(path) ?? []), type]);
    if (type.startsWith("CONFLICT") && !paths.some((path) => stages.has(path))) {
      for (const path of paths) unstaged.add(path);
    }
    index += count + 3;
  }

  const conflicts = [...stages].map(([path, sides]) => ({
    path,
    kind: conflictKind(sides, types.get(path) ?? []),
    stages: sides,
  }));
  return {
    tree,
    conflicts: conflicts.sort((a, b) => comparePaths(a.path, b.path)),
    unstaged: [...unstaged].sort(comparePaths),
  };
}

/** git's directory rename conflict types, e.g. `CONFLICT(directory rename unclear split)`. */
function isDirectoryRename(type: string): boolean {
  return type.startsWith("CONFLICT") && type.includes("directory rename");
}

/** The paths of `paths` that are one of `named` or lie below one, sorted. */
export function pathsBelow(named: readonly string[], paths: Iterable<string>): string[] {
  const below = (path: string) =>
    named.some((name) => path === name || path.startsWith(`${name}/`));
  return [...new Set(paths)].filter(below).sort(comparePaths);
}

/**
 * `conflicts` plus a `rename` conflict for each file a stage-less `CONFLICT` message concerns
 * (`ParsedMergeTree.unstaged`, git's directory rename conflicts): every path at or below a named
 * path that a side changed since the merge base and that the merged tree holds (`merged`, its
 * entries at those paths). git leaves such a file where its side put it, not renamed. The stages
 * are the three commits' versions at the path; taking the side without one deletes the file.
 * Paths that already conflict keep their entry. Sorted by path.
 */
export function withUnstagedConflicts(
  conflicts: readonly MergeConflict[],
  unstaged: readonly string[],
  oursChanges: readonly DiffTreeEntry[],
  theirsChanges: readonly DiffTreeEntry[],
  merged: ReadonlyMap<string, MergeStage>,
): MergeConflict[] {
  const reported = new Set(conflicts.map((conflict) => conflict.path));
  const oursByPath = new Map(oursChanges.map((change) => [change.path, change]));
  const theirsByPath = new Map(theirsChanges.map((change) => [change.path, change]));
  const added: MergeConflict[] = [];
  for (const path of pathsBelow(unstaged, [...oursByPath.keys(), ...theirsByPath.keys()])) {
    if (reported.has(path) || !merged.has(path)) continue;
    const ours = oursByPath.get(path);
    const theirs = theirsByPath.get(path);
    const base = (ours ?? theirs)?.from;
    const oursStage = ours ? ours.to : base;
    const theirsStage = theirs ? theirs.to : base;
    added.push({
      path,
      kind: "rename",
      stages: {
        ...(base ? { base } : {}),
        ...(oursStage ? { ours: oursStage } : {}),
        ...(theirsStage ? { theirs: theirsStage } : {}),
      },
    });
  }
  return [...conflicts, ...added].sort((a, b) => comparePaths(a.path, b.path));
}

function conflictKind(
  sides: { base?: MergeStage; ours?: MergeStage; theirs?: MergeStage },
  types: readonly string[],
): MergeConflictKind {
  if (types.includes("CONFLICT (file/directory)")) return "file-directory";
  if (types.some((type) => type.startsWith("CONFLICT (rename") || isDirectoryRename(type))) {
    return "rename";
  }
  if (types.includes("CONFLICT (distinct types)")) return "other";
  const { base, ours, theirs } = sides;
  if (base && ours && theirs) return "content";
  if (!base && ours && theirs) return "add-add";
  if (base && (ours === undefined) !== (theirs === undefined)) return "modify-delete";
  return "other";
}

/** A file one side moved since the merge base (`diff-tree -M`): from `from` to `to`. */
export interface RenamedPath {
  readonly from: string;
  readonly to: string;
}

/**
 * Parses `git diff-tree -r -z -M --diff-filter=R <a> <b>` output: each record is
 * `:<mode> <mode> <oid> <oid> R<score>\0<from>\0<to>\0`. Sorted by `to`.
 */
export function parseRenames(output: Buffer): RenamedPath[] {
  const fields = output.toString("utf8").split("\0");
  const renames: RenamedPath[] = [];
  for (let index = 0; index + 1 < fields.length; ) {
    const meta = fields[index] as string;
    const letter = meta.split(" ")[4]?.slice(0, 1);
    if (!meta.startsWith(":") || letter === undefined || letter === "") {
      throw new WorkspaceError(
        "git-failed",
        `Unexpected diff-tree record ${JSON.stringify(meta)}`,
        {
          command: "diff-tree",
        },
      );
    }
    if (letter === "R" || letter === "C") {
      const from = fields[index + 1] as string;
      const to = fields[index + 2];
      if (to === undefined) {
        throw new WorkspaceError("git-failed", "Truncated diff-tree rename record", {
          command: "diff-tree",
        });
      }
      if (letter === "R") renames.push({ from, to });
      index += 3;
    } else {
      index += 2;
    }
  }
  return renames.sort((a, b) => comparePaths(a.to, b.to));
}

/**
 * Whether the side with `changes` may have moved a file that the other side (`otherChanges`)
 * changed in place or moved to the same path, so that git merged both into the moved file: a
 * path the side deleted and the other side changed to a version, that git does not report
 * (`conflicts`), while the side adds a `wholeFile` path or the path is one; or a `wholeFile` path
 * both sides added, to different versions, that git does not report. Only then does `mergeTree`
 * ask git for the side's renames.
 */
export function mayMoveWholeFile(
  changes: readonly DiffTreeEntry[],
  otherChanges: readonly DiffTreeEntry[],
  conflicts: readonly MergeConflict[],
  wholeFile: (path: string) => boolean,
): boolean {
  const reported = new Set(conflicts.map((conflict) => conflict.path));
  const otherByPath = new Map(otherChanges.map((change) => [change.path, change]));
  const addsWholeFile = changes.some(
    (change) => !change.from && change.to && wholeFile(change.path),
  );
  return changes.some((change) => {
    const other = otherByPath.get(change.path);
    if (other?.to === undefined || reported.has(change.path)) return false;
    if (change.from === undefined) {
      return other.from === undefined && wholeFile(change.path) && !sameStage(change.to, other.to);
    }
    return change.to === undefined && (addsWholeFile || wholeFile(change.path));
  });
}

/**
 * `conflicts` plus a conflict for each `wholeFile` path that both sides changed since the merge
 * base to different versions (ADR-0025: a `.bpmn` is never merged line by line), sorted by path.
 * `oursChanges`/`theirsChanges` are each side's `diff-tree --no-renames` against the merge base,
 * `renames` each side's moved files (`diff-tree -M`; only needed where `mayMoveWholeFile`).
 * Paths git already reports keep git's entry.
 *
 * A file one side moved (and changed) while the other side changed it in place is merged by git
 * into the moved path. For a `wholeFile` path that is a `rename` conflict at the moved path when
 * both sides changed the content (stages: the merge base's and the in-place side's version of the
 * old path, the moving side's of the new one), and nothing to choose when only one side did (git
 * keeps that side's version); the old path is no conflict either way, the move stands.
 *
 * A file both sides moved to the same path is compared with the merge base's version of its old
 * path: when only one side changed the content, git keeps that version and nothing is to choose;
 * when both did, it is a `content` conflict with that base.
 */
export function withWholeFileConflicts(
  conflicts: readonly MergeConflict[],
  oursChanges: readonly DiffTreeEntry[],
  theirsChanges: readonly DiffTreeEntry[],
  wholeFile: (path: string) => boolean,
  renames: { readonly ours: readonly RenamedPath[]; readonly theirs: readonly RenamedPath[] } = {
    ours: [],
    theirs: [],
  },
): MergeConflict[] {
  const reported = new Set(conflicts.map((conflict) => conflict.path));
  const oursByPath = new Map(oursChanges.map((change) => [change.path, change]));
  const theirsByPath = new Map(theirsChanges.map((change) => [change.path, change]));
  const added: MergeConflict[] = [];
  const moved = new Set<string>();
  const sides = [
    { side: "ours", other: "theirs", own: oursByPath, others: theirsByPath, moves: renames.ours },
    { side: "theirs", other: "ours", own: theirsByPath, others: oursByPath, moves: renames.theirs },
  ] as const;
  for (const { side, other, own, others, moves } of sides) {
    for (const { from, to } of moves) {
      if (!wholeFile(from) && !wholeFile(to)) continue;
      // git reports the old path itself when it did not pair the move (modify/delete).
      if (reported.has(from) || moved.has(from)) continue;
      const source = own.get(from);
      const target = own.get(to);
      const inPlace = others.get(from);
      // The move is a delete plus an add on this side; the other side changed the old path to a
      // version and left the new path alone.
      if (source?.from === undefined || source.to !== undefined) continue;
      if (target?.to === undefined || target.from !== undefined) continue;
      if (inPlace?.to === undefined || others.has(to)) continue;
      moved.add(from);
      // git's own conflict at the new path (overlapping changes) stands.
      if (reported.has(to)) continue;
      // Only one side changed the content (or both the same way): git kept that version.
      if (sameStage(target.to, source.from) || sameStage(target.to, inPlace.to)) continue;
      added.push({
        path: to,
        kind: "rename",
        stages: { base: source.from, [side]: target.to, [other]: inPlace.to },
      });
    }
  }
  // The merge base's version of a path a side added by moving a file there.
  const movedFrom = (
    own: Map<string, DiffTreeEntry>,
    moves: readonly RenamedPath[],
    path: string,
  ) => own.get(moves.find((move) => move.to === path)?.from ?? "")?.from;
  for (const ours of oursChanges) {
    const theirs = theirsByPath.get(ours.path);
    if (theirs === undefined || reported.has(ours.path) || !wholeFile(ours.path)) continue;
    if (moved.has(ours.path)) continue;
    // Both sides made the same change (or both deleted the file): nothing to choose.
    if (sameStage(ours.to, theirs.to)) continue;
    let base = ours.from;
    if (base === undefined && theirs.from === undefined) {
      // Both sides added the path: when both moved the same file there, its old version is the
      // base, and a side that left the content as it was takes the other side's version.
      const oursFrom = movedFrom(oursByPath, renames.ours, ours.path);
      const theirsFrom = movedFrom(theirsByPath, renames.theirs, ours.path);
      if (oursFrom !== undefined && sameStage(oursFrom, theirsFrom)) {
        if (sameStage(ours.to, oursFrom) || sameStage(theirs.to, oursFrom)) continue;
        base = oursFrom;
      }
    }
    const stages = {
      ...(base ? { base } : {}),
      ...(ours.to ? { ours: ours.to } : {}),
      ...(theirs.to ? { theirs: theirs.to } : {}),
    };
    added.push({ path: ours.path, kind: conflictKind(stages, []), stages });
  }
  return [...conflicts, ...added].sort((a, b) => comparePaths(a.path, b.path));
}

function sameStage(a: MergeStage | undefined, b: MergeStage | undefined): boolean {
  return a?.mode === b?.mode && a?.oid === b?.oid;
}
