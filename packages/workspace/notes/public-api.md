# Public API (`src/index.ts`)

- `FileSet = ReadonlyMap<string, string>`: POSIX path → UTF-8 text with LF, sorted by path (same
  shape as in `model`, declared locally). Workspace files: `c4visual.json`, `**/*.c4v`, `**/*.bpmn`
  (`isWorkspaceFile`). `normalizeWorkspacePath` is the boundary check for incoming paths.
  `toStoredText(text)` is a text as reads return it (no leading BOM, LF): what the server
  compares, compiles and commits, so a commit's blob, its reads and its compile agree.
- **Texts of documents** (`isDocumentFile`: `*.md` below `catalog/` and `departments/<id>/`, ADR-0049) are
  workspace files, but never in a `FileSet`. `FolderWorkspace.readDocuments(contentId)` and
  `GitWorkspace.readDocuments(rev, contentId, { folder? })` list them (`WorkspaceDocument { path, id,
  unreadable? }`, sorted), and `readTreeDocuments(tree, contentId)` those of a tree. The caller passes
  `contentIdOf` of `@c4visual/model`, so this package keeps no dependency and there is one function. A
  text that is not UTF-8 (`encoding`) or above 1 MiB (`size`) is marked, and none of them ever throws.
  `describeBlobs(oids, contentId)` answers by blob: git's id where the bytes are the stored text, else
  (CRLF, BOM, a SHA-256 repository) the computed one. Each blob is read once, outside the memory of
  objects, and only the answer is kept, so many documents never displace the `.c4v` files.
  `documentPaths(rev)` reads no blob. `readFile` and `readFileVersions` answer their texts too, and
  `listFiles` names them with the workspace files. A folder's list marks a file it cannot open
  (`encoding`); reading that one alone throws. In a folder `readDocument(path, contentId)` lists one
  again, `readDocumentText(path)` reads it and `listDocuments()` gives paths and sizes; the folder's
  `readFile` stays with the workspace files.
- `commitParents(rev)` → `Map<commit, parents>`: every commit `rev` reaches (one `rev-list --parents`).
- `new FolderWorkspace(root, options?).readFiles()`: skips symlinks, `node_modules` and
  dot-directories. `skipNestedWorkspaces: true` also skips a nested workspace: a folder below the
  root that holds its own `c4visual.json` (not a folder of that name), with everything in it.
  Only the VS Code language server sets it; by default (the CLI) such a folder is read as
  `GitWorkspace` reads it, so a folder read and a ref read agree. `readFile(path)` reads one of
  those files again (`undefined` for a path `readFiles` would not list), for a caller that follows
  single changes (the VS Code language server). `readDecodableFiles()` is `readFiles` without
  failing on a file that is not UTF-8: `{ files, undecodable }`, the latter path →
  `invalid-encoding` error, sorted; `readFiles` throws the first of them.
- `GitWorkspace.init(dir, options?)` / `GitWorkspace.open(dir, options?)` (`gitBinary`, `runner`,
  `objectCacheBytes`; `init` also `initialBranch`). `init` is one git process (`git init --bare`); `open` checks the
  directory with `rev-parse --is-bare-repository`. `init` expects a missing or empty
  directory (as `openRepository` guarantees); unlike `open`, it does not verify the result.
  `open(dir, { nonBare: true })` (`OpenOptions`, the CLI's `--ref`) also takes a clone: its
  git directory (`.git`) or the top level of its working tree: `rev-parse --absolute-git-dir`
  with `--git-dir=<dir>`, then with `--git-dir=<dir>/.git`. The explicit `--git-dir` skips git's
  discovery and its ownership check, which ignores `safe.directory` without a global config, so
  a CI container user who does not own the checkout can open it. When both fail, each ancestor of
  `dir`'s real path that has a `.git` entry is tried the same way (`--git-dir=<ancestor>/.git`,
  nearest first, never discovery): a folder inside a working tree throws `not-a-repository` with
  `details.topLevel` and `details.folder`, a missing one `not-found`.
  `GitWorkspace.openFolder(dir, options?)` opens that same repository instead and returns
  `OpenedFolder { workspace, folder, topLevel? }`: `folder` is `dir`'s path in the trees (the way
  down from the top level to the real path, so in the file system's letter case), `""` for what
  `open` with `nonBare` takes; a folder with a `.git` segment (inside a git directory) is
  `not-a-repository`.
  `gitDir` is then the clone's git directory; the working tree and index are never read or
  updated (a commit to the checked-out branch would leave them behind). The server never passes
  it. Then:
  - `resolve(rev)` → commit id | `null`; `readCommit(rev)`; `readFiles(rev, { folder? })`. A
    `rev` is a full commit id, a full ref name, or a short name (branch first, then tag).
    `resolveAll(revs)` → each rev's commit id | `null`, in order: one `for-each-ref` for all ref
    names and one `cat-file --batch` for the ids it does not know (the server reads a
    proposal's branch and its target together).
    `folder` (`FolderOptions`; also on `listFiles`) reads only that folder of the tree, by
    the paths in it: one more `cat-file --batch-check` of `<commit>:<folder>` for the folder's
    tree id, which `ls-tree` then lists. A folder off the path rules (not normalized, `..`, `.git`)
    is `invalid-path`; a tree without a folder there (none, or a file) is `not-found` with
    `details.path` (a missing commit has only `details.rev`). A workspace file whose path is
    unsupported (control characters, a `.git` segment, bytes that are not valid UTF-8) is
    `invalid-path` with `reason: "unsupported-name"` from `readFiles`, `listFiles` and `readTree`;
    for a path that is not UTF-8, `details.path` is its lossy decoding. `readTree(tree)` reads
    the workspace files of a tree id (e.g. a merge result) through the same code as `readFiles`.
    `readTreeEntries(tree, paths)` → `Map<path, MergeStage>`: the files (mode and blob id) at
    `paths` in a tree, any path (also outside the workspace layout) and symlinks too; one
    `ls-tree -r -t -z`. `readBlobs(oids)` → `Map<oid, string | null>`: blob texts by id with one
    `cat-file --batch`, decoded as `readFiles` decodes (UTF-8 without BOM, LF), `null` for a blob
    that is not UTF-8, an id without a blob absent. The server reads conflict texts with them by
    `MergeStage.oid`, so a README, a rename and a file/directory conflict have both texts.
    `blobSizes(oids)` → `Map<oid, number>`: the stored bytes of each blob without its content, of
    one read before from memory, of the rest from one `cat-file --batch-check` (kept when no id
    is missing), an id without a blob absent; the server checks conflict texts against its limit
    with it before `readBlobs`.
  - `listFiles(rev)` → `WorkspaceFileInfo[]` (`{ path, size }`, sorted): the paths `readFiles`
    returns with their blob sizes from one `ls-tree -r -l -z`, no blob read. `size` is the
    stored blob's bytes, so CRLF or a BOM counts; for the LF blobs the app writes it equals the
    UTF-8 bytes of the returned text. `readFile(rev, path)` → `string | null`: one workspace file,
    decoded as `readFiles` decodes, from one `--literal-pathspecs ls-tree` of that path and one
    `cat-file`; `null` for no such file, a directory, a symlink, a submodule or a path that
    is no normalized workspace file path. Both throw `not-found` for an unknown `rev`.
    `readFileVersions(commits, paths, maxBytes)` → `Map<"<commit>:<path>", string>`: the same
    files at many commits (full ids) with one `cat-file --batch-check` and one `cat-file --batch`
    of the distinct blobs (at most `maxBytes`). What it cannot answer (no file, no commit, no
    UTF-8, past the bytes) is absent: ask `readFile`. A symlink's text is the path it names. The
    server's „Statusverlauf“ reads a page of history with it.
  - `resolveRevision(rev)` → commit id | `null`: any revision git understands (`HEAD`,
    `origin/main`, `main~1`, an abbreviated id; annotated tags peeled), one `rev-parse --verify
    --quiet --end-of-options <rev>^{commit}`, so a `rev` is never read as an option. An empty
    `rev` or one with a control character is `null` without git. For revisions a person types
    (the CLI's `--ref`); the server keeps `resolve`.
  - `commit({ ref, expectedParent, changes: { upsert, delete }, author, committer?, message,
    beforeRefUpdate?, receiptId? })` →
    `{ status: "committed", commit, tree }` or a `RefConflict` (`{ status: "conflict", ref,
    expected, actual }`, where `ref` is the full name of the ref that did not match).
    `beforeRefUpdate(commit)` (also on `commitMerge`) runs once the commit object is written and
    before the ref moves; a throw is the call's and leaves the ref (the server records a
    proposal's write intent there).
    When the server supplies a receipt UUID, the branch update and the private receipt ref
    are written in one Git transaction. After recording the commit in SQL, the server calls
    `removeCommitReceipt(id, commit)`, which checks the expected object before deleting it.
    `expectedParent: null` = the branch must not exist yet (first commit).
    A `RefConflict` always means a ref holds another value. A lock file in the way of a
    ref update (`refs/heads/main.lock`, `packed-refs.lock`: another git process writes, or a
    killed one left it) is no conflict: every ref update (`commit`, `commitMerge`,
    `createBranch`, `fastForwardBranch`, `deleteBranch`, `createRef`, `createDemoRefs`,
    `archiveBranch`, `createTag`) runs once more after git's own lock timeout, and when the
    lock is still there and the refs hold what was expected it throws `git-failed` with
    `details.reason` `locked` (the server's 503 "Repository unavailable"). Before, it returned
    a conflict whose `actual` equals `expected`, which the server answered as "main moved;
    reload" for as long as the file stayed.
    On Windows git gives up at once ("Permission denied") while another git process replaces
    `packed-refs` or removes a lock file, e.g. when several branches are deleted at the same
    moment: every ref update and every `for-each-ref` runs once more then, too. A refusal that
    stays (no write permission) is git's error (`git-failed`).
  - `hasRefs()`: whether any ref exists below `refs/` (branches, tags, archive refs; one
    `for-each-ref --count=1`), for the server's demo loader, which runs on an empty repository only.

  - `listBranches()`, `createBranch(name, target)`, `listTags()`,
    `createTag({ name, target, tagger, message })` (annotated, create-only). `TagInfo` carries
    an annotated tag's `tagger` (`RecordedSignature`) and `message` (as written), `null` for a
    lightweight tag: one `for-each-ref` and one `cat-file --batch` for all tag objects (the
    server's ref list shows a snapshot's date, author and note from them).
  - `listRemoteBranches()` → `RemoteBranchInfo[]` (`{ remote, name, ref, commit }`, sorted by
    remote, then name): a clone's `refs/remotes/<remote>/<branch>` with one `for-each-ref`; the
    remote is the first segment after `refs/remotes/`, a remote's `HEAD` is left out. For the
    CLI's `mcp --ref`, which lists a clone's fetched scenarios and proposals.
  - `deleteBranch(name, expected)` → `{ status: "deleted", ref, commit }` or a `RefConflict`
    (`update-ref -d <ref> <expected>`; a branch that is already gone is a conflict with
    `actual: null`, so of two concurrent deletes exactly one wins). It refuses only the branch
    `HEAD` names (`main`; read with `symbolic-ref -q HEAD` on every call), throwing
    `protected-branch` (`details.ref`) before any ref moves, so a caller's bug can never delete
    `main`. Every other branch below `refs/heads/` may be deleted, not only `proposal/*`
    and `scenario/*`: which branches a caller deletes is the caller's rule.
  - `fastForwardBranch(name, expected, target)` → `{ status: "moved", ref, commit }`, a
    `RefConflict` (the branch no longer points to `expected`, or is gone: `actual: null`) or
    `{ status: "not-fast-forward", ref, expected, target }` (`expected` is not an ancestor of
    `target`; no ref moves): `update-ref <ref> <target> <expected>` after `merge-base
    --is-ancestor`. The server's "Vorschlag nachziehen" moves a proposal to its scenario's head
    with it.
  - `createRef(fullName, target)` → `{ status: "created", ref, commit }` or a `RefConflict`:
    create-only (CAS against "must not exist") and only below `refs/archive/` (`invalid-ref`
    otherwise), e.g. `refs/archive/proposal/<n>` for the head of a closed proposal or
    `refs/archive/scenario/<slug>` (or `<slug>.<n>` when the slug was archived before)
    for an archived scenario's. Archive refs
    are never listed by `listBranches`/`listTags`; `resolve`, `readCommit` and `readFiles` accept
    them by full name. `listArchiveRefs(prefix)` → `ArchiveRefInfo[]` (`{ ref, commit }`, sorted)
    lists those below a prefix such as `refs/archive/proposal/` with one `for-each-ref` (the
    server's startup reconcile finds closed proposals without one). `listRefs(prefixes)` →
    `RefTarget[]` (`{ ref, commit }`, sorted): the refs below several prefixes (`refs/heads/`,
    `refs/archive/proposal/`) with one `for-each-ref` (the reconcile's one listing);
    `listAllRefs()` → `{ ref, commit | null }[]`: every ref below `refs/` of every namespace,
    one `for-each-ref` without a pattern (the server's public demo content check, ADR-0037);
    `listRefHeads(prefixes)` → `RefHead[]`: the same with each commit's committer date and author
    name from that `for-each-ref` (`%(committerdate:unix)`, `%(authorname)`, peeled for an
    annotated tag) and each annotated tag's tagger and message from one `cat-file --batch` (the
    server's ref list). A prefix is a full ref name with a trailing `/` (`invalid-ref`
    otherwise). Every date read from git (`committedAt`, a `RecordedSignature`'s `date`) is
    ISO 8601 in UTC with a four-digit year: git stores any 64-bit timestamp, and one outside
    0000-9999 (milliseconds written as seconds) is unknown and reads as the epoch, never an
    extended-year string or a thrown `RangeError` (`test/git-dates.test.ts`).
  - `archiveBranch(name, archive, expected, annotation?)` → `{ status: "archived", ref, archive, commit }` or a
    `RefConflict`: create-only archive ref at `expected` (or an optional annotated object peeling
    to it) and `deleteBranch(name, expected)` in one `update-ref --stdin` transaction, both
    compare-and-swap, so either both happen or neither. The
    conflict names the branch first (moved, or gone: `actual: null`), else the archive ref (it
    exists: `expected: null`). The branch `HEAD` names is refused (`protected-branch`), as by
    `deleteBranch`. The server archives scenarios with it.
  - `mergeBase(a, b)` → commit id | `null` (unrelated histories); `isAncestor(a, b)` → boolean
    (`merge-base --is-ancestor`, exit 1 = `false`; a commit is its own ancestor).
  - `changedPaths(from | null, to)` → `ChangedPath[]` (`{ path, status: "A" | "M" | "D" }`, sorted
    by path) from `diff-tree -r -z --no-renames`: a rename is `D` + `A`, a type change is `M`, all
    files count (not only workspace files). `from: null` diffs against the empty tree. A
    proposal's scope check uses `changedPaths(mergeBase(target, head), head)`.
  - `changedEntries(from | null, to)` → `ChangedEntry[]`: the same records with each side's
    `{ mode, oid }` (`from` absent for `A`, `to` for `D`), so a push check tells regular files
    (`100644`, `100755`) from symlinks (`120000`) and submodules (`160000`).
  - `changedTreeEntries(from, tree)` → `ChangedEntry[]`: the same of a commit and a tree no commit has yet
    (`MergeTreeResult.tree`): what a merge would change on the target, before it is written (ADR-0051).
  - `findTrailer(heads, key, value)` → commit id | `null`: the newest commit reachable from
    `heads` (full commit ids; none → `null` without git) whose trailers hold `<key>: <value>`
    exactly (one `git log -E --grep`, then `%(trailers:key=…,valueonly)`, so a matching line
    outside the last paragraph is no trailer, and `7` is not `70`). The server finds merged
    proposal numbers with it (`C4visual-Proposal: <n>`, ADR-0023). A malformed key or value is a
    `RangeError`.
  - `trailersBetween(from, to, key)` → `TrailerCommit[]` (`{ commit, values }`): the values of the
    trailer `key` on each commit of `from..to` (full commit ids; `from: null`: the whole history
    of `to`) that carries one, oldest first (`git log --topo-order --reverse`), values in message
    order; one `git log -E --grep` and `%(trailers:key=…,valueonly,unfold)` as in `findTrailer`.
    The server reads two trailers with it, one call per key: `C4visual-Renamed-Key` (the keys
    the app's commits renamed, e.g. a proposal's of `mergeBase..head`; ADR-0021) and
    `C4visual-Moved-Path` (the file moves a save recorded). The proposal review, the
    compare route and a scenario's proposal read both; a scenario's refresh reads only the
    renames. A malformed key is a `RangeError`, a rev that is no full id `invalid-commit-id`.
  - `commitCount(from, to)` → number: the commits of `from..to` (`git rev-list --count`, merges
    included; full commit ids, `from: null`: the whole history of `to`). The server's compare
    route counts the commits a base gained since the fork point with it (`baseCommitsSinceFork`). A rev that is no full id is `invalid-commit-id`.
  - `gitVersion()` → `GitVersion` (`{ major, minor, patch, text }`); `supportsMergeTree(version)`
    is true from git 2.38; `parseGitVersion(text)` parses `git version` output.
  - `maintain()` → `{ packed }`: `git -c gc.autoDetach=false gc --auto`, so it ends
    with the call. git packs only past its own thresholds (`gc.auto` 6700 loose objects,
    estimated from `objects/17`; `gc.autoPackLimit` 50 packs) and keeps unreachable objects for
    `gc.pruneExpire` (two weeks), so writes that run meanwhile lose nothing; `packed` is git's
    "Auto packing the repository" line. The app's writes leave loose objects, and without this
    only a push's `receive-pack` ever packed. The server runs it on a timer.
  - `removeStaleLocks()` → the deleted files (relative to the git directory, sorted):
    `packed-refs.lock` and every `*.lock` file below `refs/`, which a git process killed inside
    `update-ref` or `pack-refs` leaves. Only for a caller that knows no git process writes the
    repository now (the server's startup, one server per install): the lock of a running writer
    must stay.
  - `mergeTree(ours, theirs, { wholeFile? })` → `MergeTreeResult`: `{ status: "clean", ours,
    theirs, mergeBase, tree }` or `{ status: "conflicted", …, conflicts }` from `merge-tree
    --write-tree -z` (exit 1 = conflicts; any other failure, also unrelated histories, throws
    `git-failed`; git < 2.38 throws `git-too-old`, checked once per workspace). `ours` becomes
    the first parent: the target head for a merge, the proposal head for a refresh. Each
    `MergeConflict` is `{ path, kind, stages: { base?, ours?, theirs? } }` (`MergeStage` =
    `{ mode, oid }`), sorted by path; `kind` is `content`, `add-add`, `modify-delete`,
    `file-directory`, `rename` or `other`. The merged tree is written either way (conflicted files
    hold git's markers; modify/delete keeps the changed side), covers all files, not only
    workspace files, and has the same id for the same two commits. A conflict without
    conflicted files (git's directory rename conflicts, e.g. a split with no majority
    destination: exit 1, a `CONFLICT` message naming only paths without stages) becomes a
    `rename` conflict per file at or below the named paths that a side changed and the merged
    tree holds (git leaves it where its side put it; stages from the three commits); only an exit
    1 with nothing to map is `git-failed` (inconsistent). git's `merge.directoryRenames` stays at its default
    (a file added in a folder that the other side moved is a conflict at the new place): `false` keeps the file in
    the old folder, which is right where a `.c4v` file outside the moved folder names it, and wrong where the
    `.c4v` file moved along, because paths are relative to it. Then the merge is clean and the text or
    diagram is missing (compared over 400 histories, #603). `wholeFile(path)` names paths never
    merged line by line (ADR-0025's `.bpmn`): a matching path both sides changed since the merge
    base, to different versions, is a conflict too (stages from the three commits, `diff-tree
    --no-renames`), even when git merged it cleanly, and makes the result `conflicted`. A file one
    side moved and the other changed in place (git pairs the move and merges into the new path)
    is a `rename` conflict at the new path when both changed the content (stages: base and
    in-place side at the old path, the moving side at the new one), no conflict when only one
    did; the old path is no conflict, the move stands. A file both sides moved to the same path
    is compared with the base version of its old path: one side unchanged takes the other's
    version without a conflict, both changed is a `content` conflict with that base. The moves
    come from `diff-tree --find-renames`, run only when a side deleted a path the other changed,
    or both added a whole-file path to different versions, and git did not report it.
  - `commitMerge({ ref, expectedParent, mergeParent, mergeParentRef?, merge, resolutions?, edits?,
    author, committer?, message })` → `CommitResult`: parents `[expectedParent, mergeParent]` (which must
    be `merge.ours`/`merge.theirs`, else `invalid-changes`), the ref moved with CAS. With
    `mergeParentRef`, one `update-ref --stdin` transaction also verifies that branch still points
    to `mergeParent`; the `RefConflict` names the ref that moved. `resolutions` maps each
    conflicted path to a `MergeResolution` (`{ take: "ours" | "theirs" }`, where a missing side
    deletes the file, `{ content }` or `{ delete: true }`) and must cover exactly the conflicts:
    an unresolved path throws `unresolved-conflict`, any other path `invalid-changes`. Texts are
    stored as given; refusing conflict markers is the server's. For ADR-0025 the server passes
    `wholeFile` for `.bpmn` and accepts only `{ take }` for those paths. `edits` maps
    paths the merge did not conflict on to edited texts, written over the merged tree with LF and
    the file's mode kept: each must be a regular file of `merge.tree` (`invalid-changes` with
    `reason` `conflicted`, `not-in-merge` or `duplicate-path` otherwise); an edit never adds,
    deletes or moves a file.
  - `service({ service, advertise?, protocolV2?, config?, env? })` → `GitStream` (`{ stdin, stdout,
    exited, kill }`): spawns `git -c safe.directory=<gitDir> [-c <key>=<value>…] <service>
    --stateless-rpc [--advertise-refs] -- <gitDir>` for `service` `upload-pack` or `receive-pack`
    (`GIT_SERVICES`). `advertise`
    answers `GET info/refs?service=git-<service>`, without it one `POST git-<service>` is served;
    `protocolV2` sets `GIT_PROTOCOL=version=2` (only `upload-pack` has a v2). The caller pipes the
    request body into `stdin` and `stdout` into the response, unbuffered; `exited` resolves with
    `{ exitCode, signal, stderr }` (first 64 KiB) on any exit and rejects only if git can't start;
    `kill()` ends it when the client goes away. HTTP is the caller's: the `# service=git-<service>`
    pkt-line and flush before a v0 advertisement (none for v2), media types, gzip bodies, auth.
    - `config` keys come from the allow-list `GIT_SERVICE_CONFIG_KEYS` (case-insensitive):
      `core.hooksPath`, `receive.{advertiseAtomic,advertisePushOptions,denyDeletes,
      denyNonFastForwards,fsckObjects,hideRefs,maxInputSize}`, `transfer.hideRefs`,
      `uploadpack.{allowFilter,hideRefs}`. Values are strings, booleans or non-negative integers
      without newline or NUL; an array gives a multi-valued key one `-c` per value, in order. The
      options are sorted by key.
    - `safe.directory=<gitDir>` comes first, set by `serviceArgs` itself and not on the
      allow-list (#378). A pack service is the one git process that cannot take `--git-dir`: it
      enters the directory it is given and runs git's ownership check, which refuses a repository
      whose directory belongs to another user ("detected dubious ownership"; the root of an NFS
      volume owned by `nobody`), and neither an operator's config nor the environment can name it
      safe (no system or global config, no inherited `GIT_*`). The check keeps git from reading
      the config and running the hooks of a repository someone else prepared; this one is the
      repository the caller opened and already reads and writes with `--git-dir`. The value is
      exactly this process's directory (the same string as its last argument, never `*`): git
      compares it with the path it was given or, from 2.46 on, with both resolved, so a linked
      path matches. It reaches only the service and what it starts (`GIT_CONFIG_PARAMETERS`:
      `index-pack`, `unpack-objects`, `rev-list`, the hooks, which run with `GIT_DIR` set and
      discover nothing). No other process of the package lets git find the repository: every
      `GitRunner` process and the mirror push pass `--git-dir`, `init` creates one, `gitVersion`
      needs none.
    - The environment is minimal: only `PATH`, `PATHEXT`, `SYSTEMROOT`, `WINDIR`, `COMSPEC`,
      `TEMP`, `TMP`, `TMPDIR` and `GIT_EXEC_PATH` of the parent, git's fixed variables (below),
      `GIT_PROTOCOL` and the caller's `env`, whose names must match `C4V_GIT_[A-Z0-9_]+`. Hooks
      inherit it, so they never see `DATABASE_URL` or other server secrets.
    - Anything else (unknown service, key, variable name, unsafe value) throws `invalid-option`
      before a process starts. Service processes bypass the `GitRunner` (they stream).
  - `quarantined({ objectDirectory, alternates? })` → `QuarantineReader`: `resolve`, `readCommit`,
    `readFiles`, `documentPaths`, `readBlobs`, `blobSizes`, `changedPaths`, `changedEntries`, `mergeBase`, `isAncestor` as on
    `GitWorkspace` (`blobSizes`: the server checks a push's sizes before it reads its files),
    plus the checked
    `objectDirectory`. Pass the `pre-receive` hook's `GIT_OBJECT_DIRECTORY` and
    `GIT_ALTERNATE_OBJECT_DIRECTORIES` (split at `path.delimiter`); the reader sees the pushed
    objects and the repository's (its `objects/` is always an alternate), and the refs as they are
    before the push. Every directory must exist (`not-found`) and, after `realpath` (symlinks,
    junctions), lie inside `<gitDir>/objects/`, the quarantine strictly below it; anything else
    throws `invalid-path` with `reason: "outside-objects"`. Its git processes get
    `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES` and `GIT_QUARANTINE_PATH` (git then
    refuses ref updates); it has no write methods. When `pre-receive` refuses, git deletes the
    quarantine and its objects.
  - `pushMirror({ url, token, username?, caFile?, proxy?, timeoutMs?, signal? })` →
    `MirrorPushResult`
    (ADR-0031): one `git --git-dir=<dir> push --force --prune --no-verify --quiet -- <url>`
    with exactly `MIRROR_REFSPECS` (`main`, `scenario/*`, `snapshot/*`; never `proposal/*`,
    `refs/archive/*` or `--mirror`), after one `for-each-ref` of those refs. `{ status: "pushed",
    refs }` (`MirroredRef { name, ref, commit }`, tags peeled, sorted), `{ status: "empty" }` when
    the repository has no `main` (no push: a new install never prunes an existing mirror), or `{
    status: "failed", reason: "exit" | "timeout" | "aborted", exitCode, message }` with git's
    stderr sanitised (`sanitizeMirrorText`: URLs cut to scheme and host, any `Authorization`
    value, the token and the base64 of it and of `username:token` replaced, and with a proxy
    `mirrorSecrets`' proxy URL, password and `user:password`; at most 4 KiB). Rejects only for
    invalid options (`invalid-option`: `checkMirrorUrl` refuses any scheme but `https`, a missing
    host, user info, query, fragment or control characters; a token or user name with spaces or
    control characters, a user name with `:`; `checkMirrorProxy` refuses a proxy that is no
    `http://[user[:password]@]host[:port]` URL, reasons `proxy`, `proxy-scheme`, `proxy-host`) or
    when git can't start.
    - The token is never an argument, in the URL or in a file: the push's environment is the
      service processes' minimal one (`minimalGitEnvironment`: no inherited `GIT_*`, no server
      secrets, no proxy variables) plus `GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_<n>` /
      `GIT_CONFIG_VALUE_<n>`: `protocol.allow=never`, `protocol.https.allow=always`,
      `http.followRedirects=false`, `http.sslVerify=true`, `credential.helper=` (empty),
      `http.lowSpeedLimit=1` + `http.lowSpeedTime=300` (a stalled `git-remote-https` ends too;
      on Windows the only bound of a helper that outlives a killed push),
      `http.extraHeader=Authorization: Basic <base64(username:token)>`
      (`DEFAULT_MIRROR_USERNAME` `x-access-token`), with `caFile` `http.sslCAInfo` and, with
      `proxy` (ADR-0031 update 2026-11-14), `http.proxy`: the inherited `HTTPS_PROXY`,
      `HTTP_PROXY`, `ALL_PROXY` and `NO_PROXY` never reach the push. Tests tunnel through a local
      `CONNECT` proxy (`test/http-proxy.ts`, `startProxy`, optional Basic `Proxy-Authorization`). On
      Windows also `http.sslBackend=openssl`, the Git for Windows installer's default that
      `GIT_CONFIG_NOSYSTEM` drops (Schannel would ignore the CA file's trust and check revocation).
    - `runGitWithDeadline` (`src/git/run-git.ts`) runs it: killed (`SIGKILL`) after `timeoutMs`
      (default `MIRROR_PUSH_TIMEOUT_MS`, 5 minutes) or on `signal`, resolving once git exited
      without waiting for a helper that still holds the pipes. Bypasses the `GitRunner` (as
      services). Per platform (`KILLS_PROCESS_GROUP`): on Linux and other POSIX systems
      git leads a process group of its own (`detached`) and the kill goes to the group
      (`process.kill(-pid)`), so `git remote-https` and `git-remote-https` end with git and no
      connection stays open; on Windows only git is killed, and its helper ends at the latest
      after `http.lowSpeedTime` (5 minutes) without progress. A push still running when the
      server itself dies is no longer in the server's group on POSIX and ends by the same bound.
- Errors: `WorkspaceError` with a stable `code` + `details` (map to i18n in the caller); CAS
  conflicts are results, never errors. Merges add `unresolved-conflict` and `git-too-old`; services
  and the mirror add `invalid-option`; `deleteBranch` adds `protected-branch`. A failed mirror
  push is a result, not an error.
- `GitRunner` (`run` to completion, `start` a `GitProcess` fed request by request) starts every git
  process of a `GitWorkspace`; `processGitRunner` is the default. Wrap it to observe processes.
