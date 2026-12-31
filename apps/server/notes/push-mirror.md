# Push mirror ([ADR-0031](../../../docs/adr/0031-push-mirror.md))

`mirror/mirror-service.ts`; the push itself is `GitWorkspace.pushMirror` (packages/workspace).

- **Config** (`config.ts`, `Config.mirror`: `MirrorConfig { url, token, username, caFile, proxy }`,
  `MIRROR_OFF` when nothing is set): `C4V_MIRROR_URL` (`checkMirrorUrl`: https, a host, no user
  info, query or fragment), `C4V_MIRROR_TOKEN` or `C4V_MIRROR_TOKEN_FILE` (one only, read at
  startup, printable ASCII without spaces), `C4V_MIRROR_USERNAME` (default `x-access-token`, no
  `:`), `C4V_MIRROR_CA_FILE` (resolved to an absolute path, must read and hold a PEM certificate),
  `C4V_MIRROR_PROXY` (`checkMirrorProxy`: `http://` with optional credentials; a secret,
  passed to the push as `proxy` and never logged or answered: the `mirror on` line says only `proxy:
  true`; an inherited `HTTPS_PROXY` is not the mirror's). Errors are `ConfigError`s naming the
  variable only. URL or token alone is no error: the mirror stays off and `start` logs the missing
  variable (warn). Nothing is stored in PostgreSQL or the repository config. Pinned in
  `test/mirror-config.test.ts`.
- **Trigger:** `mirroredAudit(recordAudit, mirror)` wraps the app's audit port (`buildApp`), so
  every `ref-update` event of every channel calls `notifyRefUpdate(ref)` first: commits, merges,
  `createScenario`, `createSnapshot`, the archive of a scenario (its `scenario/<slug>`
  event with `new: null` prunes it on the mirror) and git `post-receive`. `isMirroredRef` keeps
  `main`, `scenario/*` and `snapshot/*`; `proposal/*` and other refs never push. A new channel
  that moves one of those refs gets the mirror by recording its `ref-update`, as ADR-0021 asks
  anyway; never call the mirror from a channel directly.
- **`MirrorService`:** `start()` (`onReady`: the startup push, in the background, and the 10-minute
  sweep, `MIRROR_SWEEP_INTERVAL_MS`), `notifyRefUpdate`, `trigger`, `syncNow()` ("Jetzt spiegeln":
  cancels a backoff wait, waits for a running push, then pushes; resolves with the status
  after that push, at once when off), `status()` (`MirrorStatus`: `state` (the contract's
  `MirrorState`, `off` / `running` / `ok` / `failing`; `ok` without a `lastSuccessAt` is an empty repository, nothing pushed yet, #1076), `configured { url, token }`, `url`,
  `lastAttemptAt`, `lastSuccessAt`, `lastError { message, since }`, `refs` of the last success;
  never the token), `idle()` (tests), `stop()` (`onClose`: ends timers, aborts a running push).
  Single-flight: one push at a time, triggers during it coalesce into one follow-up. Backoff after a
  failure: `MIRROR_BACKOFF_MS` (30 s) doubling up to the sweep, then a retry by itself; a ref update
  does not shorten it, `syncNow` does (and its follow-up runs right after a failing push). A failed
  push logs a warning `mirror push failed` with `reason`, `exitCode`, the sanitised `error`,
  `failures` and `retryInMs`; a recovery logs `mirror push recovered` (info). A thrown error (the
  repository does not open) counts as a failure with a sanitised message. Status in memory only.
- **Deps:** `AppDependencies.mirror` (`push`, `sweepIntervalMs`, `backoffMs`, `timeoutMs`) for
  tests; URL and token always come from `config.mirror`. `app.mirror` decorates the service.
- **Routes** (`routes/mirror.ts`, `registerMirrorRoutes`): `mirrorStatus`
  (`GET /api/v1/admin/mirror`) and `syncMirror` (`POST /api/v1/admin/mirror/sync`), admin and
  session only (`tokenScope: none`, a token gets 403 `session_required`). `mirrorStatusResponse`
  maps `MirrorStatus` to the contract (`configured` = URL and token, `credentialConfigured`,
  `missing` of `MIRROR_REQUIRED_VARIABLES`, ISO dates, refs as `{ name, commit }`). The sync calls
  `syncNow()` without awaiting it and answers at once (`running`), then records `mirror-sync`
  (`recordAuditSafely`); the mirror off is 409 `conflict` and records nothing. `MIRROR_VARIABLES`
  is the contract's (re-exported here). Tests: `test/mirror-routes.test.ts` (scripted push: off,
  running, ok, failing, the sync and its audit row, 403 for tokens and other roles, the token in
  no answer, log line or audit row).
- **Tests:** `test/mirror-service.test.ts` (scripted push, fake timers: startup and sweep,
  coalescing, backoff 30 s → 600 s and its reset, `syncNow`, stop, the warning without the token,
  `mirroredAudit`'s order); `test/mirror.test.ts` (real https remote through the workspace's test
  relay and CA, `packages/workspace/test/git-http-relay.ts` and `test/fixtures/mirror-tls/`, one
  relay per file and an own bare remote per test behind it: the
  startup push, scenario and snapshot creation reach it, `proposal/*` and `refs/archive/*` never;
  a refused token leaves the scenario created, logs a warning and the token is in no answer, log
  line or audit row).
