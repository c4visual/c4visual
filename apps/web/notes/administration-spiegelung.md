# Administration: Spiegelung

`/admin/mirror` (`features/admin/mirror-page.tsx`, `mirror-query.ts`; docs/design/README.md
"Administration · Spiegelung", ADR-0031) is an Administration tab. `mirrorStatusQuery` reads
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

## Administration: Wissens-Container

`/admin/knowledge-container` (`knowledge-page.tsx`, `knowledge-query.ts`; ADR-0053 §3) is built like the page above:
`knowledgeContainerQuery` reads `ROUTES.knowledgeContainer`, every 2 s while a job waits or runs or the server
waits for the container after its start (`awaited`: a chip of its own and no note, #937), else every 15 s, also without a container: whoever sets it up has the page open. A note under the tabs says what is wrong and what to do: not set up, not in touch yet, not
reachable since, another version, and, from `refusedAt`, somebody who asks with a wrong credential. Connected: no note, and
„Selbsttest starten“ is the header's primary action, disabled while one is open. A new kind of job needs its name under
`admin.knowledge.kind.*`, a new reason one in `REASON_LABELS`. „Suche“ asks for
`knowledgeIndexQuery` every 15 s for as long as the page is open, also when everything is there and without a container: content comes in meanwhile. Tests: `test/admin-knowledge.test.tsx`.

## Administration: Support-Datei

`/admin/support-file` (`support-file-page.tsx`; ADR-0056, [the server's note](../../server/notes/support-file.md)): one `makeSupportFile` per click, never by itself, since the server log names who made one. The page
shows `text` and downloads and copies the very same; it knows none of its lines. `CopyButton` and `downloadBlob` are those of the tokens and the export. „Zu erledigen“ links an admin here when a version cannot be read. Tests: `test/admin-support-file.test.tsx`.
