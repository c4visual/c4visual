# Stammdaten map

From `masterDataLineage` and `lineageMatrix`; no groups, no filters.

- **Object graph** (the focus object, or all): the `masterData` node, its `attributeGroup` nodes
  inside (folded for Management; an object without groups stands for its implicit group); per
  group `leading` → the leading system or module, `maintains` from each maintaining department
  (`department` nodes), `consumes` → each declared consumer (`manual` status when only manual
  interfaces deliver); object-level consumers from the object; one `interface` edge per interface
  that delivers the object or a group (`MasterDataLineage.receivers`), its endpoints drawn. Data
  findings on the data node; processes' and roles' findings never land on a department node.
- **`matrix` (`ViewMatrix`):** the Datenhoheitsmatrix of every object, whatever the focus:
  `systems` (columns), `rows` (`ViewMatrixRow` = `LineageMatrixRow` + `severity?`/`codes?` of the
  findings on the row's data; cells `ViewMatrixCell` = `LineageMatrixCell`), `refs`.
  `deriveMasterDataMatrix(model, diagnostics)` returns the same matrix alone, for a page that shows
  no object graph and so lays none out (apps/web's matrix route).
  `filterMasterDataMatrix(matrix, { text?, leadingOnly?, order? })` narrows it: rows
  whose object or group has every word of `text` in its name or DSL path, only the columns that
  lead a row (`leadingOnly`), each row's cells limited to the shown columns; the columns by
  `leadingCounts` (rows with an `L` cell, of the whole matrix), most first, then key (`order`
  `leading`, the default) or in the derived key order (`key`). The derived matrix stays by key.
  Tests: `test/master-data-matrix-filter.test.ts`.
