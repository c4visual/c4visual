import { isUtf8 } from "node:buffer";
import { WorkspaceError } from "../errors";
import { comparePaths } from "../file-set";
import type { ListedEntry } from "./objects";

export interface TreeEntry {
  readonly mode: string;
  readonly type: string;
  readonly oid: string;
  /**
   * The entry's name as bytes, only for a name that is not valid UTF-8: written instead of the
   * map's key, which then is no name.
   */
  readonly rawName?: Buffer;
}

/**
 * Writes one tree object (`git mktree`) and returns its id. An entry's name is its key, or its
 * `rawName` when it has one.
 */
export type WriteTree = (entries: ReadonlyMap<string, TreeEntry>) => Promise<string>;

export interface TreeEdit {
  /** Normalized file paths to remove; missing paths are ignored. */
  readonly deletes: readonly string[];
  /** Normalized file path → blob id. */
  readonly upserts: ReadonlyMap<string, string>;
  /**
   * File mode per upserted path (`100644`, `100755` or `120000`). Default: keep an existing
   * executable bit, else `100644`.
   */
  readonly modes?: ReadonlyMap<string, string>;
}

const TREE_MODE = "040000";

function parentOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function depthOf(dir: string): number {
  return dir === "" ? 0 : dir.split("/").length;
}

/**
 * The key of a path that is not valid UTF-8: its segments joined by `/`, a UTF-8 segment as its
 * text (the key every other path below the same directory uses) and any other as NUL plus one
 * character per byte. No name holds a NUL, so two different paths never share a key, and none
 * shares one with a normalized path.
 */
function rawKey(rawPath: Buffer): string {
  const segments: string[] = [];
  for (let start = 0; start <= rawPath.length; ) {
    const slash = rawPath.indexOf(0x2f, start);
    const end = slash === -1 ? rawPath.length : slash;
    const segment = rawPath.subarray(start, end);
    segments.push(isUtf8(segment) ? segment.toString("utf8") : `\0${segment.toString("latin1")}`);
    start = end + 1;
  }
  return segments.join("/");
}

function pathConflict(path: string, reason: string): WorkspaceError {
  return new WorkspaceError("path-conflict", `Cannot change ${path}: ${reason}`, { path, reason });
}

/**
 * Applies `edit` to a tree without an index or working tree. `base` is the recursive listing
 * (`git ls-tree -r -t -z`) of the parent's root tree, or `null` for the first commit. Only the
 * directories on changed paths are rewritten, deepest first; directories left empty are dropped.
 * Returns the new root tree id.
 */
export async function editTree(
  base: { readonly tree: string; readonly entries: readonly ListedEntry[] } | null,
  edit: TreeEdit,
  writeTree: WriteTree,
): Promise<string> {
  const dirs = new Map<string, Map<string, TreeEntry>>([["", new Map()]]);
  const dirEntries = (dir: string): Map<string, TreeEntry> => {
    let entries = dirs.get(dir);
    if (!entries) {
      entries = new Map();
      dirs.set(dir, entries);
    }
    return entries;
  };
  for (const entry of base?.entries ?? []) {
    const { mode, type, oid, rawPath } = entry;
    if (rawPath === undefined) {
      dirEntries(parentOf(entry.path)).set(nameOf(entry.path), entry);
      if (type === "tree") dirEntries(entry.path);
      continue;
    }
    // A path that is not UTF-8: keyed by its bytes, its name written back as they are. An edit's
    // paths are normalized text, so no upsert or delete ever names such an entry, and a
    // directory named so is never rewritten (only its parents are).
    const key = rawKey(rawPath);
    const rawName = rawPath.subarray(rawPath.lastIndexOf(0x2f) + 1);
    dirEntries(parentOf(key)).set(
      nameOf(key),
      isUtf8(rawName) ? { mode, type, oid } : { mode, type, oid, rawName },
    );
    if (type === "tree") dirEntries(key);
  }

  // The root is always written: for the first commit, or when anything below it changed.
  const dirty = new Set<string>([""]);
  let changed = false;
  const markDirty = (dir: string): void => {
    changed = true;
    for (let current = dir; current !== ""; current = parentOf(current)) dirty.add(current);
  };

  for (const path of edit.deletes) {
    const dir = parentOf(path);
    const entries = dirs.get(dir);
    const existing = entries?.get(nameOf(path));
    if (!entries || !existing) continue;
    if (existing.type === "tree") throw pathConflict(path, "is-directory");
    entries.delete(nameOf(path));
    markDirty(dir);
  }

  for (const [path, oid] of edit.upserts) {
    const segments = path.split("/");
    let dir = "";
    for (const segment of segments.slice(0, -1)) {
      const child = dir === "" ? segment : `${dir}/${segment}`;
      const existing = dirEntries(dir).get(segment);
      if (!existing) dirEntries(dir).set(segment, { mode: TREE_MODE, type: "tree", oid: "" });
      else if (existing.type !== "tree") throw pathConflict(path, `parent-is-file:${child}`);
      dirEntries(child);
      dir = child;
    }
    const name = segments[segments.length - 1] ?? "";
    const existing = dirEntries(dir).get(name);
    if (existing?.type === "tree") throw pathConflict(path, "is-directory");
    const mode = edit.modes?.get(path) ?? (existing?.mode === "100755" ? "100755" : "100644");
    dirEntries(dir).set(name, { mode, type: "blob", oid });
    markDirty(dir);
  }

  if (base && !changed) return base.tree;

  const order = [...dirty].sort((a, b) => depthOf(b) - depthOf(a) || comparePaths(a, b));
  let root = "";
  for (const dir of order) {
    const entries = dirEntries(dir);
    if (dir === "") {
      root = await writeTree(entries);
    } else if (entries.size === 0) {
      dirEntries(parentOf(dir)).delete(nameOf(dir));
    } else {
      const oid = await writeTree(entries);
      dirEntries(parentOf(dir)).set(nameOf(dir), { mode: TREE_MODE, type: "tree", oid });
    }
  }
  return root;
}
