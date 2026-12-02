import { constants } from "node:fs";
import {
  chmod,
  copyFile,
  link,
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";
import { checkFileChanges, type FileChanges } from "@c4visual/api-contract";
import { type CaseTwin, findCaseTwin } from "@c4visual/model";
import type { FileSet } from "@c4visual/workspace";
import { CliError } from "./errors";
import { workspaceFilePath } from "./paths";
import { ioErrorParams } from "./workspace";

// What `import --apply` writes into a folder, and the server's path rules it passes first. The
// folder is the one write channel that writes straight to a file system, case-insensitive on
// Windows and macOS: a planned new file must never land on an existing one.

/** The files of a plan: full LF texts to write by workspace path, and paths to delete. */
export interface PlannedFiles {
  readonly files: ReadonlyMap<string, string>;
  readonly deleted: readonly string[];
}

/** Why the server would refuse the plan's paths (`invalid_changes` details), or nothing. */
export interface PathProblem {
  /** `unsafe-path` for a path Windows cannot check out or a case twin; see `checkFileChanges`. */
  readonly reason: string;
  readonly path?: string;
  /** The path of the tree (or of the plan) the written `path` differs from only in letter case. */
  readonly twin?: string;
}

/** No size limits: those of a request body do not apply to a folder. */
const NO_LIMITS = { maxBytes: Number.POSITIVE_INFINITY, maxFiles: Number.POSITIVE_INFINITY };

/** The plan as the server's change set: upserts in path order, then the deletions. */
export function changeSetOf(plan: PlannedFiles): FileChanges {
  return {
    upsert: [...plan.files]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([path, content]) => ({ path, content })),
    delete: [...plan.deleted],
  };
}

/**
 * The path rules of the server's `checkFileChanges` (called in its import's `requireSubmittable`)
 * on the plan, without its size limits: every path safe and a workspace file, every written path
 * one Windows can check out, no two written paths that differ only in letter case. `undefined`
 * when the plan passes.
 */
export function changeSetProblem(changes: FileChanges): PathProblem | undefined {
  const problem = checkFileChanges(changes, NO_LIMITS);
  if (problem === undefined) return undefined;
  const details = problem.details as { reason?: unknown; path?: unknown; twin?: unknown };
  return {
    reason: typeof details.reason === "string" ? details.reason : problem.code,
    ...(typeof details.path === "string" ? { path: details.path } : {}),
    ...(typeof details.twin === "string" ? { twin: details.twin } : {}),
  };
}

/**
 * The first written path of `changes` with a case twin in the tree the change results in (the
 * folder's files `tree`, less the deleted, plus the written ones), as the server's `caseTwinOf`
 * finds it on every commit (`findCaseTwin` of `@c4visual/model`): on Windows and macOS such a
 * path would open the other file.
 */
export function treeCaseTwin(changes: FileChanges, tree: Iterable<string>): CaseTwin | undefined {
  const written = changes.upsert.map((file) => file.path);
  if (written.length === 0) return undefined;
  const paths = new Set(tree);
  for (const path of changes.delete) paths.delete(path);
  for (const path of written) paths.add(path);
  return findCaseTwin(written, paths);
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Bytes as `FolderWorkspace` reads them: UTF-8 without a BOM, LF; `undefined` if not UTF-8. */
function workspaceText(bytes: Uint8Array): string | undefined {
  try {
    return utf8.decode(bytes).replaceAll("\r\n", "\n");
  } catch {
    return undefined;
  }
}

/** `content` (LF) with the line endings and byte order mark of `existing`; LF for a new file. */
function textToWrite(content: string, existing: Uint8Array | undefined): string {
  if (existing === undefined) return content;
  const bom = existing[0] === 0xef && existing[1] === 0xbb && existing[2] === 0xbf;
  const crlf = new TextDecoder().decode(existing).includes("\r\n");
  return `${bom ? "﻿" : ""}${crlf ? content.replaceAll("\n", "\r\n") : content}`;
}

/** A path that is not there: missing, or a file on the way where a folder would be. */
function isMissing(error: unknown): boolean {
  const { code } = error as NodeJS.ErrnoException;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** The folders on the way to `dir` (itself included) that do not exist, outermost first. */
async function missingFolders(dir: string): Promise<string[]> {
  const missing: string[] = [];
  for (let folder = dir; dirname(folder) !== folder; folder = dirname(folder)) {
    const there = await lstat(folder).then(
      () => true,
      (error: unknown) => {
        if (isMissing(error)) return false;
        throw error;
      },
    );
    if (there) break;
    missing.unshift(folder);
  }
  return missing;
}

/** Hooks of {@link writePlannedFiles} for tests: a `writeFile` that fails or edits a file meanwhile. */
export interface WriteOptions {
  readonly writeFile?: typeof writeFile;
}

/** A file of the plan that existed when it was planned: its bytes and permission bits then. */
interface Original {
  readonly bytes: Buffer;
  readonly mode: number;
}

/** A planned file written to its temporary file beside it, not yet in place. */
interface Staged {
  readonly file: string;
  readonly temp: string;
  /** `undefined` for a new file. */
  readonly original: Original | undefined;
}

/** A file changed or appeared since the check; the apply step stops and undoes what it did. */
class Moved extends Error {
  constructor(
    readonly file: string,
    readonly appeared: boolean,
  ) {
    super(file);
  }
}

/**
 * Writes a plan into the folder `root`, all or nothing as far as a folder allows:
 *
 * 1. **Check:** every file the plan changes or deletes still has the text it had when the plan
 *    was made (`snapshot`, the folder's files as read), and no file the plan adds exists (a file
 *    created since, or one whose name differs only in letter case on Windows and macOS). Else
 *    `cli.error.importChanged` or `cli.error.importExists`, and nothing is written.
 * 2. **Stage:** every planned file into a temporary file beside it
 *    (`<file>.import-<pid>-<n>.tmp`, no workspace file; recorded before it is written, so a
 *    partial one is removed too), a changed file with the permission bits of the file it
 *    replaces, a new one with the process's defaults; folders made as needed. A failure removes
 *    what was staged: `cli.error.importWrite`, nothing written.
 * 3. **Apply**, file by file and as late as possible: compare a changed or deleted file with its
 *    bytes of step 1 right before replacing it (`rename`) or deleting it, and put a new file in
 *    place only if its name is still free (`link`, else an exclusive `copyFile`). A file that
 *    changed or appeared meanwhile stops the import (`cli.error.importChanged`,
 *    `cli.error.importExists`), any other failure too (`cli.error.importWrite`): the files already
 *    replaced or deleted get their old bytes back and the new ones are removed.
 *
 * Whatever the undo cannot remove or restore is named (`cli.error.importPartial`,
 * `cli.error.importChangedPartial`), never dropped silently. A changed file keeps its line endings
 * and byte order mark (`FolderWorkspace` reads CRLF as LF and drops a BOM; the planner works on
 * LF), a new file has LF. Failures are exit code 2.
 */
export async function writePlannedFiles(
  root: string,
  snapshot: FileSet,
  plan: PlannedFiles,
  show: (absolute: string) => string,
  options: WriteOptions = {},
): Promise<void> {
  const write = options.writeFile ?? writeFile;
  const target = (path: string) => workspaceFilePath(root, path);
  const upserts = changeSetOf(plan).upsert;

  // 1. Check against the plan's snapshot.
  const originals = new Map<string, Original>();
  for (const path of [...upserts.map((file) => file.path), ...plan.deleted]) {
    const file = target(path);
    const planned = snapshot.get(path);
    try {
      if (planned === undefined) {
        if (await exists(file)) throw new CliError("cli.error.importExists", { path: show(file) });
        continue;
      }
      const bytes = await readFile(file).catch((error: unknown) => {
        if (isMissing(error)) return undefined;
        throw error;
      });
      if (bytes === undefined || workspaceText(bytes) !== planned) {
        throw new CliError("cli.error.importChanged", { path: show(file) });
      }
      originals.set(path, { bytes, mode: (await stat(file)).mode & 0o7777 });
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError("cli.error.write", ioErrorParams(error, file, show), { cause: error });
    }
  }

  const folders: string[] = [];
  /** Temporary files that may exist: removed by the undo, and on success. */
  const temps = new Set<string>();
  /** Done in step 3, in order: undone in reverse. */
  const replaced: { readonly file: string; readonly original: Original }[] = [];
  const deleted: { readonly file: string; readonly original: Original }[] = [];
  const created: string[] = [];
  /** Undoes what was done; returns the files it could not restore or remove. */
  const undo = async (): Promise<string[]> => {
    const left: string[] = [];
    const attempt = async (file: string, action: () => Promise<unknown>) => {
      try {
        await action();
      } catch {
        left.push(show(file));
      }
    };
    for (const file of created) await attempt(file, () => rm(file, { force: true }));
    for (const { file, original } of [...replaced, ...deleted]) {
      await attempt(file, async () => {
        await write(file, original.bytes);
        await chmod(file, original.mode);
      });
    }
    for (const temp of temps) await attempt(temp, () => rm(temp, { force: true }));
    for (const folder of [...folders].reverse()) await rmdir(folder).catch(() => undefined);
    return left;
  };

  // 2. Stage.
  const staged: Staged[] = [];
  for (const [index, { path, content }] of upserts.entries()) {
    const file = target(path);
    const original = originals.get(path);
    const temp = `${file}.import-${process.pid}-${index}.tmp`;
    try {
      if (original === undefined) {
        folders.push(...(await missingFolders(dirname(file))));
        await mkdir(dirname(file), { recursive: true });
      }
      temps.add(temp);
      await write(temp, textToWrite(content, original?.bytes), {
        encoding: "utf8",
        flag: "wx",
      }).catch((error: unknown) => {
        // Not ours to remove: a file of that name was there already.
        if ((error as NodeJS.ErrnoException).code === "EEXIST") temps.delete(temp);
        throw error;
      });
      if (original !== undefined) await chmod(temp, original.mode);
      staged.push({ file, temp, original });
    } catch (error) {
      const left = await undo();
      throw writeError(error, file, left, show);
    }
  }

  // 3. Apply.
  try {
    for (const { file, temp, original } of staged) {
      if (original === undefined) {
        await placeNew(temp, file, created);
      } else {
        await requireUnchanged(file, original);
        await rename(temp, file);
        replaced.push({ file, original });
      }
      if (original === undefined) {
        // After a link the temporary name is a second name of the new file; it stays listed for
        // the undo until it is gone.
        await rm(temp, { force: true }).then(
          () => temps.delete(temp),
          () => undefined,
        );
      } else {
        temps.delete(temp);
      }
    }
    for (const path of plan.deleted) {
      const file = target(path);
      const original = originals.get(path) as Original;
      await requireUnchanged(file, original);
      await rm(file);
      deleted.push({ file, original });
    }
  } catch (error) {
    const left = await undo();
    if (error instanceof Moved) {
      if (left.length > 0) {
        throw new CliError(
          "cli.error.importChangedPartial",
          { path: show(error.file), files: left.join(", ") },
          { cause: error },
        );
      }
      const key = error.appeared ? "cli.error.importExists" : "cli.error.importChanged";
      throw new CliError(key, { path: show(error.file) }, { cause: error });
    }
    throw writeError(error, root, left, show);
  }
  // A temporary name still in `temps` now is a second name of a new file whose removal failed:
  // no workspace file, and the import is complete, so it does not fail the command.
}

/** `cli.error.importWrite` for `error` at `file`, or `importPartial` with what was `left`. */
function writeError(
  error: unknown,
  file: string,
  left: readonly string[],
  show: (absolute: string) => string,
): CliError {
  const at = ioErrorParams(error, file, show);
  return left.length > 0
    ? new CliError("cli.error.importPartial", { ...at, files: left.join(", ") }, { cause: error })
    : new CliError("cli.error.importWrite", at, { cause: error });
}

async function exists(file: string): Promise<boolean> {
  return lstat(file).then(
    () => true,
    (error: unknown) => {
      if (isMissing(error)) return false;
      throw error;
    },
  );
}

/** Throws {@link Moved} unless `file` still has the bytes of `original`. */
async function requireUnchanged(file: string, original: Original): Promise<void> {
  const bytes = await readFile(file).catch((error: unknown) => {
    if (isMissing(error)) return undefined;
    throw error;
  });
  if (bytes === undefined || !bytes.equals(original.bytes)) throw new Moved(file, false);
}

/**
 * Puts the staged `temp` in place as the new `file`, only if no file has that name (on Windows and
 * macOS also none that differs only in letter case): a hard link, which fails when the name is
 * taken; where the file system has none, an exclusive copy. `file` joins `created` once it may
 * exist. Throws {@link Moved} when the name is taken.
 */
async function placeNew(temp: string, file: string, created: string[]): Promise<void> {
  try {
    await link(temp, file);
    created.push(file);
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Moved(file, true);
  }
  created.push(file);
  try {
    await copyFile(temp, file, constants.COPYFILE_EXCL);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      created.pop();
      throw new Moved(file, true);
    }
    throw error;
  }
}
