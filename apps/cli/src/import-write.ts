import { constants } from "node:fs";
import {
  access,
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
import { withLineEndings } from "./line-endings";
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
 * path would open the other file. An import writes no text of a document, and one in the folder is no
 * twin of what it writes, as on the server.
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

/**
 * `content` (LF) with the line endings and byte order mark of `existing`: every line the plan kept
 * with its own terminator ({@link withLineEndings}); LF for a new file.
 */
function textToWrite(content: string, existing: Uint8Array | undefined): string {
  if (existing === undefined) return content;
  const bom = existing[0] === 0xef && existing[1] === 0xbb && existing[2] === 0xbf;
  return `${bom ? "﻿" : ""}${withLineEndings(content, new TextDecoder().decode(existing))}`;
}

/**
 * A file this process may not write in place: no write permission for it (POSIX), the read-only
 * attribute (Windows), or a read-only file system.
 */
function isReadOnly(error: unknown): boolean {
  const { code } = error as NodeJS.ErrnoException;
  return code === "EACCES" || code === "EPERM" || code === "EROFS";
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

/**
 * Hooks of {@link writePlannedFiles} for tests: a `writeFile` that fails, an `access` that finds a
 * file read-only, an edit saved meanwhile.
 */
export interface WriteOptions {
  readonly writeFile?: typeof writeFile;
  readonly access?: typeof access;
  /** Called in step 3 before each file is compared and put in place or deleted. */
  readonly beforeApply?: (file: string) => Promise<void>;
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
  /** The bytes the import writes there. */
  readonly written: Buffer;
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
 *    `cli.error.importChanged` or `cli.error.importExists`, and nothing is written. A file to
 *    change or delete that this process may not write in place (`access` with `W_OK`: no write
 *    permission on POSIX, the read-only attribute on Windows) is refused as well
 *    (`cli.error.importReadOnly`), as the v0.1.1 writer refused it.
 * 2. **Stage:** every planned file into a temporary file beside it
 *    (`<file>.import-<pid>-<n>.tmp`, no workspace file; recorded before it is written, so a
 *    partial one is removed too), a changed file with the permission bits of the file it
 *    replaces, a new one with the process's defaults; folders made as needed. A failure removes
 *    what was staged: `cli.error.importWrite`, nothing written.
 * 3. **Apply**, file by file and as late as possible: compare a changed or deleted file with its
 *    bytes of step 1 right before replacing it (`rename`) or deleting it, and put a new file in
 *    place only if its name is still free (`link`, else an exclusive `copyFile`). A file that
 *    changed or appeared meanwhile stops the import (`cli.error.importChanged`,
 *    `cli.error.importExists`), any other failure too (`cli.error.importWrite`, naming the
 *    workspace file, never its temporary one): the files already replaced or deleted get their
 *    old bytes back and the new ones are removed. A replaced file is put back the way it was
 *    replaced: its old bytes staged under the freed temporary name, then renamed over it, so a
 *    file without write permission (which a rename replaces) is restored too.
 *
 * The undo touches only what still holds what the import put there: a replaced or new file only
 * while it has exactly the bytes the import wrote, a deleted file only while its name is free. A
 * file saved meanwhile keeps that save. Every file the undo leaves as it is (saved meanwhile, or
 * not restorable) is named (`cli.error.importPartial`, `cli.error.importChangedPartial`), never
 * dropped silently. A staged replacement is created with the permission bits of the file it
 * replaces (narrowed by the umask, then set exactly), so it is never wider than that file. A changed file keeps its line endings
 * and byte order mark (`FolderWorkspace` reads CRLF as LF and drops a BOM; the planner works on
 * LF): in a file that mixes CRLF and LF, every line the plan kept keeps its own terminator. A new
 * file has LF. Failures are exit code 2.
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
      await (options.access ?? access)(file, constants.W_OK).catch((error: unknown) => {
        if (isReadOnly(error)) {
          throw new CliError("cli.error.importReadOnly", { path: show(file) }, { cause: error });
        }
        throw error;
      });
    } catch (error) {
      if (error instanceof CliError) throw error;
      throw new CliError("cli.error.write", ioErrorParams(error, file, show), { cause: error });
    }
  }

  const folders: string[] = [];
  /** Temporary files that may exist: removed by the undo, and on success. */
  const temps = new Set<string>();
  /** Done in step 3, in order. */
  const replaced: {
    readonly file: string;
    /** The temporary name the replacement came from: free again, the undo stages there. */
    readonly temp: string;
    readonly original: Original;
    readonly written: Buffer;
  }[] = [];
  const deleted: { readonly file: string; readonly original: Original }[] = [];
  const created: { readonly file: string; readonly written: Buffer }[] = [];
  /**
   * Undoes what was done, only where the file still holds what the import put there; returns the
   * files it left as they are: saved meanwhile, or not restorable.
   */
  const undo = async (): Promise<string[]> => {
    const left: string[] = [];
    const attempt = async (file: string, action: () => Promise<boolean>) => {
      const done = await action().catch(() => false);
      if (!done) left.push(show(file));
    };
    for (const { file, written } of created) {
      await attempt(file, async () => {
        const now = await currentBytes(file);
        if (now === undefined) return true;
        if (!now.equals(written)) return false;
        await rm(file);
        return true;
      });
    }
    for (const { file, temp, original, written } of replaced) {
      await attempt(file, async () => {
        const now = await currentBytes(file);
        if (now === undefined || !now.equals(written)) return false;
        // Put back the way it was replaced: the old bytes staged beside it, then renamed over
        // it. A file without write permission (a read-only one) cannot be opened in place, but
        // its folder lets a rename replace it, as it let the import's.
        await stage(temp, original.bytes, original);
        const later = await currentBytes(file);
        if (later === undefined || !later.equals(written)) return false;
        await rename(temp, file);
        temps.delete(temp);
        return true;
      });
    }
    for (const { file, original } of deleted) {
      await attempt(file, async () => {
        await write(file, original.bytes, { flag: "wx", mode: original.mode });
        await chmod(file, original.mode);
        return true;
      });
    }
    for (const temp of temps) {
      await attempt(temp, () => rm(temp, { force: true }).then(() => true));
    }
    for (const folder of [...folders].reverse()) await rmdir(folder).catch(() => undefined);
    return left;
  };

  /**
   * Writes `bytes` into the new temporary file `temp` (listed in `temps` before it is written, so
   * a partial one is removed too), with the permission bits of `original` when it replaces a file.
   */
  const stage = async (temp: string, bytes: Buffer, original: Original | undefined) => {
    temps.add(temp);
    // A replacement is created with its file's permission bits (the umask can only narrow
    // them), never wider; `chmod` then sets them exactly.
    await write(temp, bytes, {
      flag: "wx",
      ...(original === undefined ? {} : { mode: original.mode }),
    }).catch((error: unknown) => {
      // Not ours to remove: a file of that name was there already.
      if ((error as NodeJS.ErrnoException).code === "EEXIST") temps.delete(temp);
      throw error;
    });
    if (original !== undefined) await chmod(temp, original.mode);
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
      const written = Buffer.from(textToWrite(content, original?.bytes), "utf8");
      await stage(temp, written, original);
      staged.push({ file, temp, original, written });
    } catch (error) {
      const left = await undo();
      throw writeError(error, file, left, show);
    }
  }

  // 3. Apply.
  /** The workspace file being put in place or deleted: the one a failure names. */
  let applying = root;
  try {
    for (const { file, temp, original, written } of staged) {
      applying = file;
      await options.beforeApply?.(file);
      if (original === undefined) {
        await placeNew(temp, file, written, created);
      } else {
        await requireUnchanged(file, original);
        await rename(temp, file);
        replaced.push({ file, temp, original, written });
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
      applying = file;
      await options.beforeApply?.(file);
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
    throw writeError(error, applying, left, show);
  }
  // A temporary name still in `temps` now is a second name of a new file whose removal failed:
  // no workspace file, and the import is complete, so it does not fail the command.
}

/**
 * `cli.error.importWrite` for `error` at `file`, or `importPartial` with what was `left`. The path
 * is the error's own (a folder that could not be made) unless that is a temporary file of `file`
 * (`rename`, `link` and `copyFile` name their source): no workspace file, and the undo removed it,
 * so the message names `file`.
 */
function writeError(
  error: unknown,
  file: string,
  left: readonly string[],
  show: (absolute: string) => string,
): CliError {
  const own = (error as { readonly path?: unknown }).path;
  const at =
    typeof own === "string" && own.startsWith(`${file}.import-`)
      ? { ...ioErrorParams(error, file, show), path: show(file) }
      : ioErrorParams(error, file, show);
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

/** The bytes of `file` now, `undefined` if it is not there. */
async function currentBytes(file: string): Promise<Buffer | undefined> {
  return readFile(file).catch((error: unknown) => {
    if (isMissing(error)) return undefined;
    throw error;
  });
}

/** Throws {@link Moved} unless `file` still has the bytes of `original`. */
async function requireUnchanged(file: string, original: Original): Promise<void> {
  const bytes = await currentBytes(file);
  if (bytes === undefined || !bytes.equals(original.bytes)) throw new Moved(file, false);
}

/**
 * Puts the staged `temp` in place as the new `file`, only if no file has that name (on Windows and
 * macOS also none that differs only in letter case): a hard link, which fails when the name is
 * taken; where the file system has none, an exclusive copy. `file` joins `created` with the
 * bytes `written` once it may exist. Throws {@link Moved} when the name is taken.
 */
async function placeNew(
  temp: string,
  file: string,
  written: Buffer,
  created: { readonly file: string; readonly written: Buffer }[],
): Promise<void> {
  try {
    await link(temp, file);
    created.push({ file, written });
    return;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Moved(file, true);
  }
  created.push({ file, written });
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
