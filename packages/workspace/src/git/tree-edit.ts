import { WorkspaceError } from "../errors";
import { comparePaths } from "../file-set";
import type { ListedEntry } from "./objects";

export interface TreeEntry {
  readonly mode: string;
  readonly type: string;
  readonly oid: string;
}

/** Writes one tree object (`git mktree`) and returns its id. */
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
    dirEntries(parentOf(entry.path)).set(nameOf(entry.path), entry);
    if (entry.type === "tree") dirEntries(entry.path);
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
