import { realpath, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join, relative, sep } from "node:path";
import { WorkspaceError } from "../errors";
import type { FileSet } from "../file-set";
import type { ChangedEntry, ChangedPath, CommitInfo } from "./types";

/**
 * Where a push's objects wait while `pre-receive` runs: the values git hands the hook in
 * `GIT_OBJECT_DIRECTORY` and `GIT_ALTERNATE_OBJECT_DIRECTORIES` (split at `path.delimiter`).
 */
export interface QuarantineLocation {
  /** The quarantine directory, e.g. `<repo>/objects/tmp_objdir-incoming-Ab12Cd`. */
  readonly objectDirectory: string;
  /**
   * Further object directories to read from; each must be the repository's `objects/` or lie
   * inside it. The repository's `objects/` is always added, so older objects stay visible.
   */
  readonly alternates?: readonly string[];
}

/**
 * Reads a repository including the objects of a push in quarantine (`GitWorkspace.quarantined`).
 * Refs are the repository's current refs: the push has not moved them yet. Read-only; every git
 * process it starts also has `GIT_QUARANTINE_PATH`, under which git refuses ref updates.
 */
export interface QuarantineReader {
  /** The checked quarantine directory (real path). */
  readonly objectDirectory: string;
  /** As `GitWorkspace.resolve`; a pushed commit id resolves. */
  resolve(rev: string): Promise<string | null>;
  /** As `GitWorkspace.readCommit`. */
  readCommit(rev: string): Promise<CommitInfo | null>;
  /** As `GitWorkspace.readFiles`, e.g. the pushed tip for the gate. */
  readFiles(rev: string): Promise<FileSet>;
  /** As `GitWorkspace.documentPaths`: the documents of the pushed tip, for the case-twin check. */
  documentPaths(rev: string): Promise<string[]>;
  /** As `GitWorkspace.readBlobs`, e.g. the texts of the documents a push changes. */
  readBlobs(oids: Iterable<string>): Promise<Map<string, string | null>>;
  /**
   * As `GitWorkspace.blobSizes`: the sizes of pushed blobs without reading them, e.g. to check a
   * push against the size limits before its files are read.
   */
  blobSizes(oids: Iterable<string>): Promise<Map<string, number>>;
  /** As `GitWorkspace.changedPaths`, e.g. old tip → pushed tip. */
  changedPaths(from: string | null, to: string): Promise<ChangedPath[]>;
  /** As `GitWorkspace.changedEntries`: with modes, e.g. to refuse symlinks and submodules. */
  changedEntries(from: string | null, to: string): Promise<ChangedEntry[]>;
  /** As `GitWorkspace.mergeBase`. */
  mergeBase(a: string, b: string): Promise<string | null>;
  /** As `GitWorkspace.isAncestor`, e.g. the fast-forward check. */
  isAncestor(a: string, b: string): Promise<boolean>;
}

/** The checked, real paths of a quarantine and the environment its git processes get. */
export interface CheckedQuarantine {
  readonly objectDirectory: string;
  readonly env: Readonly<Record<string, string>>;
}

function outside(path: string, objects: string): WorkspaceError {
  return new WorkspaceError(
    "invalid-path",
    `Not inside the repository's object directory ${objects}: ${path}`,
    { path, reason: "outside-objects" },
  );
}

/** The real path of an existing directory; `not-found` otherwise. */
async function realDirectory(path: string): Promise<string> {
  try {
    const real = await realpath(path);
    if ((await stat(real)).isDirectory()) return real;
  } catch {
    // reported below
  }
  throw new WorkspaceError("not-found", `No directory ${path}`, { path });
}

/** True if `path` is `root` (when `orSame`) or lies below it. Both are real, absolute paths. */
function isWithin(root: string, path: string, orSame: boolean): boolean {
  const rel = relative(root, path);
  if (rel === "") return orSame;
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * Checks a quarantine location against the repository `gitDir`: every directory must exist and,
 * after resolving symlinks and junctions, lie inside `<gitDir>/objects/` (the quarantine strictly
 * below it). Throws `invalid-path` (`reason: "outside-objects"`) or `not-found`.
 */
export async function checkQuarantine(
  gitDir: string,
  location: QuarantineLocation,
): Promise<CheckedQuarantine> {
  const objects = await realDirectory(join(gitDir, "objects"));
  const check = async (path: string, orSame: boolean): Promise<string> => {
    if (!isAbsolute(path)) throw outside(path, objects);
    const real = await realDirectory(path);
    // git splits the alternates variable at the delimiter and unquotes a leading `"`.
    if (!isWithin(objects, real, orSame) || real.includes(delimiter) || real.startsWith('"')) {
      throw outside(path, objects);
    }
    return real;
  };
  const objectDirectory = await check(location.objectDirectory, false);
  const alternates: string[] = [];
  for (const path of location.alternates ?? []) {
    const real = await check(path, true);
    if (!alternates.includes(real)) alternates.push(real);
  }
  if (!alternates.includes(objects)) alternates.push(objects);
  return {
    objectDirectory,
    env: {
      GIT_OBJECT_DIRECTORY: objectDirectory,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: alternates.join(delimiter),
      GIT_QUARANTINE_PATH: objectDirectory,
    },
  };
}
