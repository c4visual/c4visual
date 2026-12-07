/**
 * Stable error codes of this package. Callers (server, CLI) map them to localized messages;
 * `details` carries the parameters (path, ref, …).
 */
export type WorkspaceErrorCode =
  /**
   * A workspace path is empty, absolute, contains a `..` segment or a `.git` segment (any letter
   * case, or one of its NTFS/HFS+ aliases such as `.git.` or `git~1`), or has control
   * characters; a workspace file in a tree has such a name or one that is not valid UTF-8
   * (`reason: "unsupported-name"`); or a quarantine directory lies outside the repository's `objects/`
   * (`reason: "outside-objects"`).
   */
  | "invalid-path"
  /** A ref, branch or tag name is malformed or outside its namespace. */
  | "invalid-ref"
  /** A commit id is not a full hexadecimal object id. */
  | "invalid-commit-id"
  /** An author, committer or tagger name or email is empty or contains `<`, `>` or newlines. */
  | "invalid-identity"
  /** A commit or tag message is empty. */
  | "invalid-message"
  /** The same path is both upserted and deleted, or listed twice after normalization. */
  | "invalid-changes"
  /** A change needs a file where a directory is (or the other way round). */
  | "path-conflict"
  /**
   * `deleteBranch` was asked to delete the branch the repository's `HEAD` names (`main`): no
   * caller may delete the default branch, whatever value it expects.
   */
  | "protected-branch"
  /**
   * A ref, commit or directory does not exist, or a folder of a commit's tree does not
   * (`readFiles`/`listFiles` with `folder`: `details.path`).
   */
  | "not-found"
  /**
   * The directory is not a bare git repository (with `open`'s `nonBare`: neither a git directory
   * nor the top level of a working tree; `details.topLevel` names the top level it lies in and
   * `details.folder` the folder's path in the trees).
   */
  | "not-a-repository"
  /** A workspace file is not valid UTF-8. */
  | "invalid-encoding"
  /**
   * A git service option is not allowed: an unknown service, a config key off the allow-list, an
   * environment variable outside `C4V_GIT_*`, or a value with a newline or NUL.
   */
  | "invalid-option"
  /** A merge commit was requested while a conflicted path has no resolution. */
  | "unresolved-conflict"
  /** The git executable is older than an operation needs (`git merge-tree --write-tree`: 2.38). */
  | "git-too-old"
  /** The git executable could not be started or failed unexpectedly. */
  | "git-failed";

/** Error thrown by `FolderWorkspace` and `GitWorkspace`. CAS conflicts are results, not errors. */
export class WorkspaceError extends Error {
  readonly code: WorkspaceErrorCode;
  readonly details: Readonly<Record<string, string>>;

  constructor(
    code: WorkspaceErrorCode,
    message: string,
    details: Readonly<Record<string, string>> = {},
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "WorkspaceError";
    this.code = code;
    this.details = details;
  }
}

/** A git process exited with an unexpected status. */
export class GitCommandError extends WorkspaceError {
  readonly args: readonly string[];
  readonly exitCode: number | null;
  readonly stderr: string;

  constructor(args: readonly string[], exitCode: number | null, stderr: string) {
    const command = args[0] ?? "";
    super("git-failed", `git ${command} failed (exit ${exitCode}): ${stderr.trim()}`, {
      command,
      exitCode: String(exitCode),
    });
    this.name = "GitCommandError";
    this.args = args;
    this.exitCode = exitCode;
    this.stderr = stderr;
  }
}
