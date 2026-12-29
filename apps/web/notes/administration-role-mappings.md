# Administration: role mappings

`/admin/role-mappings` (`features/admin/role-mappings-page.tsx`; docs/design/README.md
"Administration · Rollen-Zuordnung", words only, no design; ADR-0008):

- **Admins only.** `useIsAdmin()` (the session role against `ROUTES.listRoleMappings.role`, never
  the audience mode) decides what `AdminPage` shows: eyebrow "Administration", h1, subtitle, the
  primary action and the tabs (`ADMIN_PAGES`: links in the `Segmented` look, the open one
  `aria-current="page"`: Rollen-Zuordnung, Direkte Rollen, Lokale Konten, Personen, Protokoll,
  API-Tokens, KI-Assistent, Spiegelung, E-Mail),
  then the page. Others get the header with the neutral note "**Nur für Administratoren.** Ihre
  Rolle: Experte." and "Zur Landschaft" (at the shell's last ref), and the page asks the server
  for nothing. A 403 on the list (the role was dropped meanwhile) shows the same note and reloads
  the session. The account menu's "Administration" (shield icon) and the palette group
  "Administration" ("Rollen-Zuordnung") show for admins only. The server refuses the routes anyway.
- **Table:** GRUPPE (Plex Mono, as the claim carries it), ROLLE (the shared `role.*` words),
  ABTEILUNG (the department's name on `main` with its id in Plex Mono 12px below; an id `main`
  does not declare, or every id when there is no `main`, shows with the neutral chip "nicht in
  main"; while `main` loads only the id; "–" for other roles), ANGELEGT (`formatDateTime` of the
  token page), "Entfernen". Sorted as the server returns them. `main`'s departments come from
  `compiledQuery("main")` (`useMainDepartments`), whatever ref the shell shows.
- **Add** (520px): GRUPPE (Plex Mono input, 1-256 characters after trimming), then
  `RoleFields` (`role-fields.tsx`, shared with "Rolle zuweisen"): ROLLE `Segmented`
  (default Betrachter) with one line on what the role may (`admin.add.roleHint.*`), ABTEILUNG only
  for Key-User and then required: a select of `main`'s departments by name, the chosen id in Plex
  Mono below, or below it ANDERE ABTEILUNG, a Plex Mono input for the id of a department
  `main` does not declare yet. One department per mapping: a choice in the select empties the
  typed field, typing resets the select; `mappingDepartment` sends the trimmed typed id, else the
  choice. A typed id must be `lower_snake_case` (`[a-z_][a-z0-9_]*`, at most 64 characters) and no
  DSL keyword (`typedDepartmentProblem`: `invalid` / `reserved`); the keywords come from
  `@c4visual/dsl/monarch`, plain data, so the shell loads no Langium. A Windows device name
  (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`) is `device`
  (`admin.add.otherDevice`): the folder `departments/<id>/` could not be checked out on
  Windows, and `ensureDepartment` refuses the id. Nor may it be the id of a
  top-level element of `main` (`taken`: `takenDepartmentIds` via `useMainTakenIds`, the
  systems, actors, zones and assets with their names, less any id that is a department of `main`
  too), which `ensureDepartment` would refuse (C4V-ID-003): `otherTaken` ("„erp“ ist in main
  schon die ID von ERP. …") shows in the hint while typing and as the error on sending. Its hint is
  `admin.add.otherHint`, with a typed id `otherUnknown` ("main legt diese Abteilung noch nicht an
  …") or `otherKnown` ("main legt sie schon an: Vertrieb."). With no department in `main` (or no
  `main`) the select is disabled ("In main ist noch keine Abteilung angelegt. Geben Sie unten ihre
  ID ein.") and a missing department is asked for at the typed field (`otherMissing`). The
  department rule is checked before sending; a 400 marks its field (the typed field while an id is
  typed), a 409 is the note "Diese Zuordnung gibt es schon.", anything else "Das hat nicht
  geklappt …"; the dialog stays open and an edit clears the server's verdict.
- **Remove** confirmation (520px): who loses which role ("Key-User (Vertrieb)"), and for an admin
  mapping `removalNotes`: "Gilt sie für Sie selbst …", then "Der lokale Administrator bleibt."
  when the login methods report the local admin (`GET /api/v1/auth/methods` `local`, the design's
  `localAdmin`), or "Danach hat niemand mehr die Administration …" without one when it is the last
  admin mapping. A 404 means it was gone already ("… war schon entfernt.").
- **Changes show at once:** a create or delete reloads the list and the session (a mapping may
  give or take the admin's own role) and stays pending until the session has reloaded, so the page
  never acts on a role the admin just lost (`refresh()` in `queries.ts`); a removed row
  leaves at once. A polite status line above the
  table reports additions and removals. Empty: "Noch keine Zuordnungen …", worded with or without
  the local admin.
- Texts live in the `admin` section of `ui.json`, the role words in the shared `role` section, the
  menu and palette entries under `shell.account.administration` and `shell.palette.*`.
