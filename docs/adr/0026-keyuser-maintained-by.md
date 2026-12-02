# ADR-0026: KeyUser proposals may change their department's maintenance of catalog Stammdaten

- **Status:** Accepted
- **Date:** 2026-11-05
- **Updated:** 2026-11-13: `file_has_errors` covers every syntax error, C4V-SYN-001 and
  C4V-SYN-003, as in
  [ADR-0022, Update 2026-11-13](0022-semantic-edit-operations.md#update-2026-11-13-syntax-errors).
- **Updated:** 2026-11-14: the language's open questions moved from spec §17 to the roadmap's
  backlog; the two references below follow.
- **Updated:** 2026-11-28: [ADR-0041](0041-keyuser-fields-of-department-data.md) adds the second
  exception beside this one, the fields of a department's data, with the same three conditions,
  channels and replay; this ADR's `setMaintainedBy` exception is unchanged.
- **Amends:** [ADR-0008](0008-roles-department-scope-oidc.md) (KeyUser proposals are no longer
  limited to `departments/<id>/**` alone: one operation may reach a catalog group's
  `maintainedBy`).
  **Builds on:** [ADR-0021](0021-one-write-path.md) (`authorizeChange`, the gate),
  [ADR-0022](0022-semantic-edit-operations.md) (edit operations; this is the first exception to
  authorizing on the planned paths) and [ADR-0023](0023-change-proposal-workflow.md) (scope of
  added commits and refreshes).

## Context

A department knows best which Stammdaten it enters and maintains (Pflegeverantwortung). The
KeyUser design "Mein Bereich" shows "Stammdaten, die wir pflegen", and departments want to correct
it through a guided form ("Pflege ändern") and through the interview (ADR-0017).

That fact is not in the department's files. `maintainedBy` is a statement of an attribute group,
or of a master-data object without groups (spec §8), and Stammdaten are declared in the catalog
(`catalog/masterdata.c4v` in the example), which IT owns (ADR-0003). ADR-0008 lets KeyUsers propose
changes only to files under `departments/<id>/**` of their departments, and ADR-0021 and ADR-0022
authorize every operation on the paths its plan touches. So today a KeyUser cannot propose the one
catalog fact that belongs to their department, and the language's open questions (then spec §17,
now in the roadmap's backlog) ask whether KeyUsers should propose catalog changes directly instead
of `local` + promote.

The catalog must stay the single source of truth for Stammdaten: one declaration per object and
group, with exactly one leading system per group (ADR-0005). Whatever departments record must
land there, and nothing else in the catalog may open up to them.

## Decision



### The operation

- **`setMaintainedBy { group, department, maintains }`** is added to the edit operations of
  ADR-0022 (additive). `group` is the `data` key of a catalog master-data object or group: an
  attribute group (`data:kunde.kontakt`) or a master-data object without `group` blocks, whose
  object-level statements are its implicit group (`data:arbeitsplan`), declared under `catalog/`.
  `department` is an org key of a declared department. `maintains: true` adds the department to
  the group's `maintainedBy` (adding the statement when there is none); `false` removes it
  (removing the statement when the list becomes empty).
- It is **idempotent**: adding a department that is already listed or removing one that is not
  plans no edit. It changes one department in one list and nothing else: never `owner`,
  `leading`, `consumers`, `attributes` or another department in the same list.
- The planner fails with `not_found` (unknown group or department) or `wrong_kind` (a key that is
  not a group, such as transaction data or an object that has `group` blocks), and with
  `file_has_errors` on a file with a syntax error (C4V-SYN-001 or C4V-SYN-003, Update
  2026-11-13), like every planner.
- Its summary `{ op: "setMaintainedBy", params: { group, department, maintains } }` renders through
  `edit.summary.setMaintainedBy` in de and en, so the review reads "Vertrieb pflegt
  Kontakt- und Vertriebsdaten (Kundenstamm)" rather than a text diff of the catalog.

### The exception in `authorizeChange`

`authorizeChange` (ADR-0021) allows a `propose` whose plan touches a path outside the principal's
department paths only when all of these hold:

1. **Operation-sourced:** the write comes from edit operations that the server planned itself:
   the guided forms (`previewEdits`, `proposeOperations`, origin `form`) and the interview
   (`proposeOperations` on transport `interview`). The server derives the operations and their
   plan from its own re-plan (ADR-0022), never from what a client claims.
2. **Own department:** every `setMaintainedBy` names a department in the principal's scope: one of
   a KeyUser's departments, or the department of an interview grant (ADR-0017).
3. **Only that statement:** the only paths outside the department paths are the `catalog/` files
   that declare the named groups, and the edits there come from `setMaintainedBy` alone. Any other
   edit to such a file, or any other catalog or foreign path, refuses the whole batch (reason
   `department`).

A `setMaintainedBy` on a group of a `local masterData` in a department file (spec §12) gets no
exception: it is authorized on its path like any operation, so it is refused for another
department's file.

A batch may mix `setMaintainedBy` with ordinary operations on the department's own files (the
interview's draft does). The check runs wherever operations are authorized (`previewEdits`,
`commitEdits`, `proposeOperations`); it widens only `propose`, since Experts and admins already
commit to the catalog. Token scopes still cap it: the caller needs `propose` (ADR-0024).

### What stays path-limited

Uploads, the DSL editor (also "Als Vorschlag speichern"), modeler saves, MCP `propose_change`,
git pushes and the interview's free-text fallback `writeDepartmentText` send `FileChanges` or text,
not `setMaintainedBy`. They stay limited to `departments/<id>/**` exactly as ADR-0008 says: a
KeyUser who types the same `maintainedBy` change into the catalog in the editor is refused. A
future channel that submits operations gets the exception only when its own ADR says so.

### Proposals: create, add commits, refresh

The exception covers the whole life of the author's proposal, as ADR-0023 requires, not only its
creation:

- **Create** and **add operations** to an open proposal: the check above on the new operations.
- **Scope of the proposal** (`changedPaths(mergeBase(target, head), head)`, ADR-0023): a catalog
  path in that set is in scope when replaying the proposal's stored `setMaintainedBy` operations,
  in their stored order, on that file at the merge base gives exactly the file at the head, and
  every one of them names a department of the author. Otherwise the path is out of scope.
- **Add commits** that are `FileChanges` (upload, editor, MCP) must not touch such a catalog file
  themselves (path-limited, see above); the earlier `setMaintainedBy` change stays in scope by the
  replay. Git pushes get no replay and stay path-limited for the whole proposal (note at
  ADR-0023's permission table).
- **Refresh** without conflicts keeps the change in scope as long as the replay still holds. When
  it no longer does (main changed the same statement and an Expert resolved the conflict), the
  author can no longer add commits or refresh, and the proposal stays open for review, as ADR-0023
  says for a creator whose rights no longer cover the change.

Everything else is unchanged: the "no new errors" gate (ADR-0021), Expert review and merge
(ADR-0023), and AI never commits (invariant 10). The catalog changes only when an Expert merges.

### Delivery

Stories `dsl-edit-maintained-by` (the variant in `model` and `api-contract`, the planner),
`server-maintained-by-scope` (the exception in `authorizeChange`, the `apps/server` scope rule)
and `web-form-masterdata-maintenance` ("Pflege ändern" on "Mein Bereich") build it; the interview's
Stammdaten drafts use the same operation.

## Consequences

- Departments record the Stammdaten groups they maintain where the model keeps them, in the
  catalog, without `local` copies or a second source; "Stammdaten, die wir pflegen" and the
  Stammdaten views read one fact.
- ADR-0003's "departments can't change shared elements directly" still holds: they propose, an
  Expert merges.
- Department scope is no longer a pure path test for operation-sourced proposals: `authorizeChange`
  needs the plan (operations and their edits) next to the paths, and the proposal scope check
  needs the stored operations. Uploads, the editor and git keep the simple path rule.
- A KeyUser proposal can now touch a file that Experts and other departments edit, so refreshes
  can conflict on a catalog file; an Expert resolves them as for any conflict (ADR-0023).
- `owner` (Datenverantwortung), `consumers` and every other catalog statement stay IT's. Whether
  departments may propose more catalog changes directly stays an open question (the roadmap's
  backlog, formerly spec §17); each such change needs its own ADR. The second is
  [ADR-0041](0041-keyuser-fields-of-department-data.md): the fields of the groups a
  department maintains and of the transaction data its own process steps write.

## Alternatives considered

- **Nothing outside the department:** KeyUsers ask IT, or describe it in a comment. Simple and
  strict, but the form and the interview cannot record a fact only the department knows, and the
  design shows something the department cannot correct.
- **A department-side `maintains` statement** (`maintains kunde.kontakt` in
  `departments/vertrieb/`): path-based permissions stay pure, but the same fact lives in two places
  (catalog `maintainedBy` and department `maintains`), which needs merge rules, a conflict
  diagnostic and a migration, and breaks "one place per fact".
- **Any catalog change as a proposal:** KeyUsers may propose any edit to `catalog/**` and Experts
  review it. Most flexible, but it drops department scope for the whole catalog (ADR-0008), puts
  every catalog edit by any department in the review queue, and lets uploads and the editor reach
  shared elements that `local` + promote exists for (ADR-0003).
