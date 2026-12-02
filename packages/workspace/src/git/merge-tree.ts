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
  for (index += 1; index < fields.length; ) {
    const count = Number(fields[index]);
    if (!Number.isInteger(count) || count < 1 || index + count + 2 >= fields.length) break;
    const paths = fields.slice(index + 1, index + 1 + count);
    const type = fields[index + 1 + count] as string;
    for (const path of paths) types.set(path, [...(types.get(path) ?? []), type]);
    index += count + 3;
  }

  const conflicts = [...stages].map(([path, sides]) => ({
    path,
    kind: conflictKind(sides, types.get(path) ?? []),
    stages: sides,
  }));
  return { tree, conflicts: conflicts.sort((a, b) => comparePaths(a.path, b.path)) };
}

function conflictKind(
  sides: { base?: MergeStage; ours?: MergeStage; theirs?: MergeStage },
  types: readonly string[],
): MergeConflictKind {
  if (types.includes("CONFLICT (file/directory)")) return "file-directory";
  if (types.some((type) => type.startsWith("CONFLICT (rename"))) return "rename";
  if (types.includes("CONFLICT (distinct types)")) return "other";
  const { base, ours, theirs } = sides;
  if (base && ours && theirs) return "content";
  if (!base && ours && theirs) return "add-add";
  if (base && (ours === undefined) !== (theirs === undefined)) return "modify-delete";
  return "other";
}

/**
 * `conflicts` plus a conflict for each `wholeFile` path that both sides changed since the merge
 * base to different versions (ADR-0025: a `.bpmn` is never merged line by line), sorted by path.
 * `oursChanges`/`theirsChanges` are each side's `diff-tree --no-renames` against the merge base.
 * Paths git already reports keep git's entry.
 */
export function withWholeFileConflicts(
  conflicts: readonly MergeConflict[],
  oursChanges: readonly DiffTreeEntry[],
  theirsChanges: readonly DiffTreeEntry[],
  wholeFile: (path: string) => boolean,
): MergeConflict[] {
  const reported = new Set(conflicts.map((conflict) => conflict.path));
  const theirsByPath = new Map(theirsChanges.map((change) => [change.path, change]));
  const added: MergeConflict[] = [];
  for (const ours of oursChanges) {
    const theirs = theirsByPath.get(ours.path);
    if (theirs === undefined || reported.has(ours.path) || !wholeFile(ours.path)) continue;
    // Both sides made the same change (or both deleted the file): nothing to choose.
    if (sameStage(ours.to, theirs.to)) continue;
    const stages = {
      ...(ours.from ? { base: ours.from } : {}),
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
