# Administration: direct roles and offboarding

docs/design/README.md "Administration · Direkte
Rollen" and "Alle Tokens widerrufen" under "API-Tokens (alle)", words only.

- **Direkte Rollen** (`/admin/role-assignments`, `features/admin/role-assignments-page.tsx`):
  the Rollen-Zuordnung frame (`AdminPage`, tabs, the admin note, `useReloadSessionWhenForbidden`)
  with the leaver note (`AdminNote`, "API-Tokens" linked) above the panel "Zuweisungen". Rows
  from `roleAssignmentsQuery` sorted by `sortAssignments` (person, role from viewer to admin,
  department): PERSON (name, the neutral chip "lokaler Administrator" for `user.local`, the last
  sign-in line of "API-Tokens (alle)"), ROLLE, ABTEILUNG (`DepartmentCell` of Rollen-Zuordnung),
  ANGELEGT, "Entfernen". The palette's Administration group has "Direkte Rollen".
- **"Rolle zuweisen"** (`add-assignment-dialog.tsx`, 520px): PERSON, a select of the answer's
  `users` (`sortUsers`, `userOption`: "Name · email"), its hint or the chosen person's last
  sign-in; then `RoleFields`. A missing person is "Bitte eine Person wählen" at the field;
  `assignmentProblem` reads a 409 (note "Diese Rolle hat die Person schon."), a 404 ("Diese Person
  gibt es nicht mehr. …"), a 400 at `userId` or `department` (marks the field), else
  `admin.errors.failed`. A create reloads the list, the session and the audit log; create and
  delete stay pending until the session has reloaded, because an assignment can take away the
  admin's own role (`refreshAssignments()`).
- **Remove** (`remove-assignment-dialog.tsx`): "Rolle entfernen?", who loses which role
  (`useMappingRole`: "Key-User (Vertrieb)"), and for an admin role `unassignNotes`: `self` (the
  session's user) and `localAdmin` (it comes back at the next sign-in). A 404 means it was gone
  already; the row leaves at once.
- **"Alle Tokens widerrufen"** (`all-tokens-page.tsx`, `revoke-all-tokens-dialog.tsx`): a text
  link under the PERSON cell on the first shown row of each person with two or more tokens
  (`revokeAllOffers`, counted over the whole list), accessible name "Alle Tokens von … widerrufen".
  The dialog names the count, "Jeder Widerruf steht im Protokoll." and links "Direkte Rollen";
  `useRevokeUserApiTokens` (`DELETE /api/v1/admin/users/:id/api-tokens`) drops the person's rows
  at once (also on a 404) and reloads the list, the own tokens and the audit log. The status
  line reports `revokedAll` with the answer's count, or `alreadyRevokedAll` for 0 or a 404.
- **"Sitzungen beenden"** (`end-sessions-dialog.tsx`): a secondary button left of "Rolle
  zuweisen" in the header; the dialog (520px) picks the person from the answer's `users` (the
  select of "Rolle zuweisen", so also people without a direct role), says what ending does
  (`admin.endSessions.mailPaused` appended to the description while `session.mail`: the person's
  mails pause until their next sign-in, ADR-0036) and that it is audited, and warns for the
  admin's own sessions (`admin.endSessions.self`).
  `useEndUserSessions` (`DELETE /api/v1/admin/users/:id/sessions`) reloads the session and the
  audit log. It waits for that reload only when it ends the admin's own sessions (the user id from
  the session cache); anyone else's end on the DELETE's answer and reload in the background (the pattern). Tests hold the reload with `holdRequest` (`test/hold-request.ts`):
  `test/role-mappings.test.tsx`, `test/role-assignments.test.tsx`; a 404 is `admin.assign.personGone`, other failures `admin.errors.failed`, the dialog
  stays open. The status line reports `ended` with the answer's count, or `noneOpen` for 0. The
  leaver note names the step; the "Alle Tokens widerrufen" dialog's last line points here.
- **Protokoll:** ART "Direkte Rollen" (`role-assignments`); `auditWhat` reads
  `role-assignment-create` / `-delete` as `assignmentCreated` / `assignmentDeleted` ("hat Anna
  Weber die Rolle Key-User (Vertrieb) zugewiesen" / "entzogen"). ART "Sitzungen" (`sessions`): `sessions-end` reads as `sessionsEnded` with its count ("hat 2 Sitzungen von Anna Weber
  beendet"; `whatValues` passes `count` as a number, so the plural applies). ART "Vorschläge"
  also lists `comment-delete`, read as `commentDeleted` ("hat in Vorschlag #13 „Angebote
  per REST ins ERP“ einen Kommentar gelöscht"; never the text, the log has none), and
  `proposal-edit`, read as `proposalEdited` ("hat in Vorschlag #12 „CRM einführen“
  geändert: Titel, Beschreibung": the current title and the names of the changed texts, with the
  redaction's field labels; never an earlier text).
- Texts live in `admin.roleAssignments.*`, `admin.assign.*`, `admin.unassign.*`,
  `admin.endSessions.*`, `admin.allTokens.revokeAll*` and `admin.allTokens.revokedAll`; the department fields reuse
  `admin.add.*`. A `Trans` link is `<a>` (a `<link>` tag is an empty HTML element and loses its
  text).
