# Owns

- **`FolderWorkspace`:** reads a directory into a `FileSet` (CLI, examples, tests).
- **`GitWorkspace`** (bare repo; for local tools also a clone's git directory, `nonBare`):
  - read the tree of any ref or commit into a `FileSet`
  - commit file changes to a ref with an expected parent, using plumbing (`hash-object -w`,
    `mktree`, `commit-tree`) + `update-ref <ref> <new> <old>` as compare-and-swap (the caller retries
    on conflict). A commit takes a fixed number of git processes, however many files it holds:
   one `hash-object -w --no-filters --stdin-paths` for all blobs (over files `0`, `1`, … in
    a private temp dir that is git's working directory, removed afterwards, also on failure) and
    one `mktree -z --batch` for all trees (one batch per tree, its id read back before the parent).
    Of its processes (six, four for a first commit) only `commit-tree` and the CAS's
    `update-ref <ref> <new> <old>` wait for another one's answer: the
    parent's `cat-file` and `ls-tree <parent>` (the commit id, a full object id that the
    workspace's memory answers for a parent it read before), `hash-object --stdin-paths` (once its temp dir exists; the names follow the
    files) and `mktree` (fed later; only for a first commit or one that writes a blob, else started
    on the first changed tree) start at once, so a commit waits for three process starts in a row.
    A failure is the first in that order (after the synchronous input checks, the ref name's
    first), after all of them ended; no ref moves, and a failed commit leaves at
    most unreachable objects behind. `update-ref` stays a plain `run` after `commit-tree`: the
    server's tests wrap the `GitRunner` and follow or delay exactly that run (ref listings that
    follow `update-ref`, CAS races)
  - branches (`main`, `scenario/*`, `proposal/*`), tags (`snapshot/*`), archive refs
    (`refs/archive/*`, heads of closed branches), log/history *(log: later)*
  - the read-only demo refs (`refs/demo/<name>`, [ADR-0035](../../../docs/adr/0035-read-only-demo-refs.md)): `writeCommit` writes a commit object as `commit` does (same processes) but moves no
    ref; `createDemoRefs(map)` creates every demo ref in one `update-ref --stdin` transaction,
    create-only (a `RefConflict` names the first existing ref; `invalid-ref` outside
    `refs/demo/<one name>`, `not-found` for a target that is no commit); `listDemoRefs()` lists
    them as `demo/<name>` (`DEMO_REFS_PREFIX`). No method moves or deletes a demo ref, and the
    mirror's refspecs never name one (`test/demo-refs.test.ts`, `test/mirror.test.ts`)
  - ancestry and changed files between commits (`merge-base`, `diff-tree`)
  - a bounded memory of reads by full object id: an object never changes, so a workspace
    starts no second git process for an object (`cat-file --batch`), a tree listing (`ls-tree` of
    a commit or tree id, also of one path in it), a diff (`diff-tree` of two ids), a merge base
    (`merge-base`, `--is-ancestor`) or a folder's tree (`cat-file --batch-check` of
    `<commit>:<folder>`) it read before. Reads by ref name list the refs every time (refs move);
    `merge-tree` (it writes), `log` and `rev-list` always run. A missing object, a failed read and
    a `--batch-check` that names no tree are not kept, so an object a later write adds is found.
    Least recently used first out, bounded by bytes (`objectCacheBytes`, default
    `DEFAULT_OBJECT_CACHE_BYTES`, 16 MiB; `0` keeps nothing; `src/git/object-cache.ts`). A cache
    rather than one long-lived `cat-file --batch` process: it also answers `ls-tree`, `diff-tree`
    and `merge-base`, which a batch process cannot, leaves no process to end or to restart after
    a failure, and lets the quarantine's reader (`quarantined`, its own memory, dropped with it)
    and every runner wrapper work as before. An object `git gc` prunes later (unreachable for
    `gc.pruneExpire`, two weeks; `receive-pack` and `maintain` run `gc --auto`) may still be
    answered from memory while it is kept: the app reads what refs keep (branches, tags, archive
    refs).
    The same memory notes what an id is without reading it: a commit a ref listing named,
    `merge-base` answered or the workspace wrote (`commit-tree`), and a tree `merge-tree` wrote,
    so `resolve` of such an id and `readTree` of such a tree start no `cat-file`. A read of an
    object or by full ids that is running now answers a second one asked meanwhile (no second
    process), and `resolveAll` resolves several revs with one `for-each-ref` and one
    `cat-file --batch`. Every whole-tree listing is one `ls-tree -r -t -z` (the file reads skip
    the trees), so a commit onto a head just read lists it no second time
  - merge via `git merge-tree --write-tree` (git ≥ 2.38), returning conflicts as data, and merge
    commits with CAS on both heads (one `update-ref --stdin` transaction)
  - git's pack protocols for smart HTTP (ADR-0024): `upload-pack` and `receive-pack` with
    `--stateless-rpc`, streamed; and a read-only view that sees a push's objects in quarantine,
    for `pre-receive`
  - optional push mirror ([ADR-0031](../../../docs/adr/0031-push-mirror.md)): `pushMirror`, one
    forced, pruned `git push` of `main`, `scenario/*` and `snapshot/*` to an `https://` URL, the
    token only as a `GIT_CONFIG_*` header in the child environment
