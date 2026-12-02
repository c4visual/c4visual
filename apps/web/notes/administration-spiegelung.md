# Administration: Spiegelung

`/admin/mirror` (`features/admin/mirror-page.tsx`, `mirror-query.ts`; docs/design/README.md
"Administration · Spiegelung", ADR-0031) is the last Administration tab. `mirrorStatusQuery` reads
`ROUTES.mirrorStatus` (admins only; non-admins get the "Nur für Administratoren." note and fetch
nothing) and polls every `MIRROR_POLL_MS` (2 s) while the state is `running`
(`mirrorPollInterval`). `useSyncMirror` posts `ROUTES.syncMirror`, puts the answer (`running`) into
the query and reloads the audit log. The page shows the off note with the variables still to set
(`missing`, the contract's `MIRROR_VARIABLES`) and the deployment guide, the Status panel (state
chip, target URL, token set or missing, last attempt and success), the failing note (since when,
git's sanitised message in Plex Mono) and "Gespiegelte Refs" (ref and short commit, linked to their
landscapes). "Jetzt spiegeln" is the header's primary action while configured, disabled while a
push runs. Every chip is neutral. The audit page names `mirror-sync` "hat „Jetzt spiegeln“
ausgelöst" (kind "Spiegelung"). Texts: `admin.mirror.*`, `admin.tabs.mirror`. Tests:
`test/admin-mirror.test.tsx` (each state, the sync, its failure, polling, de/en, non-admins).
