import type { Diagnostic, Severity } from "@c4visual/model";

/**
 * The editor's file tree (pure): folders and files of the working copy, the rows a tree shows for
 * a set of open folders, the markers of each row, and typeahead. `file-tree.tsx` renders it.
 */
export interface FileTreeNode {
  readonly kind: "folder" | "file";
  /** Workspace path: `catalog`, `catalog/systems.c4v`. */
  readonly path: string;
  /** The last path segment. */
  readonly name: string;
  /** Folders: their entries, folders first, each by name. */
  readonly children: readonly FileTreeNode[];
}

/** The workspace layout first (spec §3), then everything else. */
const ROOT_ORDER = ["c4visual.json", "catalog", "departments"];

function compareNames(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareNodes(a: FileTreeNode, b: FileTreeNode, root: boolean): number {
  if (root) {
    const rank = (node: FileTreeNode) => {
      const index = ROOT_ORDER.indexOf(node.name);
      return index < 0 ? ROOT_ORDER.length : index;
    };
    const order = rank(a) - rank(b);
    if (order !== 0) return order;
  }
  if (a.kind !== b.kind) return a.kind === "folder" ? -1 : 1;
  return compareNames(a.name, b.name);
}

interface MutableFolder {
  readonly folders: Map<string, MutableFolder>;
  readonly files: Set<string>;
}

/**
 * The tree of `paths`: at the root `c4visual.json`, `catalog/` and `departments/` first, then
 * the rest; below, folders before files, each sorted by name (UTF-16 code units).
 */
export function buildFileTree(paths: Iterable<string>): readonly FileTreeNode[] {
  const root: MutableFolder = { folders: new Map(), files: new Set() };
  for (const path of paths) {
    const segments = path.split("/");
    const name = segments.pop() as string;
    let folder = root;
    for (const segment of segments) {
      let next = folder.folders.get(segment);
      if (next === undefined) {
        next = { folders: new Map(), files: new Set() };
        folder.folders.set(segment, next);
      }
      folder = next;
    }
    folder.files.add(name);
  }
  const nodes = (folder: MutableFolder, prefix: string, isRoot: boolean): FileTreeNode[] => {
    const entries: FileTreeNode[] = [
      ...[...folder.folders].map(([name, child]) => {
        const path = `${prefix}${name}`;
        return { kind: "folder" as const, path, name, children: nodes(child, `${path}/`, false) };
      }),
      ...[...folder.files].map((name) => ({
        kind: "file" as const,
        path: `${prefix}${name}`,
        name,
        children: [],
      })),
    ];
    return entries.sort((a, b) => compareNodes(a, b, isRoot));
  };
  return nodes(root, "", true);
}

/** One visible row of the tree, with what `aria-level`, `aria-setsize` and `aria-posinset` say. */
export interface FileTreeRow {
  readonly node: FileTreeNode;
  /** 1 at the root. */
  readonly level: number;
  readonly setSize: number;
  /** 1-based. */
  readonly posInSet: number;
  /** The folder's path; `undefined` at the root. */
  readonly parent: string | undefined;
  /** Folders: open. */
  readonly expanded: boolean;
}

/** The rows shown when the folders in `expanded` are open, top to bottom. */
export function visibleRows(
  tree: readonly FileTreeNode[],
  expanded: ReadonlySet<string>,
): FileTreeRow[] {
  const rows: FileTreeRow[] = [];
  const walk = (nodes: readonly FileTreeNode[], level: number, parent: string | undefined) => {
    nodes.forEach((node, index) => {
      const open = node.kind === "folder" && expanded.has(node.path);
      rows.push({
        node,
        level,
        setSize: nodes.length,
        posInSet: index + 1,
        parent,
        expanded: open,
      });
      if (open) walk(node.children, level + 1, node.path);
    });
  };
  walk(tree, 1, undefined);
  return rows;
}

/** The folders that contain `path`, outermost first (`departments`, `departments/vertrieb`). */
export function ancestorsOf(path: string): string[] {
  const segments = path.split("/");
  return segments.slice(0, -1).map((_, index) => segments.slice(0, index + 1).join("/"));
}

/** Findings per severity of a file, or of a folder (the sum of its files). */
export type SeverityCounts = Readonly<Record<Severity, number>>;

/**
 * The finding counts of every file with findings and of every folder above it, by path. A finding
 * without a source file (C4V-FILE-005 of a missing `c4visual.json`) belongs to no row.
 */
export function findingCounts(diagnostics: readonly Diagnostic[]): Map<string, SeverityCounts> {
  const counts = new Map<string, Record<Severity, number>>();
  for (const diagnostic of diagnostics) {
    const file = diagnostic.source?.file;
    if (file === undefined) continue;
    for (const path of [...ancestorsOf(file), file]) {
      let entry = counts.get(path);
      if (entry === undefined) {
        entry = { error: 0, warning: 0, info: 0 };
        counts.set(path, entry);
      }
      entry[diagnostic.severity] += 1;
    }
  }
  return counts;
}

/** The findings of the whole working copy per severity, files or not (the live region's sum). */
export function totalCounts(diagnostics: readonly Diagnostic[]): SeverityCounts {
  const total: Record<Severity, number> = { error: 0, warning: 0, info: 0 };
  for (const diagnostic of diagnostics) total[diagnostic.severity] += 1;
  return total;
}

/** The unsaved files and every folder above them: where the tree shows `●`. */
export function unsavedMarks(unsaved: Iterable<string>): Set<string> {
  const marks = new Set<string>();
  for (const path of unsaved) {
    marks.add(path);
    for (const folder of ancestorsOf(path)) marks.add(folder);
  }
  return marks;
}

/**
 * Typeahead: the index of the next row after `from` whose name starts with `text` (any case),
 * wrapping around; `undefined` when none does. A repeated single letter cycles through the rows
 * starting with it.
 */
export function typeaheadMatch(
  rows: readonly FileTreeRow[],
  from: number,
  text: string,
): number | undefined {
  if (text === "" || rows.length === 0) return undefined;
  const query = text.toLocaleLowerCase();
  const repeated = [...query].every((char) => char === query[0]);
  // While typing a word the current row may still match; a repeated letter moves on.
  const start = query.length > 1 && !repeated ? 0 : 1;
  for (let offset = start; offset < rows.length + start; offset++) {
    const index = (from + offset) % rows.length;
    const name = (rows[index] as FileTreeRow).node.name.toLocaleLowerCase();
    if (name.startsWith(query) || (repeated && name.startsWith(query[0] as string))) return index;
  }
  return undefined;
}
