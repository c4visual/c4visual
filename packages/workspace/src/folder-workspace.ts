import { lstat, readdir, readFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { mapLimit } from "./concurrency";
import { WorkspaceError } from "./errors";
import {
  type ContentId,
  comparePaths,
  decodeText,
  describeDocument,
  type FileSet,
  isDocumentFile,
  isWorkspaceFile,
  LARGE_DOCUMENT,
  MAX_DOCUMENT_FILE_BYTES,
  toFileSet,
  UNDECODABLE_DOCUMENT,
  WORKSPACE_CONFIG_FILE,
  type WorkspaceDocument,
} from "./file-set";
import type { WorkspaceFileInfo } from "./git/types";
import { isNormalizedWorkspacePath } from "./paths";

/** Options of a `FolderWorkspace`. */
export interface FolderWorkspaceOptions {
  /**
   * Skip a nested workspace: a folder below the root that holds its own `c4visual.json` (a file,
   * not a folder of that name), with everything in it. Off by default, so the CLI reads such a
   * folder as `GitWorkspace` does (spec §3). The VS Code language server sets it: a
   * checkout root inside another one is read by its own server only.
   */
  readonly skipNestedWorkspaces?: boolean;
}

/** Directories never descended into, besides those starting with `.` (`.git`, `.vscode`, …). */
const SKIPPED_DIRECTORIES = new Set(["node_modules"]);

const READ_CONCURRENCY = 16;

/**
 * A workspace in a plain directory (CLI, examples, tests). Read-only.
 *
 * Reads `c4visual.json`, `**\/*.c4v` and `**\/*.bpmn` into a `FileSet` with POSIX paths, sorted by
 * path; `readDocuments` lists the texts of documents. Symbolic links, `node_modules` and directories starting with `.` are skipped. With
 * `skipNestedWorkspaces`, so is a nested workspace. `readFile` reads one of those files again,
 * `readDecodableFiles` leaves out the files that are not UTF-8 and names them.
 */
export class FolderWorkspace {
  /** Absolute path of the workspace root. */
  readonly root: string;
  private readonly skipNested: boolean;

  constructor(root: string, options: FolderWorkspaceOptions = {}) {
    this.root = resolve(root);
    this.skipNested = options.skipNestedWorkspaces === true;
  }

  /** Every workspace file. One that is not valid UTF-8 throws `invalid-encoding`. */
  async readFiles(): Promise<FileSet> {
    const { files, undecodable } = await this.readDecodableFiles();
    for (const error of undecodable.values()) throw error;
    return files;
  }

  /**
   * As `readFiles`, without failing on a file that is not valid UTF-8: such files are missing from
   * `files` and stand in `undecodable`, sorted by path, each with its `invalid-encoding` error. For
   * a caller that shows what it can read and names the rest (the VS Code language server).
   */
  async readDecodableFiles(): Promise<{
    readonly files: FileSet;
    readonly undecodable: ReadonlyMap<string, WorkspaceError>;
  }> {
    const paths = await this.list((path) => {
      if (!isWorkspaceFile(path)) return false;
      // A POSIX file name may contain `\` or control characters; such paths are not portable.
      if (!isNormalizedWorkspacePath(path)) {
        throw new WorkspaceError("invalid-path", `Unsupported file name: ${path}`, {
          path,
          reason: "unsupported-name",
        });
      }
      return true;
    });
    const contents = await mapLimit(paths, READ_CONCURRENCY, async (path) => {
      const bytes = await readFile(this.osPath(path));
      try {
        return decodeText(bytes, path);
      } catch (error) {
        if (error instanceof WorkspaceError && error.code === "invalid-encoding") return error;
        throw error;
      }
    });
    const files: [string, string][] = [];
    const undecodable = new Map<string, WorkspaceError>();
    for (const [index, path] of paths.entries()) {
      const content = contents[index] as string | WorkspaceError;
      if (typeof content === "string") files.push([path, content]);
      else undecodable.set(path, content);
    }
    return { files: toFileSet(files), undecodable };
  }

  /**
   * The texts of documents (`isDocumentFile`), sorted by path, as `GitWorkspace.readDocuments` lists
   * those of a commit: each with its content id, or why it cannot be read. Never throws for one of
   * them, whatever its bytes, size or name. The files are read one group at a time and not kept.
   */
  async readDocuments(contentId: ContentId): Promise<WorkspaceDocument[]> {
    const paths = await this.list(isDocumentFile);
    // One deleted since the folder was listed is not there any more.
    const documents = await mapLimit(paths, READ_CONCURRENCY, (path) =>
      // One that cannot be opened (no permission, locked) must not stop the rest.
      describe(path, this.osPath(path), contentId).catch(() => ({ path, ...UNDECODABLE_DOCUMENT })),
    );
    return documents.filter((document) => document !== undefined);
  }

  /** The texts of documents with their sizes in bytes, sorted by path; none is read. */
  async listDocuments(): Promise<WorkspaceFileInfo[]> {
    const paths = await this.list(isDocumentFile);
    const sizes = await mapLimit(paths, READ_CONCURRENCY, async (path) => {
      const info = await present(stat(this.osPath(path)));
      return info === undefined ? undefined : { path, size: info.size };
    });
    return sizes.filter((entry) => entry !== undefined);
  }

  /**
   * One text of a document as `readDocuments` lists it, or `undefined` when it would not: for a
   * caller that follows single changes (the VS Code language server). Throws when the file cannot be
   * opened, so the caller may keep what it knew.
   */
  async readDocument(path: string, contentId: ContentId): Promise<WorkspaceDocument | undefined> {
    if (!isDocumentFile(path)) return undefined;
    const file = await this.locate(path);
    return file === undefined ? undefined : describe(path, file, contentId);
  }

  /**
   * The text of one document, decoded as `readFile` decodes a file, or `undefined` when
   * `readDocuments` would not list it. Invalid UTF-8 throws `invalid-encoding`; the size is the
   * caller's to check (`readDocument`).
   */
  async readDocumentText(path: string): Promise<string | undefined> {
    if (!isDocumentFile(path)) return undefined;
    const file = await this.locate(path);
    const bytes = file === undefined ? undefined : await present(readFile(file));
    return bytes === undefined ? undefined : decodeText(bytes, path);
  }

  /** The files of the folder `wanted` accepts, sorted by path. */
  private async list(wanted: (path: string) => boolean): Promise<string[]> {
    const info = await stat(this.root).catch(() => undefined);
    if (!info?.isDirectory()) {
      throw new WorkspaceError("not-found", `Workspace directory not found: ${this.root}`, {
        path: this.root,
      });
    }
    const paths: string[] = [];
    await collect(this.root, "", paths, this.skipNested, wanted);
    return paths.sort(comparePaths);
  }

  /**
   * The text of one workspace file (a POSIX path relative to the root), decoded as `readFiles`
   * decodes it, or `undefined` when `readFiles` would not list it: missing, not a workspace file,
   * not normalized, inside `node_modules` or a dot-directory, a nested workspace with
   * `skipNestedWorkspaces` (a folder on the way holds `c4visual.json`), or a symbolic link on the
   * way. For a caller that read the folder once and follows single changes (the VS Code language
   * server). Invalid UTF-8 throws `invalid-encoding`, as in `readFiles`.
   */
  async readFile(path: string): Promise<string | undefined> {
    if (!isWorkspaceFile(path)) return undefined;
    const file = await this.locate(path);
    const bytes = file === undefined ? undefined : await present(readFile(file));
    return bytes === undefined ? undefined : decodeText(bytes, path);
  }

  /**
   * The OS path of the file at `path` when the folder's listings reach it: normalized, not inside
   * `node_modules`, a dot-directory or (with `skipNestedWorkspaces`) a nested workspace, and no
   * symbolic link on the way.
   */
  private async locate(path: string): Promise<string | undefined> {
    if (!isNormalizedWorkspacePath(path)) return undefined;
    const segments = path.split("/");
    const folders = segments.slice(0, -1);
    if (folders.some((name) => name.startsWith(".") || SKIPPED_DIRECTORIES.has(name))) {
      return undefined;
    }
    let current = this.root;
    for (const [index, name] of segments.entries()) {
      current = join(current, name);
      const info = await lstat(current).catch(() => undefined);
      const isFile = index === segments.length - 1;
      if (info === undefined || !(isFile ? info.isFile() : info.isDirectory())) return undefined;
      if (!isFile && this.skipNested && (await holdsWorkspaceConfig(current))) return undefined;
    }
    return current;
  }

  private osPath(path: string): string {
    return join(this.root, ...path.split("/"));
  }
}

/** The result of `reading`, or `undefined` when the file is not there (any more). */
async function present<T>(reading: Promise<T>): Promise<T | undefined> {
  try {
    return await reading;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

/** The document `path` in the file `file` (an OS path); `undefined` when the file is gone. */
async function describe(
  path: string,
  file: string,
  contentId: ContentId,
): Promise<WorkspaceDocument | undefined> {
  const info = await present(stat(file));
  if (info === undefined) return undefined;
  if (info.size > MAX_DOCUMENT_FILE_BYTES) return { path, ...LARGE_DOCUMENT };
  const bytes = await present(readFile(file));
  return bytes === undefined ? undefined : { path, ...describeDocument(bytes, contentId) };
}

/** A `c4visual.json` that is not a folder: the mark of a workspace root. */
function isConfigEntry(entry: { readonly name: string; isDirectory(): boolean }): boolean {
  return entry.name === WORKSPACE_CONFIG_FILE && !entry.isDirectory();
}

/** True when the folder `dir` (an OS path) holds `c4visual.json`: the root of a workspace. */
async function holdsWorkspaceConfig(dir: string): Promise<boolean> {
  const info = await lstat(join(dir, WORKSPACE_CONFIG_FILE)).catch(() => undefined);
  return info !== undefined && !info.isDirectory();
}

async function collect(
  root: string,
  dir: string,
  out: string[],
  skipNested: boolean,
  wanted: (path: string) => boolean,
): Promise<void> {
  const entries = await readdir(join(root, ...dir.split("/")), { withFileTypes: true });
  // A folder below the root with its own `c4visual.json` is another workspace.
  if (skipNested && dir !== "" && entries.some(isConfigEntry)) return;
  for (const entry of entries) {
    const path = dir === "" ? entry.name : `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".") || SKIPPED_DIRECTORIES.has(entry.name)) continue;
      await collect(root, path, out, skipNested, wanted);
    } else if (entry.isFile() && wanted(path)) {
      out.push(path);
    }
  }
}
