# Administration: Personen

Following the approved Administration pages (docs/design/README.md
"Administration · Personen", words only): one person's access in one place, built from the parts
of "Direkte Rollen" and "API-Tokens (alle)".

- **`/admin/people`** (`features/admin/person-access-page.tsx`, `routes/admin.people.tsx`): the
  `AdminPage` frame (tabs: "Personen" after "Direkte Rollen", `useReloadSessionWhenForbidden` on
  any of its three queries), the leaver note, the panel "Person" with the PERSON select of
  `roleAssignmentsQuery`'s `users` (`sortUsers`, `userOption`; accessible name "Person wählen").
  The choice is `?user=<uuid>` (`PeopleSearch`; anything else is dropped), replaced on change; a
  linked id the list lacks stays an option. Nothing of a person is fetched before one is chosen.
- **Panels** once chosen: "Rollen" (`personRoles`: the person's direct assignments from
  `roleAssignmentsQuery` and the `mappings` of `userAccessQuery`, by role from admin down, then
  department, direct before groups, then group; QUELLE "Direkt zugewiesen" or "Gruppe" with the
  group in Plex Mono; "Entfernen" only on direct rows, `RemoveAssignmentDialog`; the
  `groupNote` with a link to Rollen-Zuordnung when a group gives a role), "IdP-Gruppen" (the
  answer's `groups` as neutral chips in Plex Mono), "Sitzungen" (the answer's `sessions`,
  `EndSessionsDialog` with `userId`: the select starts at that person) and "API-Tokens"
  (`personTokens` of `allApiTokensQuery`, the exported `TokenTable` with `person={false}`,
  `RevokeAnyTokenDialog`, and "Alle Tokens widerrufen" in the panel header for two or more,
  `RevokeAllTokensDialog`). The status line under the "Person" panel header reports each change
  with the other pages' texts. A 404 on the access is `admin.assign.personGone`.
- **Reloads:** `userAccessQuery(id)` (`["admin", "userAccess", id]`, `GET
  /api/v1/admin/users/:id/access`) reloads after a role-mapping change and after ended sessions
  (`USER_ACCESS_QUERY_KEY`); direct roles and tokens reload through their own lists.
- Palette group "Administration": "Personen" (user-search icon). Texts: `admin.people.*`,
  `admin.tabs.people`, `shell.palette.people*`; the rest reuses `admin.roleAssignments.*`,
  `admin.endSessions.*`, `admin.allTokens.*` and `admin.assign.*`. Tests:
  `test/person-access.test.tsx`, `test/person-access-rules.test.ts`.
