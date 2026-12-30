# Behavior

- **Pipeline:** classify every path; check `dslVersion` (stop with C4V-FILE-005 if unsupported);
  `linkWorkspace` (`dsl`) over the catalog and department `.c4v` files only;
  `buildPartialModels` → `merge`; `propertyValueDiagnostics` (`dsl`, C4V-VAL-003: the linked
  files against the merged `propertyScales`); `parseBpmnFiles` over the classified BPMN files for
  `bpmnFilePaths(model)`; `withBpmnStepNames` (keeps every model field but the replaced elements); `checkBpmnLinks`; `stepSequencesOf`;
  `runRules(model, RULES, { stepSequences, documentsWithLostStatements, documents })` (the second from `dsl`: the documents a
  syntax error may have taken lines from); `layoutFindings` (FILE-006, PR-008); concatenate
  and sort all diagnostics. Links, rules and the result all see the named model. Rules also run on
  a model with syntax or reference errors (they skip dangling keys).
- **C4V-FILE-005** (error, spec §3 and §15) when `c4visual.json` is missing, is not a JSON
  object, or its `dslVersion` is not a string in `SUPPORTED_DSL_VERSIONS` (the same version
  written as a JSON number, `"dslVersion": 0`, is accepted). Params: `file`
  (`c4visual.json`), `dslVersion` (the string as written, the JSON text of any other value, `""`
  when the file or the key is missing), `supported` (list). Source: the last `"dslVersion"` key
  of the root object (the one `JSON.parse` keeps), else the start of the file; none when the file
  is missing. No `target`. A leading BOM is ignored.
- **Ignored files** are not parsed at all. A `.c4v` or `.bpmn` file among them (`isOutsideLayout`:
  a `.c4v` outside `catalog/` and `departments/<id>/`, a `.bpmn` outside `departments/<id>/`;
  extensions case-sensitive) is **C4V-FILE-006** (warning, spec §3;
  `ClassifiedFiles.outsideLayout`); other files (README, images) report nothing. A `bpmn` path
  pointing outside `departments/<id>/` is C4V-PR-001 (not found) besides the file's FILE-006.
- **C4V-PR-008** (info, spec §13): a `.bpmn` file below `departments/<id>/` that no process names
  (not in `bpmnFilePaths(model)` of the named model). The file is not read, so an unreadable one
  gets only this finding; a file another department's process names counts as named. Both layout
  findings: params `file`, source the start of the file (0:0-0:0, so the department filter and the
  file tree place it by folder), no `target`; none after C4V-FILE-005.
- **Step names** (spec §13, "names come from the BPMN file"): for each process whose `bpmnFile`
  parsed, a step without a DSL name (or with a blank one, as for C4V-PR-006) takes the `name` of
  the flow node with its id, from any pool of the file; events and gateways included. The DSL name
  wins. Steps whose id is no flow node (C4V-PR-002), unnamed flow nodes, and processes whose file is
  missing or unreadable keep what the DSL says; processes without `bpmn` are untouched. The filled
  `name` sits right after `id`, where the DSL builder puts it; element and step order stay. No
  finding changes: PR-006 only looks at processes without BPMN. Views read `ProcessStep.name`, so
  the journey shows BPMN names without the BPMN file.
- **Step sequences:** for each process whose `bpmnFile` parsed: `order` = `stepOrder(document)`
  (every flow node of every pool, the display order); `flow` = `flowGraph(document)`, which the
  handovers, PR-003 and PR-005 follow (ADR-0030); both computed once per file and the same
  objects in every process naming it; `lanes` = per flow node the closest lane the
  process maps with a `lane` statement, looking at the node's innermost lane, its enclosing lanes
  (a sub-process's own lanes sit in the sub-process's lane), then its pool (participant); without
  a mapped one, the innermost lane, else the pool. A missing or
  unreadable BPMN file gives no sequence, so the rules use the written order. A missing file is
  C4V-PR-001, an unreadable one C4V-PR-007 (both from `bpmn`), so the user learns why; a file with
  an element id the BPMN parser would drop (`Prüfung_1`) is unreadable too (`unsupportedId`), and so is one with an
  element of the BPMN namespace the parser would drop (`<bpmn:usertask>`) or with a tag name it
  cannot read (`<x:prüfung>`; both `unsupportedElement`). A BPMN file
  built to stop the compile is a finding too (`test/hostile-files.test.ts`): nested deeper than
  100 elements it is C4V-PR-007 `tooDeep` in every runtime, and its flow graph grows with the
  file (connectors, `bpmn`), not with the product of two node sets, except for link events with
  several catching events of one name (open in #148).

- **Applying operations** (`applyOperations`): one workspace session (`dsl`) links the input's
  `.c4v` files once at the start and everything once before the compile; the input's declared keys (for composing renames) come from its partial
  models, without a merge, and the `.bpmn` files the hints read are parsed once, as the files will
  be (`extraChanges` included, so a step linked on a generated BPMN draft lands in its order). A drawing that an operation has deleted no longer counts for the ones after it (#882); no operation writes one.
  Each operation gets `PlanHints` whose `stepOrder` is lazy: an enumerable getter that, on
  its first read, merges the partial models (no BPMN, no rules) and gives `stepOrder(document)` of
  every process whose `.bpmn` file parses. Only `linkStep` reads it (when it creates a step), so
  the other operations plan without building, merging or reading BPMN. The hints are retired when
  the next linked workspace gets its own and when the batch ends: a `stepOrder` not read by then
  throws when read, since the files it would read have changed. `planOperation` plans,
  `applyWorkspaceEdit` applies, and the session parses the changed `.c4v` files again. In between nothing is linked ahead: a reference is linked when a planner or a
  hint reads it, to what it names in the workspace as the operation before left it (`updateUnlinked`, #870). Linking every file that refers into the changed one after each operation gave the same answer and took most of the time (`test/one-by-one.ts` still does it, for the comparison). Then
  `extraChanges` are applied and `compileLinked` compiles the result on the session's workspace
  (as the incremental compiler does; without `base`, the input too). Partial models are cached by
  `ParsedFile`, BPMN parses by path and content, step orders by parse. An operation that changes
  no `.c4v` file (a link the step already has) is not parsed again: the next one gets the same
  workspace and hints. The hints also carry `workspacePaths`, the paths of the files as the
  operations before left them (`.bpmn` files and the documents' texts included; a planner deletes a diagram
  or a text only when it is there), and `drawnTasks`, the tasks of each readable drawing, as lazy as `stepOrder`; a plan without edits, creates or deletes keeps the files and so the hints.
  The planning loop (`planInOrder`) is shared with `plannedDeclarations`, which runs it without a
  compile and answers per operation the keys its partial models gain.
- **Texts of documents** (ADR-0049, #562): a `FileSet` never holds a Markdown file. `planInOrder` keeps the paths of
  `ApplyOptions.documents` beside the files: a planned deletion of one goes into `deleted`, the later operations see it as
  gone, and the compile gets the list without it. Without the list no operation deletes a text. Extra changes bring a
  new text. The `planHash` covers the content ids of deleted files
  and of the documents' texts that `extraChanges` replace (#568).
- **The interview's answer:** with `ApplyOptions.interview` a document that loses its last `describes` line stays
  (`planKeepingDocuments`); `AppliedOperations.operations` are the operations with that answer, which the server stores.
- **Summaries** (`summarizeOperation`): `{ op, params }` for `edit.summary.<op>` in
  `packages/i18n`. `params` are the operation's present fields except `op`, by name in name
  order: strings, numbers, booleans and key lists as they are; `uses` → the target keys; `steps`
  → the step names; `trigger` → its kind, plus `schedule`; a `setMeasureField`'s data links:
 `time` → the field its path ends at, `by` and `where` → the field each path ends at,
  `formula` → its operands (`formulaOperands`); a field set to `null` is named in `removed`
  (sorted). From the operation alone, so a refused or re-planned batch summarizes alike.
  The interview-only `writeDepartmentText` returns `{ path, mode, lines }`, with physical lines
  counted without an empty trailing line; it never copies raw DSL into the summary. The source
  remains in the original operation for later review.
- **`planHash`** (`planHashOf`, public): SHA-256 (written out in `plan-hash.ts`: Web Crypto is
  async and missing outside secure contexts) of the UTF-8 canonical JSON
  `{"upsert":[[path, content], …],"delete":[path, …]}`, both sorted by path.

- **Incremental compile** (`createCompiler`): `load` and `update` pass the catalog and department
  `.c4v` files to the session (`load` replaces its workspace, so the compiler owns it; other paths
  never reach it) and take its `linked` workspace. A file whose `ParsedFile` is the same object as
  last time keeps its partial model (the session keeps the object for files it did not relink);
  the others get a new one (`buildPartialModel`). A `.bpmn` file is parsed once per content and
  cached by path; a changed or deleted file drops its entry. Then `compileLinked` (the tail of
  `compile`) runs merge, step names, links, step order and rules on the whole model. With an
  unsupported `dslVersion` the session is still updated, partial models are not built, and the
  result is that one C4V-FILE-005; fixing the version compiles the current files. On shared
  services, a document a language server has open wins over the upserted text (the session's
  rule), and so does a `c4visual:/` document of a catalog or department file that another caller
  adds: the result is then what those texts compile to. The compiler limits its session to the
  catalog and department `.c4v` files (`session.limitTo`), so a document the language server
  builds for a file outside the layout (an open buffer, a file event) is no part of the compile
  and exports nothing: the file stays C4V-FILE-006 and nothing else, as in `compile`
  (`test/incremental-outside-layout.test.ts`).
