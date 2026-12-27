# Declaration insertion

Where the planners put a new declaration, and why. The planners choose deterministic insertion
gaps. Git still performs ordinary three-way text merges; sorted IDs do not make every pair of
additions commute. No author text is sorted, no union merge is installed, and the Expert refresh
resolves remaining conflicts.

## Departments

For roles, local systems, local interfaces and processes:

1. If that kind exists, insert after the greatest smaller ID, or before the smallest ID when
   there is no smaller one. Compare UTF-16 code units, independently of the locale. Neighbours
   may be in the department's contributions; ties use file path and source position.
2. If the kind is absent, start it in the named declaration. Follow the nearest preceding kind
   in **roles → department uses → local systems → local interfaces → processes**. If none exists,
   precede the first following kind; with neither, follow the declaration's metadata or use its
   empty block. A role's nested `uses` is never a department landmark.
3. Preserve existing source order, even when the author wrote IDs out of order. This policy
   chooses a new declaration's neighbour; it does not promise a globally sorted old file.

The normal primitives preserve comments, existing child text, indentation and line breaks. The
compact-block and combined department/role `usedBy` handling stays in force. Usage purpose and
list grouping are unchanged.

## Documents

A document does not go beside its id neighbour but beside what it is about (ADR-0049, `ops/document.ts`): directly after
the process its first `describes` names, also in a contribution; in the catalog after the system (a module's system) or
the interface. So two proposals for different processes insert at different places. Without a `describes` line it goes
before the first declaration of the block that declares the department (its first role, process, …), in the catalog before
the first declaration of the first file, by path, that declares a system. That place is never the one behind the last
process. Two documents of one process still share a gap and conflict.

## Catalog

`addSystem`, `addInterface`, `addMasterData`, `addTransactionData` and `promoteLocal` insert a
new top-level declaration into the catalog file they choose (`catalogFileFor`, or the operation's
`file`) by the same rule (`catalogDeclarationEdits` in `packages/dsl/src/edit/ops/catalog-file.ts`,
`insertDeclaration` in `primitives.ts`):

1. Among the file's top-level declarations of the same keyword, after the one with the greatest
   smaller ID, below a trailing comment on its last line. IDs compare by UTF-16 code units,
   independently of the locale; ties use the source position.
2. With no smaller ID, before the one with the smallest ID, above the comment lines directly
   above it.
3. A file without a declaration of the keyword gets the new one at its end. Only the chosen file
   is read; other catalog files are no neighbours.

It is one insertion. No existing line moves, and a file written in the authors' order is not
read as sorted: in the example's `systems.c4v` a new `qms` follows `plm`, the greatest smaller
ID, wherever `plm` stands. One blank line separates the declaration from each neighbour: an
existing blank line stays, a missing one is written with the declaration. "Same kind" is the
keyword: `masterData` and `transactionData` share a catalog file but are placed each among their
own keyword, so the two blocks do not mix.

## Why this placement

- **Appending conflicts every time.** Two imports that each append insert at the same base
  position, the end of the file. In ID order two imports conflict only when they share a gap
  between two existing declarations, so the chance grows with the new rows per import and falls
  with the size of the catalog. Measured with the real planners and `git merge-tree` on a catalog
  of 120 systems: one or three new systems per import conflicted in 0 and 3 of 40 trials in ID
  order, and in 40 of 40 when appended. A first bulk import of 30 or more rows conflicts either
  way, in a few regions instead of one block at the end.
- **Same-anchor insertions stay conflicts.** When both sides insert new lines at the same base
  position (adjacent same-kind additions, missing kinds sharing a fallback, empty or one-line
  departments), any three-way text merge reports a conflict. Moving a declaration inside its gap
  changes nothing Git sees. Starting a missing kind elsewhere would break the kind order; a union
  merge breaks braces silently; resolving insertion-only conflicts automatically, or replaying a
  proposal's operations on a new `main`, would be a new merge model beside
  [ADR-0023](../../../docs/adr/0023-change-proposal-workflow.md) and would lose or invent text.
  Following core invariant 4, such conflicts stay visible: review blocks the merge, and an Expert
  resolves them with the refresh, without data loss.

## Tests

- `packages/dsl/test/edit-declaration-order.test.ts`, `edit-one-line-department.test.ts`: the
  department rule.
- `packages/dsl/test/edit-catalog-elements.test.ts` ("placement in id order"),
  `edit-master-data.test.ts`, `edit-transaction-data.test.ts` and `edit-promote-local.test.ts`:
  the catalog rule, also on the golden workspace.
- `apps/server/test/proposal-refresh.test.ts` ("declaration insertion matrix"): the fixtures of
  `proposal-insertion-fixtures.ts` as form proposals through review, merge and refresh in both
  merge orders, with real Git.
