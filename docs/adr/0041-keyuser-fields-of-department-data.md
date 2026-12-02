# ADR-0041: KeyUser proposals may add and describe the fields of their department's data

- **Status:** Accepted ("Describe and add fields"; the details following ADR-0026's pattern
  and invariant 8, and marked so in [Further decisions](#further-decisions))
- **Date:** 2026-11-28
- **Amends:** [ADR-0008](0008-roles-department-scope-oidc.md) (a second exception to the
  department paths for KeyUser operation proposals, beside ADR-0026's).
  **Generalizes:** [ADR-0026](0026-keyuser-maintained-by.md) (the same three conditions, the same
  channels and the same proposal replay, for field operations; `setMaintainedBy` stays exactly as
  decided there).
  **Builds on:** [ADR-0021](0021-one-write-path.md) (`authorizeChange`, the gate),
  [ADR-0022](0022-semantic-edit-operations.md) (edit operations, planned-path authorization; the data-model
  operations in its [Update 2026-11-28](0022-semantic-edit-operations.md#update-2026-11-28-kpi-and-field-operations)),
  [ADR-0023](0023-change-proposal-workflow.md) (proposal scope, add commits, refresh) and
  [ADR-0040](0040-business-data-model.md) (fields keyed per object, in master-data groups and
  transaction data)

## Context

Stammdaten groups and transaction data have fields ([ADR-0040](0040-business-data-model.md)):
`field nummer "Kundennummer" { … }` with a type, a key flag, a code list, references, a unit,
aliases, a caveat and a description. What a field means, which codes it takes and what people call
it is known best in the department that enters the data or creates the record; its type, its key
and its references are modelling decisions that IT owns, because measures, the derived business
model and the sources build on them.

The fields are declared in the catalog (`catalog/masterdata.c4v` in the example), which IT owns
(ADR-0003). ADR-0008 limits KeyUser proposals to `departments/<id>/**`, and ADR-0022 authorizes
every operation on the paths its plan touches. ADR-0026 made the first narrow exception: an
operation proposal may toggle the KeyUser's own department in a catalog group's `maintainedBy`,
and its Consequences say that every further catalog change open to departments needs its own ADR.

The maintainer decided "Describe and add fields": for the data their department
maintains, key users propose new fields with name and meaning and describe existing ones (meaning,
code list, aliases, caveat); type, key, references and the leading system stay with IT; a second
narrow exception beside ADR-0026; the interview may do the same. Not chosen: describe only; IT
only. KPIs and reports need no exception: they live in the department's own folder.

This is its own ADR rather than an amendment of ADR-0026: ADR-0026 decides one statement of
master-data groups, while this exception reaches transaction data too, through a relation
(`writes` of the department's own process steps) that ADR-0026 does not know, and decides which
attributes of a declaration a department may set.

## Decision

### Who

A principal **below the role `expert`** making a **`propose`** (ADR-0021) for a department in its
scope: a KeyUser for one of their departments, or an interview grant for its department
(ADR-0017). Viewers have no `propose` right and get none from here. Experts and admins need no
exception; a `commit` is never widened. Token scopes still cap it: the caller needs `propose`
(ADR-0024).

### Which data: the department's data

A field operation is the department's when its target, the object or group the field belongs to,
is one of these, **declared under `catalog/`**:

1. **A master-data group the department maintains:** an attribute group (`data:kunde.allgemein`)
   whose `maintainedBy` names the department, or a master-data object without `group` blocks
   whose object-level `maintainedBy` names it (its implicit group, spec §8). Fields of another
   group of the same object are not the department's.
2. **Transaction data the department's own process steps write:** a `transactionData` that a step
   of a process declared in the department's block (`departments/<id>/`, spec §12, §13) names in
   its `writes`, or whose `partOf` header, directly or through further headers, such a step writes
   (a step writing a header writes its lines, as the derived model reads it, ADR-0040 §7).
   Reading it (`reads`), carrying it over an interface or using its `origin` system does not
   count.

The relation is read on the **files the operations are planned on**: the target's head for a new
plan (`previewEdits`, `proposeOperations`, the interview's submit re-plan) and the merge base for
the proposal-scope replay below. It is never read on the batch's own result: a batch that adds the
department to a group's `maintainedBy` (`setMaintainedBy`) or links a step that `writes` a record
does not open that group's or record's fields in the same batch. Once an Expert merged it, the
next proposal may.

Data declared in the department's own files (`local masterData`, `local transactionData`, spec
§12) gets no exception and needs none: it is authorized on its path like every operation, with
every attribute, and another department's local data is refused by its path.

### Which operations and attributes

The exception covers exactly two of ADR-0022 catalog operations, and only these attributes
of a field (the DSL statements of ADR-0040 §3, names the operations' fields and maps
them one to one):

| Operation | A KeyUser may set | Never |
|---|---|---|
| `addField` (a new field in the department's group, implicit group or transaction data) | the id (optional; the planner suggests one), the display name (required), `description` (the meaning), the code list (`value` lines), `aliases`, `caveat` | `type`, `key`, `references`, `unit` |
| `setElementField` kind `field` (an existing field of the department's data) | `description`, the code list, `aliases`, `caveat`: set, replace the list or clear it (`null`, ADR-0022 field rules) | the display name, `type`, `key`, `references`, `unit` |

- An operation that sets a field outside its "may set" column is **not an exception operation**:
  its catalog file is judged by its path alone, so the whole batch is refused below `expert`
  (403 `forbidden`). The check reads the operation's own fields, never a re-plan: the field
  operations carry which attributes they set.
- **Never through the exception:** the group's `leading`, `maintainedBy` of another department,
  `consumers`, `owner`, `attributes`, the record structure (`setGrain`, `setPartOf`,
  `setSnapshot`), `attributesToFields`, removing a field (`removeDeclaration`), changing a field's
  id (the F2 rename, invariant 3), moving a field to another group, the object's own statements
  (its display name, `key` label, `description`, `aliases`, `caveat`), and promote and map (review
  actions, Experts, ADR-0022).

### The exception in `authorizeChange`

ADR-0026's three conditions, generalized. A `propose` whose plan touches a path outside the
principal's department paths is allowed only when all of these hold:

1. **Operation-sourced:** the write comes from edit operations the server planned itself, over
   the channels of ADR-0026: the guided forms (`previewEdits`, `proposeOperations`, origin `form`)
   and the interview (`proposeOperations` on transport `interview`). The server derives the
   operations and their plan from its own re-plan (ADR-0022), never from what a client claims.
2. **Own department:** every `setMaintainedBy` names a department in the scope checked
   (ADR-0026), and the target of every field operation is the data of at least one department in
   that scope. Field operations name no department: the server derives it from the model above,
   so a client cannot name another department's group or record.
3. **Only those statements:** the only paths outside the department paths are the `catalog/`
   files that declare the named groups and targets, and every edit there comes from
   `setMaintainedBy` or from a field operation of this exception. Any other edit to such a file,
   a created or deleted catalog file, an `extraChanges` path there, or any other catalog or
   foreign path refuses the whole batch (reason `department`, may append a more
   specific reason to the closed list, ADR-0022).

A batch may mix field operations with `setMaintainedBy` and with ordinary operations on the
department's own files (a measure, a report, a process; the interview's draft does). The check
runs wherever operations are authorized (`previewEdits`, `commitEdits`, `proposeOperations`); it
never applies over `git`.

The server side generalizes `apps/server/src/write/maintained-by.ts`: the catalog files of a plan
whose change comes from exception operations alone, each with the departments that vouch for it,
computed only from the server's own plan of a request's operations or from the replay of a
proposal's stored operations; `authorizeChange` takes the answer as it takes
`ChangeRequest.maintainedBy` today.

### What stays path-limited

As in ADR-0026: uploads, the DSL editor (also "Als Vorschlag speichern"), modeler saves, MCP
`propose_change`, git pushes and the interview's free-text fallback `writeDepartmentText` (never
the catalog, ADR-0022) send `FileChanges` or text, not operations, and stay limited to
`departments/<id>/**`. A KeyUser who types the same field description into the catalog in the
editor is refused. The spreadsheet import is no channel of this exception: KeyUsers import only
their department's local tools, and the `fields` sheet is an Expert and admin import (ADR-0032).
A future channel that submits operations gets the exception only when its own ADR says so.

### Proposals: create, add operations, add commits, refresh

The exception covers the whole life of the author's proposal, as ADR-0026's does:

- **Create** and **add operations** to an open proposal: the check above on the new operations.
- **Scope of the proposal** (`changedPaths(mergeBase(target, head), head)`, ADR-0023): a catalog
  path in that set is in scope when replaying the proposal's stored `setMaintainedBy` and field
  operations, in their stored order, on that file at the merge base gives exactly the file at the
  head, every field operation's target is the data of a department of the author at the merge
  base, and every `setMaintainedBy` names one. Otherwise the path is out of scope.
- **Add commits** that are `FileChanges` must not touch such a catalog file; git pushes get no
  replay and stay path-limited for the whole proposal.
- **Refresh** without conflicts keeps the change in scope as long as the replay still holds. When
  it no longer does (main changed the same field, or the group's `maintainedBy` no longer names
  the department), the author can no longer add commits or refresh, and the proposal stays open
  for review (ADR-0023).
- The proposal is listed under the department the exception counted for it, as ADR-0026's
  `setMaintainedBy` proposals are (`apps/server/src/proposals/paths.ts`).

Everything else is unchanged: the "no new errors" gate (ADR-0021), the batch limits (1–50, the
interview's 1–200, ADR-0022), Expert review and merge (ADR-0023), and AI never commits
(invariant 10). The catalog changes only when an Expert merges.

### KPIs and reports need no exception

`addMeasure`, `addReport`, `setMeasureField` and `setReportField` (ADR-0022, Update 2026-11-28)
plan only into the department block in `departments/<id>/` (ADR-0040 §2) and are authorized on
those paths: a KeyUser maintains their own department's KPIs and reports, and another
department's are refused by path. A measure that names catalog fields (`from`, `time`, `by`,
`where`) still edits only the department's file.

### Delivery

The check lives in `apps/server` (with the 403 tests for another department's
group, a forbidden attribute, a viewer and an MCP grant) and updates the descriptions of the
exception in [docs/architecture/overview.md](../architecture/overview.md) and the threat table of
[docs/operate/security.md](../operate/security.md) describe it; the form „Feld vorschlagen /
beschreiben“ on "Mein Bereich" offers no control for type, key, references or the leading
system; the
interview draft the same operations under the same check.

## Further decisions
Following ADR-0026's pattern and invariant 8, these points of detail are settled:

- **A new ADR, not an ADR-0026 amendment** ("a second narrow exception beside ADR-0026"): the exception
  reaches transaction data through `writes`, which ADR-0026 does not know.
- **`unit` stays with IT** (following the closed list of what key users set): a unit belongs with
  the type it measures, and a unit that names a field is a reference.
- **An existing field's display name stays with IT** (following the list for existing fields:
  meaning, code list, aliases, caveat): an alternative name goes into `aliases`.
- **The relation is read before the batch** (the safe default of a narrow exception, following
  ADR-0026's replay on the merge base and invariant 8): a batch cannot open fields for itself.
- **Lines through their header** (following the derived model, "a step writing a header
  writes its lines"): writing `rechnung` makes `rechnungsposition` the department's data.
- **The import is no channel** (following ADR-0032's KeyUser rule: who imports stays as ADR-0032
  has it).

## Consequences

- Departments describe their data where the model keeps it, in the catalog, without `local`
  copies: one field, one meaning, which measures, MCP and the AI context pack read.
- The catalog's type system stays IT's: a KeyUser proposal never changes how a field is typed,
  keyed or joined, so measures and the derived model change only through an Expert.
- Department scope for operation-sourced proposals now also needs the model (which groups a
  department maintains, which records its steps write), not only the plan; the proposal replay
  reads the merge base's model. Uploads, the editor and git keep the simple path rule.
- More KeyUser proposals touch `catalog/` files, so refreshes conflict there more often; an Expert
  resolves them (ADR-0023).
- A department that wants to describe a record it only reads, or a group it does not maintain,
  first proposes the `maintainedBy` (ADR-0026) or the process step, or asks IT.

## Alternatives considered

- **Amend ADR-0026:** one exception ADR, but its title, operation and replay are about one
  statement of master-data groups; transaction data and per-attribute limits would blur it.
- **Describe only** (not chosen by the maintainer): no new fields from departments; a field only the
  department knows waits for IT.
- **IT only** (not chosen by the maintainer): no exception; the forms and the interview could not
  record what a field means.
- **Field operations that name the department**, like `setMaintainedBy`: whether a department
  maintains a group or writes a record is a fact of the model, so the server reads the model
  anyway, and a named department could disagree with it.
- **Every field attribute:** simpler forms, but a KeyUser proposal could change a type or a key
  that measures and the sources build on.
- **Read the relation on the batch's result:** one batch could add the department to any group's
  `maintainedBy` and then describe its fields, widening the exception to every group.
- **Local copies of catalog fields in the department:** path-based permissions stay pure, but the
  same field lives twice and needs a merge rule (as ADR-0026 rejected for `maintains`).
