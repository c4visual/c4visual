# Tests

- Every test creates a temporary bare repo (`git init --bare` in a temp dir) and cleans up. Never
  touch the developer's real repositories.
- Concurrency test: two writers on the same ref → exactly one CAS failure.
- A `beforeAll` fixture history is written with `importHistory` (`test/helpers.ts`): one
  `git fast-import` for all commits and extra branches instead of about seven git processes per
  `mustCommit`, so the hook stays well inside its 10 s on a loaded CI machine. With
  `GitWorkspace.init` the whole fixture is two git processes (under parallel full runs the
  hooks of `find-trailer` and `proposal-refs` took 0.5-2 s). Tests of `commit` itself, and tests
  that move a ref, still use `mustCommit`.
- `test/maintenance.test.ts`: `maintain` below and past git's default threshold (28
  file contents whose blob ids start with `17`, the directory git samples, instead of thousands
  of commits), a leftover `main.lock` and `packed-refs.lock` (`git-failed` `locked` after
  exactly two `update-ref`, a lock released before the retry, git's three "Permission
  denied" messages for a file another process is replacing, retried for reads and updates, a ref
  that really moved stays a conflict) and `removeStaleLocks`.
- `test/proposal-refs.test.ts` builds one repository per file (`beforeAll`) for ancestry,
  `changedPaths`, `deleteBranch` (incl. a delete race, and `main` refused while a `proposal/*`
  branch is deleted) and archive refs; tests that delete or archive use branch and ref names of
  their own.
- `test/merge-tree.test.ts` builds one repository per file (`beforeAll`) with a clean and a
  conflicting proposal against `main`: clean merges incl. non-workspace files, content,
  modify/delete and add/add conflicts, deterministic tree ids, resolutions, refusals, a merge race
  with exactly one conflict, CAS on both heads, and a `.bpmn` that git merges cleanly but
  `wholeFile` reports as a conflict; `readTreeEntries` and `readBlobs` on a conflicted merge tree
  (a README, a directory and a missing path absent; binary `null`, BOM and CRLF dropped);
  `blobSizes` (stored bytes, a tree and a missing id absent).
  `git-too-old` uses a runner that fakes `git version`; the
  `-z` parser's rename and file/directory kinds are unit-tested.
- `test/merge-tree-renames.test.ts` builds one repository per file (`beforeAll`) with directory
  renames and a moved `.bpmn`: a directory split and a collision (exit 1 without stages) become
  `rename` conflicts on the files left behind, resolved by taking a side, in both merge
  directions; a `.bpmn` moved and changed on one side, changed in place on the other is one
  whole-file conflict at the new path (either side taken gives one whole version there), a
  pure move against an in-place change merges cleanly, and of a `.bpmn` both sides moved to the
  same path, one side's change merges cleanly while changes on both are a whole-file conflict;
  the stage-less message and `diff-tree -M` parsers are unit-tested.
- `test/git-transport.test.ts`: the config and environment allow-lists as unit tests; one
  repository per file (`beforeAll`) served by a minimal `node:http` relay
  (`test/git-http-relay.ts`) for a real clone over v0 and v2 (hidden refs not advertised), a push
  whose `pre-receive` (`test/fixtures/pre-receive.mjs`, via `core.hooksPath`) calls the relay
  back, which reads the pushed tip with `quarantined` while the repository alone can't see it, and
  a refused push whose objects and quarantine are gone. The hook's environment has the
  `C4V_GIT_*` variables and none of the test process's secrets. A hand-made quarantine below
  `objects/` tests visibility and the path refusal (incl. a junction/symlink pointing outside).
- `test/git-foreign-owner.test.ts`: the pack services on a repository directory of another owner
  (#378). No test can change an owner without root, so the file mocks `node:child_process` and adds
  `GIT_TEST_ASSUME_DIFFERENT_OWNER=1` (the variable of git's own tests, as old as
  `safe.directory`) to exactly the processes started with `--stateless-rpc`; what they start
  inherits it. A control runs `receive-pack` without the setting and expects git's "detected
  dubious ownership" (it needs a git that checks ownership in the pack services: 2.45.1, or a
  maintenance release with that fix such as 2.39.4; `upload-pack` is no control, since git 2.46
  and 2.47 refuse it too but the 2.56 of CI's Linux runners serves any owner's); then clone and `ls-remote` over v0 and v2, a
  push through `pre-receive`, and a repository opened through a junction or symlink.
- `test/non-utf8-names.test.ts`: trees built from raw bytes with `git mktree -z` (pairs of Latin-1
  names that decode to the same text, at the root, in `catalog/` and as directories): a commit
  to the same directory and to the root and a merge commit with a resolution keep every such
  entry byte for byte; reads ignore one that is no workspace file and refuse a workspace file
  (`invalid-path`, `unsupported-name`). The push refusal is in
  `apps/server/test/git-push-rules.test.ts`.
- `test/find-trailer.test.ts`: one repository per file with trailers on three branches, a body
  line that is no trailer and a longer value (`70` for `7`); `trailersBetween` over a range
  (oldest first, several values on one commit, none outside the range); `commitCount` over the
  same history (a range, the whole history, unrelated histories).
- `test/git-dates.test.ts`: raw commit objects (`hash-object --literally`) with author and
  committer seconds past year 9999 and past what a `Date` holds read as the epoch in
  `listRefHeads` and `readCommit`; a date in a four-digit year stays exact.
- `test/local-repository.test.ts`: one bare repository and a `git clone` of it per file;
  `open` with `nonBare` on the bare repository, the clone's `.git` and its top level (an
  uncommitted file stays out; a recording runner pins the explicit `--git-dir`, also for a folder
  inside the working tree), the refusals (a folder inside the working tree with its `topLevel`
  and `folder`, a folder inside a git directory, a plain folder, a file, a missing path),
  `openFolder` and reading a folder (the clone's folders, nested ones without commits, the
  refusals; `readFiles`/`listFiles` with `folder`, a missing folder or a file there `not-found`
  with the path, folders off the rules `invalid-path`), and
  `resolveRevision` (branches, tags, `HEAD`, `~`, abbreviated ids, remote-tracking refs; `null`
  for unknown revisions, trees, option-like and control-character input); `listRemoteBranches`
  (two remotes, `origin/HEAD` left out, none in the bare repository).
- Process-count test (`test/git-processes.test.ts`): a recording `GitRunner` around
  `processGitRunner` lists the commands of a commit, for 1 and for 40 files in 40 folders; giving
  one command an unknown option makes the real git fail (cleanup, no ref moved). `init` is pinned
  at one process (`init`) and hands its runner on to the workspace. Reads by full object id
  start git once per workspace (`readFiles`, `readCommit`, `listFiles`, `readFile`, a
  folder, `changedPaths`/`changedEntries`, `mergeBase`, `isAncestor`, `readTree`,
  `readTreeEntries`, `readBlobs`, `blobSizes`, `readFileVersions` with two processes for any
  number of commits; a commit on a parent read before has no `cat-file` and no
  `ls-tree`; a commit a ref listing named or the workspace wrote needs no type check), reads
  by ref name list the refs every time, a missing object is asked again once written, and
  `objectCacheBytes: 0` keeps nothing; `resolveAll`, `listRefs` and `listRefHeads` take one
  `for-each-ref` and two concurrent reads of an object one `cat-file`;
  `test/object-cache.test.ts` pins the bound and the
  eviction order. A gated runner holds back
  every answer and pins that all processes of a commit but `commit-tree` and `update-ref` have
  started meanwhile.
- `test/mirror.test.ts` (ADR-0031): the URL, credential and environment checks and the sanitiser
  as unit tests; one source and one remote repository per file (`beforeAll`), the remote served
  over https by the test relay (`startRelay` with `tls`, `requireAuthorization`, `redirectTo`,
  `hang`; it records each request's `Authorization`) with the test CA of
  `test/fixtures/mirror-tls/` (README there: test-only, valid until 2126, how to make new ones).
  One push per test: the mirrored refs forced and pruned (the remote's own `main` overwritten, a
  stale scenario pruned, its other branch and tag kept, no `proposal/*`, `refs/archive/*` or other
  branch, the annotated tag intact, every request with the header); a refused token (message
  with the host only, no token or base64); a CA file that does not vouch for the remote
  (`other-ca.pem`); a redirect not followed (the other relay gets no request); a hanging remote
  killed by the timeout and by the signal; on Linux only, the same killed at its deadline and,
  once its helper is connected, by the signal, after which `/proc` lists no `remote-https`
  process for the relay's URL; a repository without `main` (no request). No test
  opens a `file`, `ssh` or plain `http` transport; an `http` URL is refused before git starts.
  `apps/server/test/mirror.test.ts` uses the same relay and CA; `startRelay` also takes a
  function for the repository, read at each request, so that file keeps one relay and gives each
  test its own remote.

### Scenario archive metadata and restoration

`archiveBranch` optionally writes a hidden annotated object using the supplied trusted `tagger`
and `message`, then atomically creates the archive ref and CAS-deletes the branch. Other callers
keep their direct-commit archives. `listRefHeads` exposes the peeled head and tagger date; legacy
raw commits have no archive date. An object written before a refused transaction changes no ref.
`restoreBranch(name, archive, expectedCommit)` reads the exact raw source object, verifies that
object and creates the absent branch in one `update-ref` transaction. A same-head replacement of
the source is still a conflict. It never moves/deletes the archive or overwrites an active name.
Real Git regressions: `test/archive-restore.test.ts` covers generations, legacy dates, name/race
refusals and interruption on both sides of the atomic transaction. ADR-0004 records the narrow
private-list amendment; advertisements, normal ref lists and mirror boundaries remain unchanged.
