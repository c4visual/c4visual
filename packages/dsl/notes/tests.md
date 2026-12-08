# Tests

- Parsing tests per construct area (`test/<area>.test.ts`); `test/example-workspace.test.ts`
  parses every `.c4v` file of the example workspace (catalog and departments) with zero
  diagnostics, and links the whole workspace with zero diagnostics.
- `test/workspace-session.test.ts`: a scripted sequence of edits on the example (edit a
  reference, delete a referenced file, an earlier duplicate id, move a department file, break and
  fix a syntax error); after each step the session's result equals `linkWorkspace` of the current
  files (texts, diagnostics, partial models, reference targets by file), and the files outside
  `relinked` keep their `ParsedFile`. Plus builds by other callers on shared services, two
  name-only effects on tiny fixtures and a session limited to some paths (`limitTo`: a skipped
  path, another caller's document outside the limit that is no workspace document, exports
  nothing and relinks nothing). Scripted edits, no fuzzing; the full link of a state
  is made once and reused by the steps back to it. The sequence loads the example and links
  it in full once, in `beforeAll` (the cold start is paid there), and the load's cases each check
  one thing of that result.
- `test/shared-parser.test.ts`: every set of services gets the same parser, lexer and message
  provider; concurrent links of three workspaces (resolving, unresolved, syntax error) equal their
  links one after another; resolved and lazily resolved references point into their own
  workspace; a throwing parse drops the parser.
- Soft keywords (spec §2): `test/dsl-keywords.test.ts` (the `Id` rule = `SOFT_KEYWORDS`,
  the reserved words at 1.0), `test/highlighting.test.ts` (the generated Monarch and TextMate
  grammars), the `soft keywords` block of `test/syntax-errors.test.ts` (swallowed on the next
  line, linked once in `beforeAll`). The compatibility fixture `test/fixtures/soft-keywords/` (every
  soft keyword of spec 1.1 and 1.2 as a declaration id, a reference, a property key and a BPMN id;
  the camelCase `overTime` and `loadsFrom` only as steps and property keys) is compiled with zero
  diagnostics by `packages/engine/test/soft-keywords.test.ts`; keep it at zero.
- Linking tests use `test/link-helpers.ts`: `link({ path: text })`, `target(workspace, file,
  refText)` (the resolved key), `summary`/`only` (compact diagnostics). One file per concern:
  `scoping`, `reference-kinds` (each row of spec §16, plus a completeness check against the
  grammar's reflection), `identifiers`, `placement`, `names`, `suggestions`.
- Builder tests: `test/model-builder.test.ts` (one `describe` per spec section, plus provenance,
  references, syntax errors and order) with `test/build-helpers.ts` (`build`, `buildClean`,
  `elementOf(built, key, kind)`, `at(range)`); `test/model-builder-example.test.ts` snapshots
  every example file (ranges compacted to `line:char-line:char`) and merges them without
  diagnostics. Update snapshots deliberately: `pnpm --filter @c4visual/dsl exec vitest run -u`.
- Language server: `test/lsp-navigation.test.ts` (definition and references across files: bare
  names, department-local names, dot paths per segment; one shared workspace from
  `test/lsp-helpers.ts`, plus langium/test `expectGoToDefinition`, `expectFindReferences`,
  `expectHighlight`), `test/lsp-symbols.test.ts` (`expectSymbols`), `test/completion.test.ts`
  (one case per row of spec §16, shadowing, keywords, BPMN ids, display names, ranking; one
  shared workspace, each case writes its probe file through the session), `test/hover.test.ts`
  (the facts through a JSON formatter, per segment; `hoverMarkdown`),
  `test/lsp-declaration-at.test.ts` (the declaration at markers in systems, parts, interfaces,
  groups, roles, steps and local systems, between declarations, and its range),
  `test/lsp-request-errors.test.ts` (over an in-memory `vscode-languageserver` connection, the
  dev dependency: `c4v/declarationAt` answers a result, a cancellation as `RequestCancelled`, an
  unknown document and a throwing handler as errors; a cancelled hover as `RequestCancelled`, which
  holds only with one `vscode-jsonrpc` copy) and
  `test/lsp-services.test.ts` (session on the shared services without validation: the example is
  loaded and edited once, in `beforeAll`, and each case checks one thing; the diagnostics
  publisher, Monarch keywords = the grammar's); `test/textmate.test.ts` (the TextMate
  grammar's `keyword.control` words = the grammar's word keywords, LF, scope name).
- Edit API: `test/edit-helpers.ts` is the round-trip harness. `roundTrip(files, plan,
  { idempotent?, linked? })` links (or takes `linked`, the link of `files` a test made once per
  file, e.g. the example in `beforeAll`), plans, applies and checks that (1) the result
  links without a SYN or REF finding the input lacks (code, file, params; ranges ignored), (2)
  text outside the edit ranges is byte-identical (checked independently of `applyTextEdits`) and
  files the plan does not name are unchanged, and (3) planning again on the result changes
  nothing (write plans so they are idempotent; `idempotent: false` only for a deliberate
  exception). It returns the edit, the new files and their link result for assertions on exact
  text or the model.
  **On a loaded CI runner**: a file's first link pays the cold start (the services,
  the grammar, the JIT), and a round trip on the example links it two or three times. So an edit
  test links its input once per file or block in `beforeAll` and passes it as `linked`, and a case
  whose round trip feeds several checks runs it once in a `describe`'s `beforeAll`, each check its
  own case: `edit-promote-local`, `edit-map-local`, `edit-add-process` and `rename` (one `describe`
  per case of the example), `edit-step-links` (the example linked once for the file),
  `edit-declaration-order` and `edit-one-line-department` (one link per shared input). No higher
  timeout. No test file links at collection time: no `async` describe, no top-level
  `await`; a link that throws there fails the whole file as a suite error, outside every timeout.
  A `test.each` names its cases from what is known without linking (the source files, a written
  list checked against the link in a case, as `edit-step-links`' o2c steps) and reads the
  `beforeAll` link inside the case.
  `test/edit-core.test.ts` covers `applyTextEdits`, the `WorkspaceEdit` helpers, every primitive
  and the literal writer on odd formatting (tabs, four spaces, one-line blocks, comments, CRLF,
  no final line break), one plan over two files of the example workspace and the harness's own
  failures. Each operation gets its own `test/edit-<area>.test.ts`.
  `test/edit-promote-local.test.ts` also compares the model elements without provenance (keys
  mapped through `renamedKeys`) and, on the example, the findings delta (only C4V-LOC-001 goes).
  `test/plan-operation.test.ts`: the dispatcher (`unsupported_operation` for every variant not in
  `PLANNED`, `file_has_errors`). `test/reference-text.test.ts`: system-relative,
  department-local and full paths, shadowing by a department-local id (also per reference type),
  written texts relinked, and `resolveReferenceText` = the linker on every reference of the
  example. `test/scope-preference.test.ts`: one name in several namespaces at a level (a field
  and a group of one object at `from`, a role and a local system at `role`): the linker, the
  builder's `from`, `resolveReferenceText`, `setMeasureField`, the rename and completion agree,
  and a duplicate within a namespace keeps its first. `test/scope-levels.test.ts`: the levels per site, the order of system parts, the
  department-relative names, namespaces and source order (a department without a parsed id has
  no department level). `test/edit-set-description.test.ts`: odd formatting cases, then replace
  or insert, remove and insert on every keyed declaration of the example, one joined plan per
  file (a round trip per declaration would take seconds).
