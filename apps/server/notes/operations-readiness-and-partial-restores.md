# Operations readiness and partial restores

Fastify gives its startup hooks five minutes each. The server waits for the recovery hook before
listening. If the hook exhausts the budget, startup fails and the process logs the error. The
request-time health probe has its own shorter deadline.

Public health probes PostgreSQL and the existing bare repository concurrently, each with the
existing 4 s budget below Docker's 5 s timeout. `model/repository-health.ts` checks directory
read/write/search access and reopens Git without initialization or test writes. Concurrent callers
share a pending repository probe even after an HTTP timeout; failures stay generic publicly.
The access checks run on every call, the Git process (`rev-parse --is-bare-repository`) at most
once per `REPOSITORY_GIT_CHECK_TTL_MS` (15 s) after one passed, so an unauthenticated caller
cannot make the server fork Git in a loop; `test/repository-health.test.ts` counts them.
Success includes optional-contract `repository: { status: "ok", writable: true }`. Access is not a
free-space, whole-filesystem or backup-consistency guarantee. Docker smoke tests the actual server
against the existing backup helper's read-only repository mount before taking its matching pair.

Before any startup recovery, a proposal or app-written commit in PostgreSQL requires at least one
Git ref leading to a commit. An empty replacement volume therefore stops startup before recovery
can close proposals. A fresh install can start empty, including after creating its first users.
The check detects empty history only. Operators still need to restore a matching backup pair.

Reconcile reads all registered proposal refs (pending interview rows included) and merged commit
IDs for startup-only diagnostics. It logs numeric branches with no exact stored ref and merged
rows whose merge object is missing, including rows with surviving archive refs. Commit lookups
are batched; ordinary crash repair/report semantics stay unchanged. Never infer metadata/adopt an
orphan, reopen a merged row or manufacture timeline/consent records from these warnings. Admin
matching-pair/archive recipes are in docs/operate/backup.md; archive refs survive recovery unchanged.
