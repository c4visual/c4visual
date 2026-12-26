# @c4visual/workspace

Reads and writes company workspaces: plain folders (`FolderWorkspace`) and the server's bare git
repository (`GitWorkspace`: plumbing commits, refs with compare-and-swap, merges, smart-HTTP pack
services, the push mirror) ([ADR-0004](../../docs/adr/0004-app-managed-git-repository.md),
[overview §5](../../docs/architecture/overview.md#5-storage-and-versioning-packagesworkspace)).
Node only, no internal dependencies; needs **git ≥ 2.38** on `PATH` (`mergeTree` throws
`git-too-old` below that). It returns plain data and never handles HTTP, auth or who may do what.

## Rules

- Run git with `child_process.spawn`/`execFile` and argument arrays (`src/git/run-git.ts`); never a
  shell or interpolated command strings.
- Validate every ref name with `checkRefName` / `isValidRefName` (`src/git/refs.ts`): git's
  check-ref-format rules in-process, no `git check-ref-format` process; refuse at least what git
  refuses (`test/ref-names.test.ts` runs a table through both); when in doubt, refuse.
- Git processes are the main cost of a write (above all on Windows): never one per file or folder;
  batch through one process (`--stdin-paths`, `--batch`, `cat-file --batch`). A commit takes a fixed
  number of processes however many files it holds; `test/git-processes.test.ts` pins the
  counts, the once-per-object reads and which processes wait.
- **No working tree, ever**, and no index: no porcelain that needs one; trees are built with
  `mktree` from the parent's `ls-tree` listing. With `nonBare` (a clone, CLI only) the working tree
  and index are still never read or updated; the server never passes it.
- Commits use plumbing + `update-ref <ref> <new> <old>` as compare-and-swap; the caller retries.
  CAS conflicts (`RefConflict`) are results, never errors, and always mean a ref holds another
  value; a lock file in the way is retried once, then `git-failed` with `reason: locked`.
  A failed commit moves no ref and leaves at most unreachable objects.
- `update-ref` after `commit-tree` stays a plain `run` through the `GitRunner`: the server's tests
  wrap the runner and follow or delay exactly that run.
- Every git process of a `GitWorkspace` starts through the `GitRunner` (`processGitRunner` by
  default); only the streaming services and the mirror push bypass it.
- Paths inside a workspace are POSIX and relative: normalize Windows paths at the boundary, reject
  `..` segments and absolute paths.
- **Path rules are a deliberate copy** of model's `isSafeWorkspacePath` in `src/paths.ts`, the second line of defence so workspace stays without internal
  dependencies. Change a rule in both places; `apps/server/test/path-rules.test.ts` runs one shared
  list through both and pins model's two extra rules (`:` that is no drive letter,
  `MAX_PATH_LENGTH`). Windows-unportable names and case twins are **not** part of the copy:
  workspace must keep reading and deleting such paths.
- Author and committer are the authenticated user passed in by the caller; never rely on global git
  config: every git process drops inherited `GIT_*` and sets `GIT_CONFIG_NOSYSTEM=1`,
  `GIT_CONFIG_GLOBAL=/dev/null` (the literal `/dev/null`; Git for Windows rejects `os.devNull`).
- Text files are stored with LF line endings; reads decode UTF-8 without BOM, LF.
- Return plain data (`FileSet`, commit ids, conflicts). No HTTP or auth here: `service` hands back
  streams, the server speaks HTTP around them and decides who may fetch or push.
- Never widen `GIT_SERVICE_CONFIG_KEYS` with a key that runs a program (`uploadpack.packObjectsHook`,
  `core.sshCommand`, `core.fsmonitor`, `*.command`, …), and never let a service or the mirror push
  inherit the server's environment (minimal env; caller vars only `C4V_GIT_[A-Z0-9_]+`); anything
  else throws `invalid-option` before a process starts.
- Push mirror (ADR-0031): exactly `MIRROR_REFSPECS` (`main`, `scenario/*`,
  `snapshot/*`; never `proposal/*`, `refs/archive/*`, demo refs or `--mirror`), `https://` only; the
  token is never an argument, in the URL or in a file, only a `GIT_CONFIG_*` header; inherited proxy
  variables never reach the push; stderr is sanitised. A failed push is a result, not an error.
- Demo refs (`refs/demo/<name>`, ADR-0035) are created once, create-only; no method moves or
  deletes one.
- `deleteBranch` and `archiveBranch` refuse the branch `HEAD` names (`protected-branch`);
  which other branches to delete is the caller's rule.
- `removeStaleLocks` only for a caller that knows no git process writes now (the server's startup).
- Errors: `WorkspaceError` with a stable `code` + `details`; the caller maps them to i18n.
- Tests: every test creates a temporary bare repo and cleans up; never touch the developer's real
  repositories. Prefer one repository per file (`beforeAll`, fixture history via `importHistory` in
  `test/helpers.ts`); tests that delete or archive use their own names. No test opens a
  `file`, `ssh` or plain `http` transport.
- The test relay and CA (`test/git-http-relay.ts`, `test/fixtures/mirror-tls/`) are also used by
  `apps/server/test/mirror.test.ts`, which depends on them.

## Map

- `src/index.ts`: the public API.
- `src/file-set.ts`: `FileSet`, `isWorkspaceFile`, `isDocumentFile` and the documents' content ids, path
  sort, LF conversion.
- `src/paths.ts`: `normalizeWorkspacePath`, `isNormalizedWorkspacePath` (the copied path rules).
- `src/folder-workspace.ts`: `FolderWorkspace` (directory → `FileSet`).
- `src/errors.ts`: `WorkspaceError`, `GitCommandError`, error codes.
- `src/concurrency.ts`: `mapLimit`.
- `src/git/git-workspace.ts`: `GitWorkspace` (reads, commits, refs, ancestry, diffs, trailers,
  maintenance).
- `src/git/run-git.ts`: `GitRunner`, `processGitRunner`, `runGitWithDeadline`.
- `src/git/refs.ts`: ref-name checks.
- `src/git/objects.ts`, `src/git/tree-edit.ts`, `src/git/object-cache.ts`: listing/`cat-file`
  parsers, tree edits for commits, the bounded object memory.
- `src/git/merge-tree.ts`: `mergeTree` and its conflict parser.
- `src/git/service.ts`, `src/git/quarantine.ts`: smart-HTTP pack services, the `pre-receive`
  quarantine reader.
- `src/git/mirror.ts`: `pushMirror`, URL/proxy checks, sanitiser.
- `src/git/types.ts`, `src/git/version.ts`: request/result types; `gitVersion` parsing.
- `test/`: one file per area; `helpers.ts`, `git-http-relay.ts`, `http-proxy.ts`, `fixtures/`.

## Notes

- [Owns](notes/owns.md): read before changing what the package does: commit plumbing and its
  process order, branches/tags/archive and demo refs, the object memory, merges, pack services and
  the mirror.
- [Public API (`src/index.ts`)](notes/public-api.md): read before changing any exported method's
  signature, results, errors or git commands (`FileSet`, `FolderWorkspace`, `GitWorkspace` reads,
  `commit`, ref methods, `mergeTree`/`commitMerge`, `service`, `quarantined`, `pushMirror`,
  `GitRunner`).
- [Rules](notes/rules.md): read before changing how git is run, ref-name or path checks, the git
  environment or the service config allow-list (full wording of the rules above).
- [Tests](notes/tests.md): read before changing or adding a test file (fixtures, process-count,
  merge, transport, mirror and local-repository tests) or archive metadata and restoration
  (`archiveBranch` annotation, `restoreBranch`).
