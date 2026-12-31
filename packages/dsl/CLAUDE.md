# @c4visual/dsl

The `.c4v` language: Langium 4 grammar, scoping, syntax-level validation, language server,
AST → model builder and the text-edit API. It is isomorphic (browser worker, server, CLI, VS Code)
and does no IO. Domain rules belong in `packages/model`, never here; the grammar is normative for
syntax, [docs/reference/language-specification.md](../../docs/reference/language-specification.md) for semantics.

## Run

```sh
pnpm --filter @c4visual/dsl generate             # langium generate + LF normalisation; never a bare `langium generate`
pnpm --filter @c4visual/dsl exec vitest run -u   # update snapshots, deliberately only
```

## Rules

- **Isomorphic:** Langium services work in a Web Worker and in Node; `EmptyFileSystem` in the
  browser, Node file-system access only in apps (`cli`, `vscode`). Never `langium/node` in `src`;
  `langium/lsp` only in `src/lsp/`, never reached from the main entry; `src/monarch.ts` imports no
  package (`test/isomorphic.test.ts` checks all three). `src` type-checks without Node types;
  tests (`test/tsconfig.json`) may use Node.
- **Generated code** (`src/generated/`) is never edited by hand; it is committed and CI fails when
  it is stale. Regenerate with the `generate` script (it rewrites CRLF to LF, and deletes the
  Monarch and TextMate grammars first so langium-cli does not stop to ask).
- A grammar change ships together with the spec update, the example update and builder tests
  (root checklist "adding a DSL concept").
- Keep the reserved-word list short (57 words, spec 1.0): value sets (`category`, `protocol`,
  `format`, `trigger`, `kind`) are identifiers checked by the validator, not keywords; a new
  keyword that collides with a value goes into `Value` as a soft keyword. Every keyword a
  version after 1.0 adds is a soft keyword (`SOFT_KEYWORDS_BY_VERSION`; `SOFT_KEYWORDS` = the `Id` rule, ADR-0040): every id position is an
  `Id`, never a bare `ID`, and the reserved words never grow
  ([grammar conventions](notes/grammar-conventions.md)).
- Grammar shape: `name` is the identifier, `displayName` the quoted name; statements go into
  `statements` arrays, never plain `=` assignments inside `( … )*` loops; cross-references are
  typed by namespace, accepted kinds are a validation (C4V-REF-002, spec §16).
- **Who reports what** (never one fact twice): this package's linking checks cover names, paths
  and references (SYN, REF, ID-002/003, FILE-001/002, VAL-001/002); the merge in `@c4visual/model`
  checks declarations by key (ID-001, FILE-003/004, VAL-004); `propertyValueDiagnostics`
  (VAL-003, VAL-005/006) runs after the merge. Diagnostics carry code + params; messages come from
  `packages/i18n`. Codes are never reused: a new text needs a new code.
- `isSyntaxError(code)` is the one syntax-code test for every `file_has_errors` check; a new
  syntax code also goes into the web editor's copy in `working-copy-store.ts`.
- `SINGLE_VALUED_STATEMENTS` (C4V-SYN-002) and the builder's scalars stay in step
  (`test/repeated-statements.test.ts`). Each new block gets a case in `test/syntax-errors.test.ts`.
- **Hostile files**: a `.c4v` file gets diagnostics, never a thrown error, and the same
  ones in every runtime (nothing may depend on stack size; invariant 2).
- **Determinism:** files are linked in path order (code-unit order); resolution and duplicates
  follow file path, then position, as the merge keeps them. Scope rules live only in
  `scope-levels.ts`, shared by the scope provider and `resolveReferenceText`: change a rule there.
- **Edit API invariants** ([ADR-0007](../../docs/adr/0007-editing-dsl-and-guided-forms.md),
  root invariant 4): never formats; untouched text stays byte-identical, comments survive,
  inserted statements follow the surrounding indentation. Text edits come only from the
  primitives in `src/edit/primitives.ts`; `applyTextEdits` throws on overlap or bad ranges, never
  clamps. Several nodes are removed only via `removeNodes`, never `flatMap` of `removeNode`.
- Planners (`src/edit/ops/`, ADR-0022) build on the primitives only, succeed completely or fail,
  are written idempotent (`idempotent: false` only for a deliberate exception), never write a
  reference text by hand (`referenceText`), and write a department's declaration block, never a
  contribution. Each gets `test/edit-<op>.test.ts` through the round-trip harness
  `test/edit-helpers.ts` (also on the example) and its variant goes into `PLANNED` in
  `test/plan-operation.test.ts`.
- Rename is a key-aware refactoring (root invariant 3) verified by relinking;
  `RENAME_FAILURE_REASONS` is a closed list, append only.
- The formatter runs only on an explicit format command, never as a side effect of edits or on
  save.
- Language server: Langium's validation is off, the engine's findings are the only diagnostics;
  a failed or cancelled request reaches the client as a JSON-RPC error, never as a result (needs the root `vscode-languageserver-protocol` override: one `vscode-jsonrpc` copy).
- On a Langium upgrade check `LangiumParser`'s constructor/`assign` (`test/shared-parser.test.ts`)
  and `DefaultDocumentBuilder.buildDocuments` (`test/workspace-session.test.ts`).
- Tests: `test/<area>.test.ts`; `test/example-workspace.test.ts` parses and links the example with
  zero diagnostics. On loaded CI runners link once per file in `beforeAll` and
  pass it as `linked`; no higher timeouts; no linking at collection time (no `async` describe, no
  top-level `await`).

## Map

```
src/
  c4visual.langium, generated/   grammar and langium-cli output (ast, module, Monarch, TextMate)
  c4visual-module.ts, shared-parser.ts, incremental-build.ts   services, one parser per thread, relinking
  parse.ts, link.ts, workspace-session.ts   unlinked parse, linkWorkspace, incremental session
  names.ts, path-segments.ts, scope-*.ts, reference-positions.ts   keys, dot paths, scoping (spec §4, §16)
  linking-checks.ts, value-checks.ts, property-values.ts, statement-checks.ts   REF/ID/FILE/VAL/SYN-002
  syntax-errors.ts, lexer.ts, expected-tokens.ts, recovered-names.ts   syntax diagnostics, hostile-file guards
  text-places.ts                         which strings are texts for people (OTHER_STRINGS: the rest)
  model-builder.ts, value-converter.ts   AST → PartialModel[] (spec §14 step 3), literal conversion
  source-files.ts, suggestions.ts, diagnostic.ts, monarch.ts   entry points and helpers
  edit/                text-edit core, primitives, reference text, rename, planOperation; ops/ = planners
  lsp/                 @c4visual/dsl/lsp: language server (the only langium/lsp imports)
```

Entries: main (`src/index.ts`), `@c4visual/dsl/lsp`, `@c4visual/dsl/source-files` (path-only),
`@c4visual/dsl/templates` (the declaration templates and the place of a position, plain data),
`@c4visual/dsl/monarch`, `@c4visual/dsl/semantic-tokens` (the semantic tokens' legend, plain
data), `@c4visual/dsl/textmate` (the generated JSON grammar).

## Notes

- [Owns](notes/owns.md): read before changing what the package is responsible for, the
  generated code and its `generate` script, or the package's entry points.
- [Layout](notes/layout.md): read before adding, moving or renaming a source file (one line per
  module of `src/`, `src/edit/` and `src/lsp/`).
- [Grammar conventions](notes/grammar-conventions.md): read before changing
  `src/c4visual.langium` (statement nodes, typed cross-references, value sets, departments, BPMN
  ids, the reserved words, lexical details).
- [Scoping and linking](notes/scoping-and-linking.md): read before changing `linkWorkspace`, the
  shared parser, the workspace session, incremental relinking, the global index, resolution or
  keys.
- [Language server](notes/language-server.md): read before changing `src/lsp/` (services,
  diagnostics publishing, `c4v/declarationAt`, navigation, outline, completion, hover, rename,
  quick fixes, semantic tokens).
- [Edit API](notes/edit-api.md): read before changing `src/edit/` (shapes, primitives,
  snippets, literals, `suggestId`, reference text, `planOperation`, declaration placement, every
  planner, rename).
- [Declaration insertion](notes/declaration-insertion.md): read before changing where a planner
  puts a new declaration (departments, catalog) and why.
- [Model builder](notes/model-builder.md): read before changing `src/model-builder.ts` or
  `recovered-names.ts` (provenance, dangling references, syntax-error drops, repeated statements,
  value sets, defaults).
- [Diagnostics](notes/diagnostics.md): read before adding or changing a diagnostic of this
  package (targets and params of REF, ID, FILE, VAL, SYN codes; hostile-file limits).
- [Rules](notes/rules.md): the package's binding rules in their original wording.
- [Tests](notes/tests.md): read before adding or changing tests (helpers, one file per concern,
  snapshots, the round-trip harness, CI-load rules).
- [Well-known properties (spec §5)](notes/well-known-properties.md): read before
  changing C4V-VAL-005/006 or the completion of well-known property keys and values.
