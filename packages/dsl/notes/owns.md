# Owns

- **Grammar** `src/c4visual.langium`: the normative syntax. Semantics are in
  [docs/reference/language-specification.md](../../../docs/reference/language-specification.md).
- **Generated code** in `src/generated/`: never edit by hand. Regenerate with
  `pnpm --filter @c4visual/dsl generate` (`langium generate`, configured in `langium-config.json`).
  It is committed, and CI fails if it is stale. langium-cli writes CRLF on Windows, so the
  `generate` script rewrites the output to LF right after (`scripts/normalize-eol.mjs`);
  otherwise git lists the files as modified without a diff. Use the script, not a bare
  `langium generate`. It also emits the two highlighting grammars: Monaco's
  `src/generated/c4visual.monarch.ts` (`languages[0].monarch`, the browser editor's highlighter,
  ADR-0028) and the TextMate grammar `src/generated/c4visual.tmLanguage.json`
  (`languages[0].textMate`, scope `source.c4visual`, for the VS Code extension). The
  script deletes both files first, because langium-cli asks before it clears a folder with files
  besides `ast.ts`, `grammar.ts` and `module.ts` (without a terminal it stops there).
  Between langium-cli and the line endings, `scripts/soft-keyword-highlighting.mjs` rewrites
  both highlighting grammars for the soft keywords (spec §2): it reads them from the `Id`
  rule, takes them out of Langium's keyword lists and colours them only at a statement start
  (first on the line or after `{`/`}`, not before `.` or `->`), with a `properties` state or
  begin/end rule whose keys are never coloured; Monarch also gets `softKeywords`. It throws when
  the generated files no longer have the shape it rewrites. Tests: `test/highlighting.test.ts`
  (Monarch, run by a small tokenizer), `apps/vscode/test/grammar.test.ts` (TextMate, VS Code's
  tokenizer), `apps/web/test/editor-monaco.test.ts` (the editor's keyword/attribute split).
- **Scoping:** typed namespaces, department-local-first resolution, dot paths for parts
  ([spec §4](../../../docs/reference/language-specification.md#4-names-namespaces-and-references)), implemented in
  Langium's scope computation and scope provider (see "Scoping and linking" below).
- **Syntax/linking checks:** codes SYN, REF, ID, FILE, VAL (split with the merge: see
  "Diagnostics").
  Domain rules belong in `packages/model`; don't duplicate them here. The language server reports
  both (it runs the engine).
- **Builder:** AST → one partial model per file, with provenance (file, CST range, department,
  `local`); see "Model builder" below.
- **Edit API** (`src/edit/`, see "Edit API" below): semantic operations ("role `einkaeufer` uses
  `dms`", ADR-0022) → a `WorkspaceEdit` of minimal LSP `TextEdit`s computed from CST positions.
  The text-edit core, `planOperation`, `referenceText` and `setDescription`, the
  id rename ("Rename" below), `mapLocal`, `promoteLocal`, the process
  planners `linkStep`, `setLanePerformer`, `removeStep`, `setProcessBpmn`, `addProcess`,
 the department planners with `suggestId`, `setMaintainedBy` and
  `addLocalSystem`, `addLocalInterface` and the catalog planners `addSystem`,
  `addInterface` (ADR-0032), `addMasterData`, `addMasterDataGroup`,
  `setElementField` and `setProperty`, `addTransactionData` and `setOrigin`,
  `addSite`, `addCapability` and `supportCapability` are
  in place; the other operation planners
  (`src/edit/ops/`) follow.
- **LSP features** (`@c4visual/dsl/lsp`, see "Language server" below): go-to-definition,
  references and highlights per dot-path segment, the outline, completion of the accepted kinds,
  a hover with the declaration's facts, rename as a key-aware refactoring (F2), quick fixes
  (promote or map a local element, a reference's "did you mean"), semantic tokens by role,
 Langium's folding.
  Later: formatter (explicit command only).

The lightweight `@c4visual/dsl/source-files` entry exports `sourceFileArea` and its
`SourceFileArea` type for path-only consumers, without evaluating Langium or the main entry.
The main entry keeps the same exports for compiler consumers. `@c4visual/dsl/textmate` resolves
to the generated TextMate grammar (a JSON file, no code) for the VS Code extension's packaging,
which adds the text block and integer rules Langium does not write (`apps/vscode/packaging/grammar.ts`).
