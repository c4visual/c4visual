# Administration: audit log and all tokens

`interview-proposal-revoke` reuses the identity/person/department interview audit carrier;
`auditWhat` and `whatValues` render its separate DE/EN revocation sentence without transcript,
proposal body or login-session data. The interview sentences name the department as `main` does
(`useMainDepartments`, read when such a row is listed, `lookUpDepartment`), else by its id. This does not add a participant conversation screen.

`/admin/audit` (`features/admin/audit-page.tsx`) and `/admin/api-tokens`
(`features/admin/all-tokens-page.tsx`); docs/design/README.md "Administration · Protokoll" and
"Administration · API-Tokens (alle)", words only; ADR-0021 (origins, audit port), ADR-0024.

- **Same frame as Rollen-Zuordnung:** `AdminPage` with its tabs and "Nur für Administratoren."
  note, nothing asked for while the session is no admin, a 403 reloads the session
  (`useReloadSessionWhenForbidden`). Palette group "Administration": "Protokoll" and "Alle
  API-Tokens".
- **Protokoll:** filters in the URL (`?period=24h|7d|30d|all`, default `30d` and then left out of
  the URL; `?kind=`, `?origin=`, `?ref=`, `?actor=`), `AuditSearch` drops invalid values. The
  first page sends `since` counted back from the clock; "Weitere laden" follows `nextCursor` with
  that same `since` (pages of the server default, 50). PERSON offers `auditUsersQuery`
  (`listAuditUsers`) in the server's order, a deleted user as "Gelöschter Benutzer ·
  1c2d3e4f" (the id's start); a linked `actor` the list lacks (loading, failed) stays an option,
  named from the loaded events, else by id. Rows: ZEIT (`formatDateTime`), WER (name, "Gelöschter
  Benutzer", "C4visual (Server)" for `actor` `null`; "über API-Token „…“"), WAS (`auditWhat`: one
  sentence per event, refs and groups in Plex Mono, company data escaped into `Trans` and shown
  unescaped; a ref update with paths gets the "3 Dateien" disclosure, "und 14 weitere" beyond the
  200 stored), HERKUNFT (neutral chip with `ORIGIN_LABELS`, the one set of the Prüfung pages;
  "–" for token, mapping and redaction events; a redaction reads "hat in Vorschlag #12
  geschwärzt: Titel, Begründung", without the title once it is redacted; a sign-in reads "hat
  sich mit einem lokalen Passwort angemeldet" or "hat sich mit Single Sign-on
  angemeldet", failed local password sign-ins "C4visual (Server) hat 37 fehlgeschlagene Anmeldungen
  mit einem lokalen Passwort innerhalb einer Minute abgewiesen", both under the Art "Sitzungen"),
  STAND (the ref linked to its landscape while it exists: listed by `useRefs` now, so a closed
  proposal's or a deleted scenario's earlier events are not linked; without the list, unless the
  event deleted it; and
  `old → new` short commits linked to `/r/<commit>/landscape`, "neu" / "gelöscht"). The subtitle
  adds the server's `retentionDays` (0: "Einträge werden nicht gelöscht.").
- **Process status** (#402, ADR-0046): a `process-review-status` event reads „hat den Status von
  Order-to-Cash von Entwurf auf Abgestimmt gesetzt (Web)“ (removed: „… entfernt, vorher
  Abgestimmt (MCP)“): the process named as `main` names it (`compiledQuery(DEFAULT_REF)`, read
  only when such a row is listed), else by its id; „ohne Status“ for none; the channel from the
  transport (`admin.audit.channel.*`). STAND shows its one commit, no `old →` (`auditCommits`'
  `single`). The Art „Prozessstatus“ is the kind `review-status`.
- **API-Tokens (alle):** every user's tokens sorted by person, then name (`sortAllTokens`), the
  risk note "Gruppen gelten bis zum Widerruf.", hint "12 Tokens · 4 Personen", a search (`?q=`,
  person, email or token name; the field keeps its own text so fast typing is not lost to the
  router). PERSON shows "Letzte Anmeldung …" or "nie angemeldet". Expired tokens stay listed
  (`text-3`, "abgelaufen") with "Entfernen" without asking, as on the own page (once its row is
  gone, the status line above the table, `tabIndex=-1`, takes the focus, as after a revoke, but
  only when that row's „Entfernen“ had the focus: focus in the filter stays there); "Widerrufen" asks
  first, naming the owner, with "Der Widerruf steht im Protokoll." A revoke reloads this list, the
  admin's own tokens and the audit log; a role-mapping change reloads the audit log too.
- Texts live in `admin.audit.*` and `admin.allTokens.*`; the token column words and revoke
  buttons reuse `account.*`.
