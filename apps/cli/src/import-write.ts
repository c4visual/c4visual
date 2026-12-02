import { lstat, mkdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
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

/**
 * Writes a plan into the folder `root`, all or nothing as far as a folder allows:
 *
 * 1. **Check:** every file the plan changes or deletes still has the text it had when the plan
 *    was made (`snapshot`, the folder's files as read), and no file the plan adds exists (a file
 *    created since, or one whose name differs only in letter case on Windows and macOS). Else
 *    `cli.error.importChanged` or `cli.error.importExists`, and nothing is written.
 * 2. **Stage:** each changed file into a temporary file beside it (`<file>.import-<pid>.tmp`, no
 *    workspace file), each new file created only if it does not exist (`wx`), folders made as
 *    needed. A failure removes what was staged: `cli.error.importWrite`, nothing written.
 * 3. **Apply:** rename each temporary file over its file, then delete the deleted files. A
 *    failure writes the files already replaced or deleted back with their old bytes and removes
 *    the new ones (`cli.error.importWrite`); a file that cannot be restored is named
 *    (`cli.error.importPartial`).
 *
 * A changed file keeps its line endings and byte order mark (`FolderWorkspace` reads CRLF as LF
 * and drops a BOM; the planner works on LF), a new file has LF. Failures are exit code 2.
 */
export async function writePlannedFiles(
  root: string,
  snapshot: FileSet,
  plan: PlannedFiles,
  show: (absolute: string) => string,
): Promise<void> {
  const target = (path: string) => workspaceFilePath(root, path);
  const failure = (key: "cli.error.write" | "cli.error.importWrite", error: unknown, at: string) =>
    new CliError(key, ioErrorParams(error, at, show), { cause: error });
  const upserts = changeSetOf(plan).upsert;

  // 1. Check against the plan's snapshot.
  const originals = new Map<string, Uint8Array>();
  for (const path of [...upserts.map((file) => file.path), ...plan.deleted]) {
    const file = target(path);
    const planned = snapshot.get(path);
    if (planned === undefined) {
      const exists = await lstat(file).then(
        () => true,
        (error: unknown) => {
          if (isMissing(error)) return false;
          throw failure("cli.error.write", error, file);
        },
      );
      if (exists) throw new CliError("cli.error.importExists", { path: show(file) });
      continue;
    }
    let bytes: Uint8Array | undefined;
    try {
      bytes = await readFile(file);
    } catch (error) {
      if (!isMissing(error)) throw failure("cli.error.write", error, file);
    }
    if (bytes === undefined || workspaceText(bytes) !== planned) {
      throw new CliError("cli.error.importChanged", { path: show(file) });
    }
    originals.set(path, bytes);
  }

  // 2. Stage.
  const folders: string[] = [];
  const created: string[] = [];
  const staged: { readonly path: string; readonly file: string; readonly temp: string }[] = [];
  const discardStaged = async (): Promise<string[]> => {
    const left: string[] = [];
    for (const { temp } of staged) await rm(temp, { force: true }).catch(() => undefined);
    for (const file of created) {
      await rm(file, { force: true }).catch(() => left.push(file));
    }
    for (const folder of [...folders].reverse()) await rmdir(folder).catch(() => undefined);
    return left;
  };
  for (const [index, { path, content }] of upserts.entries()) {
    const file = target(path);
    const existing = originals.get(path);
    const text = textToWrite(content, existing);
    /** A new file that exists now (created since the check): `wx` refused to open it. */
    let exists = false;
    try {
      if (existing === undefined) {
        folders.push(...(await missingFolders(dirname(file))));
        await mkdir(dirname(file), { recursive: true });
        await writeFile(file, text, { encoding: "utf8", flag: "wx" }).catch((error: unknown) => {
          exists = (error as NodeJS.ErrnoException).code === "EEXIST";
          throw error;
        });
        created.push(file);
      } else {
        const temp = `${file}.import-${process.pid}-${index}.tmp`;
        await writeFile(temp, text, { encoding: "utf8", flag: "wx" });
        staged.push({ path, file, temp });
      }
    } catch (error) {
      await discardStaged();
      if (exists) {
        throw new CliError("cli.error.importExists", { path: show(file) }, { cause: error });
      }
      throw failure("cli.error.importWrite", error, file);
    }
  }

  // 3. Apply.
  const done: string[] = [];
  try {
    for (const { path, file, temp } of staged) {
      await rename(temp, file);
      done.push(path);
    }
    for (const path of plan.deleted) {
      const file = target(path);
      await rm(file).catch((error: unknown) => {
        if (!isMissing(error)) throw error;
      });
      done.push(path);
    }
  } catch (error) {
    const failed: string[] = [];
    for (const path of done) {
      await writeFile(target(path), originals.get(path) as Uint8Array).catch(() =>
        failed.push(show(target(path))),
      );
    }
    failed.push(...(await discardStaged()).map(show));
    const at = ioErrorParams(error, root, show);
    if (failed.length > 0) {
      throw new CliError(
        "cli.error.importPartial",
        { ...at, files: failed.join(", ") },
        {
          cause: error,
        },
      );
    }
    throw new CliError("cli.error.importWrite", at, { cause: error });
  }
}
