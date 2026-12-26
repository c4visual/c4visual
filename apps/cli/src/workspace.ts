import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import type { Locale } from "@c4visual/i18n";
import { contentIdOf, type DocumentList, documentList } from "@c4visual/model";
import {
  type FileSet,
  FolderWorkspace,
  GitWorkspace,
  WORKSPACE_CONFIG_FILE,
  WorkspaceError,
} from "@c4visual/workspace";
import { CliError } from "./errors";
import { resolveRef } from "./git-refs";
import { workspaceLocale } from "./locale";
import { workspaceFilePath } from "./paths";

/** What a compile takes (`compile(files, documents)`), read from a folder or a commit. */
export interface WorkspaceContent {
  /**
   * `c4visual.json`, `**\/*.c4v`, `**\/*.bpmn` with POSIX paths, sorted (`FolderWorkspace`, or
   * `GitWorkspace.readFiles` of the commit, with `--ref` on a folder in a clone that folder's
   * files by their paths in it).
   */
  readonly files: FileSet;
  /**
   * The texts of documents (spec §3) with their content ids, as the server lists them: never their
   * text, and one that cannot be read is marked, not refused.
   */
  readonly documents: DocumentList;
}

/** A workspace folder, or a commit of a git repository (`--ref`), read into memory. */
export interface LoadedWorkspace extends WorkspaceContent {
  /** Absolute OS path of the folder, as given (with `--ref`: the repository or a folder in it). */
  readonly root: string;
  /** `defaultLocale` of `c4visual.json`, if it is `de` or `en`. */
  readonly defaultLocale?: Locale;
  /** With `--ref`: the commit the files were read from. Absent for a folder. */
  readonly git?: GitSource;
}

/** The commit a `--ref` read came from. */
export interface GitSource {
  /** The revision as given (`main`, `origin/scenario/erp-2027`, `main~1`, a commit id). */
  readonly ref: string;
  /** The full commit id it resolved to. */
  readonly commit: string;
  /** The folder's path in the commit's tree (`examples/muster-fertigung`), `""` for all of it. */
  readonly folder: string;
  /** Absolute OS path of the repository: `root`, or the top level of the clone `root` lies in. */
  readonly repository: string;
}

/** The git repository of `--ref` and the folder of its trees that holds the workspace. */
export interface OpenedRepository {
  readonly workspace: GitWorkspace;
  /** The folder's path in the repository's trees, `""` for the whole tree (`OpenedFolder`). */
  readonly folder: string;
  /** Absolute OS path of the repository: the folder given, or the top level of its clone. */
  readonly path: string;
}

/** The files and documents of a folder. */
export async function readFolderContent(workspace: FolderWorkspace): Promise<WorkspaceContent> {
  const [files, documents] = await Promise.all([
    workspace.readFiles(),
    workspace.readDocuments(contentIdOf),
  ]);
  return { files, documents: documentList(documents) };
}

/** The files and documents of `folder` (`""` for the whole tree) at `commit`. */
export async function readCommitContent(
  workspace: GitWorkspace,
  commit: string,
  folder: string,
): Promise<WorkspaceContent> {
  const [files, documents] = await Promise.all([
    workspace.readFiles(commit, { folder }),
    workspace.readDocuments(commit, contentIdOf, { folder }),
  ]);
  return { files, documents: documentList(documents) };
}

/**
 * Reads a workspace folder through `FolderWorkspace`. Failures become a `CliError` (exit code 2);
 * `show` turns an absolute path into the one printed.
 */
export async function readWorkspace(
  root: string,
  show: (absolute: string) => string,
): Promise<LoadedWorkspace> {
  let content: WorkspaceContent;
  try {
    content = await readFolderContent(new FolderWorkspace(root));
  } catch (error) {
    throw readError(error, root, show);
  }
  const defaultLocale = workspaceLocale(content.files.get(WORKSPACE_CONFIG_FILE));
  return { root, ...content, ...(defaultLocale === undefined ? {} : { defaultLocale }) };
}

/**
 * Opens the git repository at `root` for `--ref` (`GitWorkspace.openFolder`): a bare repository,
 * a clone's `.git` folder, the top folder of a clone or a folder inside one, whose files
 * are then read from that folder of the commit's tree. Failures become a `CliError` (exit code 2).
 */
export async function openRepository(
  root: string,
  show: (absolute: string) => string,
): Promise<OpenedRepository> {
  try {
    const { workspace, folder, topLevel } = await GitWorkspace.openFolder(root);
    const path = topLevel === undefined ? root : await shownTopLevel(root, folder, topLevel);
    return { workspace, folder, path };
  } catch (error) {
    if (error instanceof WorkspaceError && error.code === "not-a-repository") {
      throw new CliError("cli.error.notRepository", { path: show(root) }, { cause: error });
    }
    throw readError(error, root, show);
  }
}

/**
 * The top level of the clone `root` lies in, as `root` names it (`root` without the folder's
 * segments) when that is the same directory: `topLevel` is a real path, whose letter case or
 * expanded short names (`RUNNER~1`) would print it absolute although it lies in the cwd.
 */
async function shownTopLevel(root: string, folder: string, topLevel: string): Promise<string> {
  const up = resolve(root, ...folder.split("/").map(() => ".."));
  const same = await realpath(up).then(
    (real) => real === topLevel,
    () => false,
  );
  return same ? up : topLevel;
}

/**
 * Reads the workspace files of the commit `ref` (any revision git understands, or a managed
 * branch name a clone has only as a remote-tracking branch: `resolveRef`) from the git repository
 * at `root` (`openRepository`). Failures become a `CliError` (exit code 2), also a revision
 * without a commit and a commit without the folder.
 */
export async function readGitWorkspace(
  root: string,
  ref: string,
  show: (absolute: string) => string,
): Promise<LoadedWorkspace> {
  const repository = await openRepository(root, show);
  const { commit, files, documents } = await readCommitFiles(repository, ref, show);
  const defaultLocale = workspaceLocale(files.get(WORKSPACE_CONFIG_FILE));
  return {
    root,
    files,
    documents,
    ...(defaultLocale === undefined ? {} : { defaultLocale }),
    git: { ref, commit, folder: repository.folder, repository: repository.path },
  };
}

/**
 * The commit of `ref` in `repository` and the files and documents of its folder; failures as
 * `readGitWorkspace` (`cli.error.unknownRef`, `cli.error.refFolderMissing`).
 */
export async function readCommitFiles(
  repository: OpenedRepository,
  ref: string,
  show: (absolute: string) => string,
): Promise<WorkspaceContent & { readonly commit: string }> {
  const { workspace, folder, path } = repository;
  let commit: string | null;
  try {
    commit = await resolveRef(workspace, ref);
  } catch (error) {
    throw readError(error, path, show);
  }
  if (commit === null) throw new CliError("cli.error.unknownRef", { ref, path: show(path) });
  try {
    return { commit, ...(await readCommitContent(workspace, commit, folder)) };
  } catch (error) {
    if (error instanceof WorkspaceError && error.code === "not-found" && "path" in error.details) {
      throw new CliError(
        "cli.error.refFolderMissing",
        { ref, commit, folder, path: show(path) },
        { cause: error },
      );
    }
    // A file of a commit has no OS path: it is named by its path in the commit's tree.
    throw readError(error, path, show, (file) => treePath(folder, file));
  }
}

/** The path in the commit's tree of the workspace file `file` of `folder`. */
export function treePath(folder: string, file: string): string {
  return folder === "" ? file : `${folder}/${file}`;
}

function readError(
  error: unknown,
  root: string,
  show: (absolute: string) => string,
  showFile: (file: string) => string = (file) => show(workspaceFilePath(root, file)),
): CliError {
  if (error instanceof WorkspaceError) {
    const file = error.details.path;
    switch (error.code) {
      case "not-found":
        return new CliError("cli.error.notFound", { path: show(root) }, { cause: error });
      case "invalid-encoding":
        return new CliError(
          "cli.error.encoding",
          { path: file === undefined ? show(root) : showFile(file) },
          { cause: error },
        );
      case "invalid-path":
        return new CliError("cli.error.fileName", { path: file ?? "" }, { cause: error });
      default:
        return new CliError(
          "cli.error.read",
          { path: show(root), reason: error.message },
          { cause: error },
        );
    }
  }
  return new CliError("cli.error.read", ioErrorParams(error, root, show), { cause: error });
}

/** `{ path, reason }` of a Node IO error (`EACCES`, `ENOTDIR`, …). */
export function ioErrorParams(
  error: unknown,
  fallbackPath: string,
  show: (absolute: string) => string,
): { readonly path: string; readonly reason: string } {
  const details = error as { readonly path?: unknown; readonly code?: unknown };
  const path = typeof details.path === "string" ? details.path : fallbackPath;
  const reason =
    typeof details.code === "string"
      ? details.code
      : error instanceof Error
        ? error.message
        : String(error);
  return { path: show(path), reason };
}
