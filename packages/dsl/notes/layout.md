# Layout

```
src/
  c4visual.langium      grammar
  generated/            langium-cli output (ast, grammar, module; Monarch and TextMate grammars)
  c4visual-module.ts    createC4visualServices: core services only, no LSP
  shared-parser.ts      the one grammar parser and lexer per thread that every set of services uses
  parse.ts              parseSource(services, file, text) → { ast, diagnostics }, unlinked
  link.ts               linkWorkspace(files) → { files, diagnostics }: one shared index, linked
  workspace-session.ts  createWorkspaceSession: a linked workspace kept up to date incrementally
  incremental-build.ts  C4visualSharedModule: index manager, document builder, document factory
  names.ts              paths, namespaces, keywords and element keys of declarations
  path-segments.ts      the segments of a dot-path reference and the declaration each one names
  scope-computation.ts  exports every keyed declaration under its full dot path
  scope-levels.ts       the scope levels of spec §4, shared by scope provider and reference text
  scope-provider.ts     system → department → global resolution (spec §4)
  reference-positions.ts  accepted kinds per reference position (spec §16)
  linking-checks.ts     C4V-REF-001/002, C4V-ID-002/003, C4V-FILE-001/002, calls value-checks and
                        statement-checks
  value-checks.ts       C4V-VAL-001: closed value sets (asset kind, process category, trigger, direction, field type, snapshot, level);
                        C4V-VAL-002: a system category close to a known one
  property-values.ts    C4V-VAL-003: property values against the merged property scales
  statement-checks.ts   C4V-SYN-002: a single-valued statement repeated in one block
  model-builder.ts      buildPartialModels(linked) → PartialModel[] (spec §14 step 3)
  source-files.ts       sourceFileArea(path): catalog, department folder or other (spec §3)
  templates.ts          @c4visual/dsl/templates: the declaration templates („Bausteine“), the place
                        of a position (declarationPlaceAt), snippet text; plain data
  suggestions.ts        "did you mean" (edit distance) and the lower_snake_case form
  syntax-errors.ts      lexer/parser errors → C4V-SYN-001, unknown characters → C4V-SYN-003,
                        a keyword where an ID belongs → C4V-SYN-004, C4V-SYN-005/006;
                        at most 100 per file; swallowedSoftKeyword for the linking checks
  recovered-names.ts    recoveredNames(root): ids that error recovery made up (builder, id checks);
                        findingTarget(node, recovered): a finding's target, none inside such an id
  lexer.ts              the lexer's guards against hostile files: an unclosed block comment
                        is one token, the tokens end at a block nested deeper than 32
  expected-tokens.ts    FIRST sets from the grammar for the `expected` param; soft keywords as ID
  text-places.ts        exchangeTexts: other words for the texts people read, by their place; OTHER_STRINGS: the
                        strings that are none (a new STRING of the grammar joins one of the two, tested)
  value-converter.ts    STRING escapes, """text block""" indentation
  diagnostic.ts         Diagnostic = the model's Diagnostic with a required source
  monarch.ts            @c4visual/dsl/monarch: the generated Monarch grammar, no Langium
  semantic-tokens.ts    @c4visual/dsl/semantic-tokens: the semantic tokens' legend, plain data
  edit/                 the text-edit core (exported from the main entry)
    text-edit.ts        TextEdit, FileEdits, WorkspaceEdit, applyTextEdits, applyWorkspaceEdit
    source-text.ts      SourceText: lines, line break, indentation unit, comments; spanOf
    declarations.ts     findDeclarations(linked, key), statementsOf, childrenOf
    primitives.ts       insertStatement, expandDeclaration, replaceValue, removeNode, list items
    snippet.ts          Snippet: lines with a relative depth, rendered at the place they go to
    move.ts             movedSpan, movedDeclaration: a declaration's text for another place
    literals.ts         stringLiteral, textLiteral: the inverse of the value converter
    suggest-id.ts       suggestId (re-exported from model): a free lower_snake_case id from a name
    rename.ts           renameTargetAt, renameDeclaration: the key-aware id rename
    plan-operation.ts   planOperation: dispatch through ops/index.ts (PLANNERS)
    ops/                one planner per operation; rewrite-references.ts and
                        local-declarations.ts for map and promote; catalog-file.ts for promote
                        and the catalog planners (file choice, taken top-level ids)
  lsp/                  @c4visual/dsl/lsp: the language server (the only langium/lsp imports)
    lsp-module.ts       createC4visualLspServices(context), startC4visualLanguageServer(shared)
    references.ts       C4visualReferences: declarations and references per segment
    definition-provider.ts  go to definition per segment, origin = the segment
    document-symbols.ts outline: ids, display names as detail, a symbol kind per declaration type
    completion.ts       C4visualCompletionProvider: accepted kinds (spec §16), ranked, display names,
                        closed values, declaration snippets
    hover.ts            C4visualHoverProvider, declarationInfo, hoverMarkdown (injected formatter)
    rename-provider.ts  C4visualRenameProvider: rename and prepareRename on src/edit/rename.ts
    code-actions.ts     C4visualCodeActionProvider: quick fixes on promoteLocal, mapLocal and the
                        REF suggestions; QuickFix, quickFixTitle, lspWorkspaceEdit
    linked-documents.ts linkedDocuments: the server's linked documents as the edit API reads them
    declaration-at.ts   declarationAt and the c4v/declarationAt request (the editor's preview)
    semantic-tokens.ts  C4visualSemanticTokenProvider, semanticRoles: the words by role
    workspace-diagnostics.ts  diagnosticsByFile, toLspDiagnostic, createDiagnosticsPublisher
```
