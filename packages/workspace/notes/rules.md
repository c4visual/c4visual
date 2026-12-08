# Rules

- Run git with `child_process.spawn`/`execFile` and argument arrays (`src/git/run-git.ts`). Never use
  a shell or interpolated command strings. Validate every ref name with `checkRefName` /
  `isValidRefName` (`src/git/refs.ts`): git's check-ref-format(1) rules in-process, no
  `git check-ref-format` process. It refuses at least what git refuses (`test/ref-names.test.ts`
  runs a table through both); when a rule is in doubt, it refuses.
- Git processes are the main cost of a write, above all on Windows. Never start one per file or per
  folder: batch through one process (`--stdin-paths`, `--batch`, `cat-file --batch`).
- **No working tree, ever.** Don't use porcelain commands that need one. No index either: trees are
  built with `mktree` from the parent's `ls-tree` listing.
- Paths inside a workspace are POSIX and relative. Normalize Windows paths at the boundary; reject
  `..` segments and absolute paths.
- **A git name is bytes.** A tree entry whose path is not valid UTF-8 (a Latin-1 `ü`) has no
  text: the `ls-tree` parsers give it `rawPath` (its bytes) beside the lossy `path`, in which two
  different names may read alike. `editTree` keys such an entry by its bytes and `writeTrees`
  writes the name back as bytes, so `commit` and `commitMerge` never rename, drop or refuse it;
  an edit's own paths are normalized text and never name one. A workspace file with such a path
  is an unsupported name (`workspaceEntries`: `invalid-path`, `reason: "unsupported-name"`, so
  the server refuses a push that brings one as `unreadable`); any other file with one is ignored
  by reads, like a README. A new consumer of a listing skips or refuses entries with `rawPath`
  and never compares their `path`. The diff and merge parsers (`parseDiffTreeEntries`,
  `parseMergeTree`, `parseRenames`) still decode such a path lossily: their paths are reported,
  never written to a tree.
- **Path rules are a deliberate copy** (the maintainer's decision):
  `normalizeWorkspacePath` and `isNormalizedWorkspacePath` (`src/paths.ts`) re-implement the `..`,
  `.git` (any letter case, and git's NTFS/HFS+ aliases such as `.git.`, `git~1` and the stream
  `.git::$INDEX_ALLOCATION`),
  absolute-path, drive-letter and control-character rules of model's `isSafeWorkspacePath`. The
  callers check paths with model first; this copy is the second line of defence, so workspace
  stays without internal dependencies. Model is stricter on two points
  only: a `:` that is no drive letter (Windows streams; there is no working tree here for one to
  land in) and `MAX_PATH_LENGTH` (a limit of the API). Change a rule in both places:
  `apps/server/test/path-rules.test.ts` (the one package that depends on both) runs one shared
  list of paths through model's check, this one and the server's `normalizeWorkspacePath`, and
  expects the same answers, and pins the two model-only rules. The names Windows cannot check out
  (device names such as `con` or `aux.c4v`, `< > " | ? *`, a trailing dot or space) and case
  twins are **not** part of this copy: they are write-side rules of model
  (`isPortableWorkspacePath`, `findCaseTwin`) that the callers apply to what a change writes, and
  workspace must keep reading and deleting such a path, so it can be moved away. The same test
  pins that with a separate list.
- The commit author and committer are the authenticated user (name + email) passed in by the
  caller. Never rely on global git config: every git process drops inherited `GIT_*` variables and
  sets `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`. Use the literal `/dev/null`: Git for
  Windows rejects Node's `os.devNull` (`\\.\nul`).
- Text files are stored with LF line endings.
- Return plain data (`FileSet`, commit ids, conflicts). No HTTP or auth concerns here: `service`
  hands back streams, the server speaks HTTP around them and decides who may fetch or push.
- Never widen `GIT_SERVICE_CONFIG_KEYS` with a key that runs a program
  (`uploadpack.packObjectsHook`, `core.sshCommand`, `core.fsmonitor`, `*.command`, …), and never
  let a service inherit the server's environment.
- A pack service names its own repository safe (`-c safe.directory=<gitDir>`, `serviceArgs`, #378),
  because it is the one process that cannot take `--git-dir` and git refuses a repository
  directory of another owner there. Never `*`, never a caller's value, never another path, and
  never by reading system or global config again (notes/public-api.md, `service`).
