# Push mirror status (ADR-0031)

`mirror.ts`: `MIRROR_VARIABLES` (the five `C4V_MIRROR_*` names), `MIRROR_REQUIRED_VARIABLES` /
`MirrorRequiredVariable` (`C4V_MIRROR_URL`, `C4V_MIRROR_TOKEN`; the token stands for its `_FILE` too),
`MIRROR_STATES` / `MirrorState` (`off`, `ok`, `running`, `failing`), `MirroredRefStatus`
(`{ name, commit }`) and `MirrorStatusResponse` (`state`, `configured`, `credentialConfigured`, `url`,
`missing`, `lastAttemptAt`, `lastSuccessAt`, `lastError { message, since }`, `refs`). No field for a
token, a header or a URL to set: the mirror is configured by the environment only.
`mirrorStatus` (`GET /api/v1/admin/mirror`) and `syncMirror` (`POST /api/v1/admin/mirror/sync`, no
body, errors `conflict` when off) are admin and session only; both answer the status. The audit
log has `mirror-sync` (actor and time) and the kind `mirror`. Tests: `test/mirror.test.ts`.
