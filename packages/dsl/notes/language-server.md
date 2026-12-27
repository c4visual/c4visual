# Language server

`@c4visual/dsl/lsp` (`src/lsp/`), for the editor's worker (apps/web, ADR-0028) and VS Code.
The main entry never imports it, so the engine, server and CLI do not load `langium/lsp`.
Isomorphic like the rest: `EmptyFileSystem` by default, no Node APIs.

- **`createC4visualLspServices({ connection?, fileSystemProvider?, diagnosticMessage?,
  formatHover?, renameRefusal?, codeActionTitle?, unreadableFile?, fileWatchers? })`** →
  `{ shared, C4visual, publishWorkspaceDiagnostics }`. `shared` are LSP shared services with
  `C4visualSharedModule`, so a workspace session (`createWorkspaceSession({ shared })`) and the
  engine's compiler run on them, and the editor's `didOpen`/`didChange` texts win over held ones.
  **Langium's validation is off** (`updateBuildOptions` and `initialBuildOptions`); documents stop
  at `IndexedReferences`. The engine's findings are the only diagnostics, beside a host's own errors
  about a file (the second argument `hostErrors`, file → message, sent without a code before the
  file's findings: the VS Code extension's files that are not UTF-8):
  `publishWorkspaceDiagnostics(diagnosticsByFile(result.diagnostics))` sends one
  `textDocument/publishDiagnostics` per file whose findings changed (URI `c4visual:/<path>`, code
  `C4V-…`, `source` `c4visual`, `data` `{ params, target? }`, message from `diagnosticMessage`,
  default the code), in path order, and an empty list for a file that has none any more.
  Workspace-level findings (no source) are left out. Without a connection it throws.
  `fileWatchers` replaces the watchers Langium registers when the client allows dynamic
  registration of `workspace/didChangeWatchedFiles` (default `**/*`, every file of every open
  folder): the VS Code extension passes `[]`, since its client watches the checkout root itself.
- **`startC4visualLanguageServer(shared)`**: Langium's `startLanguageServer` with
  `C4VISUAL_SERVICE_REQUIREMENTS` (code actions wait for `IndexedReferences`, since nothing is
  `Validated`), plus our own request `c4v/declarationAt` (`addDeclarationAtHandler`).
- **Declaration at a position** (`c4v/declarationAt`, `DECLARATION_AT_REQUEST`, for the editor's
  live preview, editor-live-preview): LSP `TextDocumentPositionParams` (`DeclarationAtParams`) →
  `DeclarationAt { key, kind, range, reference? }` or `null`, once the document is linked (as a hover);
  a document's `describes` (spec 1.6) also says what is in reach: `department`, `catalogOnly`. In a
  catalog file a `describes ` without its first letter gives `null`: error recovery leaves the document
  out of the tree.
  `declarationAt(document, offset)` descends the AST to the innermost keyed declaration whose
  text holds the offset, its end included (right after a closing `}` is still the block): a part
  in its system, a role or local system in its department block, a step or lane gives its
  process; `kind` is the declaration keyword, `range` the whole declaration. `undefined` between
  top-level declarations and for declarations without an identifier after a syntax error.
  Its `reference` (`referenceAt`) is the reference position at the offset: of an interface or
  relationship only its header, up to the target, or up to the block's `{` when error recovery
  left the target out; inside the block each statement has its own position or none.
  A cancelled or failed request reaches the client as a JSON-RPC error, never as a result:
 Langium's `createRequestHandler` returns its `ResponseError` instead of throwing it, and
  the connection sends a returned value as an error only when it is a `ResponseError` of its own
  vscode-jsonrpc copy, so the handler throws an answer that is an `Error` (`thrownIfError`).
  Langium's own handlers (hover, completion, …) need the one copy: the root
  `pnpm-workspace.yaml` overrides `vscode-languageserver>vscode-languageserver-protocol` to
  Langium's protocol version, so one `vscode-jsonrpc` is installed. With two copies again, a
  thrown `ResponseError` of the other copy still reaches the client as an internal error.
- **Dot paths** (`src/path-segments.ts`, outside `src/lsp/` since the rename uses it too): every
  identifier of `erp.app.api` names a declaration of its own (`erp`, `erp.app`, `erp.app.api`;
  `einkauf` in `einkauf.lieferantenbewertung` the department's first block, as a bare reference
  to it resolves). `pathOwner(node)` in `names.ts` is the declaration of the path prefix.
  `C4visualReferences` goes from a segment to the declaration it names (definition, highlight)
  and adds the earlier segments of longer paths to a declaration's references (`erp` in
  `erp.pps`, transaction data `rechnung` in `rechnung.auftraggeber`), sorted by URI, then
  offset. The origin of a definition link is the segment under the cursor. A field path (spec
  1.1) leads per hop: each `->` hop to its field, the start's segments as any dot path,
  and the header segment of a line's `<line>.<header>` start (it resolves to the line's `partOf`
  statement) to the header itself, and the header's references include that segment; a
  formula's operands and a report's `measures` to their measures. Spec 1.2: the segments
  of `loadsFrom erp_dbo.rechnungskopf` and `references erp_report.dim_kunde.kunde_key` lead to
  the schema, table and column they name (inside its own schema `dim_datum.datum_key` too), a
  `maps` path as every field path, `holds` to the data; schemas and tables are path owners in
  `hasPathParts`, so their references include the segments of longer paths. Without scope provider, `segmentDeclaration` answers the department block that
  holds the target (the rename refuses departments anyway).
- **Outline:** every declaration with an identifier, nested as written; name = id (steps and
  lanes: the BPMN id), detail = display name, kind per AST type (`C4visualNodeKindProvider`):
  spec 1.1 adds a measure as `Number`, a report as `File` and a field (`DataField`, in
  its group, at object level or in transaction data) as `Field`; spec 1.2 a schema as
  `Namespace`, its tables as `Struct` and their columns as `Field`, each with its physical name
  as detail.
- **Completion** (`C4visualCompletionProvider`): at a reference position the names of
  `C4visualScopeProvider.scopeLevels` (system parts, department-scoped, global; each in resolution
  order), each name once, by the declaration it resolves to, kept only if that declaration's kind
  is accepted there (`referencePosition`, spec §16): so a name a wrong-kind declaration shadows is
  not offered. Each declaration once too, by its first name: a full path is dropped when a shorter
  name at an inner level resolves to the same declaration (inside `einkauf`, `tabelle` but not
  `einkauf.tabelle`; in system `s`, `a` but not `s.a`; key = document URI + AST path).
  Order: level (local names before full paths), then name in code units; then the
  keywords the grammar accepts there (no punctuation; at the top level, by brace depth on the
  tokens, a department file offers only `department` and a catalog file everything else,
  C4V-FILE-002). `sortText` = `0<level><name>` or `1<keyword>`, and the list is returned in that
  order. Items: `detail` = declaration keyword, `labelDetails.description` = display name,
  `filterText` = `<name> <display name>` (typing `Produktions` finds `erp.pps`; Langium's own
  check also accepts a display-name match), `documentation` = the hover Markdown. Keywords have no
  `detail` (Langium's English "Keyword" would be a UI string). Trigger character `.`. BPMN ids
  (steps, lanes) are not names and are never offered as names; after a document's `describes <process>
  step` (spec 1.6) the ids of the process's `.c4v` steps come as strings (`#completeDescribedStep`). `step`
  is offered there in department files only, `describes interface` in catalog files only.
  The keywords of the `Id` and `Value` rules (the soft keywords, spec §2, and `manual`, `count`,
  `site`, `legalEntity`) are never offered as keywords (`filterKeyword`): at an id the position
  takes a name, at a value the set's values come instead.
  - **Closed value sets**: at the value of process `category`, `trigger`, asset `kind`, document `kind`
    (spec 1.6: `DEPARTMENT_DOCUMENT_KINDS` or `CATALOG_DOCUMENT_KINDS`, by its place),
    `level`, the spec 1.1 sets (field `type`, measure `aggregation`, `overTime` and
    `direction`, transaction data `snapshot`) and the spec 1.2 sets (schema `dialect`,
    table `kind`, column `history`), `closedValueSet(node)` (`src/value-checks.ts`, the
    same function C4V-VAL-001 checks with) gives the model's list (`PROCESS_CATEGORIES`,
    `TRIGGER_KINDS`, `ASSET_KINDS`, `ISA_LEVELS`, `FIELD_TYPES`, `MEASURE_AGGREGATIONS`,
    `OVER_TIME_AGGREGATIONS`, `MEASURE_DIRECTIONS`, `SNAPSHOT_KINDS`, `SQL_DIALECTS`,
    `TABLE_KINDS`, `HISTORY_ROLES`); completion offers exactly
    those values (kind `EnumMember`, no `detail`,
    `sortText` = `0<two-digit index>`, the list's order) instead of the grammar's soft keyword
    `manual`. Open sets: at system `category`, `protocol` and `format`,
    `openValueSet(node)` gives the model's known values (`KNOWN_SYSTEM_CATEGORIES`,
    `KNOWN_INTERFACE_PROTOCOLS`, `KNOWN_DATA_FORMATS`), offered the same way but as suggestions
    (kind `Value`, any other value stays valid); so `manual` comes only where it is a known value
    (`protocol`, C4V-IF-002), never as the soft keyword at `category` or `format`.
  - **Field paths** (spec 1.1): after `->` the fields of the object the segment before
    references (the scope's `path` level, `hopObject`), each once, by id; a field named like a
    soft keyword (`type`) is a name there. Langium completes a hop that is not written yet on a
    synthetic node outside the path's `hops` (after `->` its container is the path, with a typed
    prefix the hop being typed): `placedHop` gives it the index of the hops written before the
    completed token, or takes the typed hop, so `a -> b -> ` offers the fields of what `b`
    references, not the start's. A path's start, `from`, `measures` and `recipients` offer their
    accepted kinds as every reference does; so do spec 1.2's `loadsFrom` (tables, inside
    its own schema the bare names first), a column's `references` (columns), `maps` (a field
    path), `holds` (data, and `site`, `legalEntity`) and a schema's `system`.
  - **Snippets** (the templates): only for a client that declares
    `completionItem.snippetSupport` (the web client does, VS Code does). The
    declaration templates of `@c4visual/dsl/templates` (`src/templates.ts`, the editor's
    „Bausteine“) that fit the position's place (`declarationPlaceAt` on the text, `templatesAt`)
    come as items of kind `Snippet` right after their keyword (`sortText` = `1<keyword>
    snippet<n>`), so the completion and the panel offer the same: a statement with the same
    keyword (a step's `system`) gets none, because no template fits inside a step. `measure` has
    two (from data, as a formula), `local` one per local declaration (`local system …`), and after
    a written `local` the four come without it. The place and the token before (`local`) are
    found once per completion context (`#placeOf`), and only for a keyword a template starts
    with (`TEMPLATE_WORDS`), never once per offered keyword. Each item names its template in `data.template`
    (`deduplicateItems` keeps two of one keyword); the web client shows the template's name beside
    the keyword's row („Kennzahl aus Daten“; "Vorlage" for an item without). Placeholders
    carry the words of `placeholderText` (`createC4visualLspServices`; the web worker passes the
    UI's, `editor.blocks.placeholders.*`), else they are empty tab stops (`$1`); a DSL value
    (`category ${3:erp}`) is always written. `trigger schedule` inserts `schedule "$1"`.
  - **The place of a position** (`declarationPlaceAt`, plain text, no Langium): the file's kind
    by its path (catalog, department, other, none) and the innermost open block read backwards
    from its `{` (`<keyword> <id> ["…"] {`, also after `local`; `interface <id> a -> b "…" {`;
    `properties {`; a relationship's `{` has no keyword), strings, text blocks and comments
    skipped; `depth` is the number of open blocks (the panel's indent). The places of
    `TEMPLATE_PLACES` are the file tops and the blocks that hold declarations; elsewhere no
    template fits. `test/templates.test.ts` parses every template once its stops are filled, in
    every place it fits, and checks that every declaration keyword of the grammar starts one;
    `test/completion.test.ts` checks that the completion offers `templatesAt` at each place.
- **Hover** (`C4visualHoverProvider`): on a declaration's identifier or a reference segment (via
  `C4visualReferences.findDeclarations`) `declarationInfo(node, indexManager)` →
  `DeclarationInfo { name, kind, key, owner?, description?, file }`: display name (else id),
  declaration keyword, model key, the model's `owner` (systems, Stammdaten objects, interfaces:
  the first `owner`, else a `local` one's department; measures, reports and a department's documents: the declaring
  department; `name` = the department's display name from its declaring block; an unresolved
  owner keeps its text as `org:<text>` without name), the first `description` (a measure's
  definition), the kind's `facts` (spec 1.1, `HOVER_FACT_NAMES` order: a measure's `unit`,
  a literal as text or a path as written, and `aggregation`; a report's `tool` and `measures`,
  each once; a field's `type`, `keyField` (no values), `references` and the `leading` systems of
  its group (a masterData without groups: the object's) or the `origin` of its transaction data;
  values are text, a DSL value as `code`, or a declaration by key and display name, unresolved
  references left out; spec 1.2, `physicalFacts`: a schema's, table's or column's
  `physicalName` (the display names from the schema down after the schema's `database`,
  `ERPDB.dbo.RECHNUNGSKOPF.RECHNUNG_NR`), a schema's `system` and `dialect` in effect (its own,
  else its container's `technology` through `dialectOfTechnology`), a table's `holds` (data, then
  `site`/`legalEntity`), `loadsFrom` and `dbt`, a column's `keyColumn` and `surrogate` flags,
  `datatype`, `maps` (the field the path ends at), `meaning` (that field's `description`),
  `references` (the column) and `history`; spec 1.6: a document's `documentKind`, `text` (its `file` or
  `url` as written) and `describes`, each target once), the workspace path. Rendered by `formatHover` (context; dsl has no texts and does
  not depend on i18n): the worker passes `(info) => hoverMarkdown(info, labels)` with labels
  (`key`, `owner`, `file`, `facts.<name>` from `ui:editor.hover`, optional `kind(keyword)`) in
  the UI language, read at hover time so a language switch applies. The default is
  `hoverMarkdown(info)` without words, a fact named by its DSL statement (`` `aggregation` `sum` ``). Free text is
  escaped (`escapeMarkdown`); a code value (a physical name, `datatype`, `dbt`) is one code span with
  its line terminators as spaces, so no line break ends it. No hover for BPMN ids, keywords, strings or unresolved references;
  `/** … */` comments are not shown (the spec has no doc comments). The schemas' completion,
  hover, outline and navigation are tested on the golden example itself
  (`test/lsp-schemas.test.ts`, its cursors found by searching the example's text).
- **Rename** (`C4visualRenameProvider`, not Langium's `DefaultRenameProvider`, which rewrites a
  whole dot path): `prepareRename` = `renameTargetAt` (the range of the segment under the
  cursor), `rename` = `renameDeclaration` on the linked workspace documents (`c4visual:/<path>`,
  their syntax errors (`isSyntaxError`) from `syntaxDiagnostics`). The result is an LSP
  `WorkspaceEdit` (`changes` by URI) plus `renamedKeys` (`C4visualRenameEdit`), which the editor
  records for the save gate. A refusal throws `renameRefusal(failure)` (context; default
  `RenameRefusedError`, message = the reason code): Langium sends a `ResponseError` as it is, so
  the worker passes one with the reason's text in the UI language and the failure as `data` (dsl
  has no texts and does not depend on vscode-languageserver). While the host's `unreadableFile()`
  names a `.c4v` file it could not read, both refuse with `file_unreadable` (`file`): its references
  would be left behind.
- **Quick fixes** (`C4visualCodeActionProvider`; following the rule
  and "Later" here: built on the review queue's planners, targeted text edits, root invariant 4):
  from the findings the client sends (`context.diagnostics`, as `publishWorkspaceDiagnostics`
  sent them, `source` `c4visual`, params from `data`), kind `quickfix` (nothing when `only` asks
  for other kinds). C4V-LOC-001 → `promoteLocal { local: element }` with its defaults (the local
  id, the catalog file for its kind); C4V-LOC-002 → `mapLocal { local: element, target:
  catalogElement }`; C4V-REF-001/002/003 with a `suggestion` → the reference whose `$refNode`
  range is the finding's (its text the finding's `reference`, when it has one) becomes the
  suggestion, one edit, `isPreferred`. The plans run on `linkedDocuments` when asked, so a
  refused plan (`id_taken`, `depends_on_local`, `file_has_errors`, a finding older than the text
  …) offers nothing (the review queue explains refusals), and neither does a promote or map (nor
  the refactoring below) while `unreadableFile()` names a file; each fix once, in the order of the
  findings. The edit (`QuickFixEdit`, `lspWorkspaceEdit`): `changes` by URI, or with a file to
  create `documentChanges` (`CreateFile`, an edit inserting its text, the other files'
  unversioned edits), offered only when the client's `initialize` declared
  `workspaceEdit.documentChanges` and `resourceOperations` `create` (read from
  `LanguageServer.onInitialize`). A promote's `renamedKeys` ride on the edit as a rename's do; a
  map's `{ local → target }` does not (`renamedKeysProblem` rule 2: no client input). Titles come
  from `codeActionTitle(fix)` (context; dsl has no texts): the web worker and the VS Code server
  pass `ui:editor.codeAction.*` with keys as DSL paths; the default `quickFixTitle` names the fix
  and its keys. Tests: `test/lsp-code-actions.test.ts`.
- **Refactorings** (#264, kind `refactor`, asked with `only` absent, `""` or `refactor…`, with or
  without findings): on a process's header line (the line its CST node starts on),
  `removeProcess` with `removeReferences: true` (the own department's `triggers`, `notTriggers`
  and steps' `calls`; `QuickFix` `{ fix: "removeProcess", process }`),
  offered only when the plan succeeds. A document that describes nothing else stays for the department
  (`planKeepingDocuments`, ADR-0049 §3), since there is no dialog to ask in. A client whose `initialize` declared
  `resourceOperations` `delete` gets the process's `.bpmn` file as a `DeleteFile` with
  `ignoreIfNotExists` (the server passes its resolved path as `workspacePaths`: it sees no
  `.bpmn` files, so the planner still checks that no other process names it); another client
  gets the text edits only (`lspWorkspaceEdit(plan, createsFiles, deletesFiles)`).
- **Semantic tokens** (`C4visualSemanticTokenProvider`, `src/lsp/semantic-tokens.ts`; the roles of docs/design/README.md): the legend
  `SEMANTIC_TOKENS_LEGEND` lives in `src/semantic-tokens.ts`, the plain-data entry
  `@c4visual/dsl/semantic-tokens` (no imports, `test/isomorphic.test.ts`), so the web client reads
  it without Langium. Types: `declarationKeyword`, `attributeKeyword`, `fixedValue`, `declaredId`,
  `reference`, `unresolvedReference`, `string`, `number`, `operator`, `comment`; modifiers: the
  families `architecture`, `data`, `physical` (spec §4's namespaces; `familyOfType`). Full and
  range requests, no deltas, waiting for `Linked`. `semanticRoles(root, scopes?)` walks the CST's
  leaves, the hidden comments included: a declaration's `name` is a `declaredId` with its
  declaration's family (a department block without a display name is a contribution: its id is a
  `reference`); each reference segment (`pathSegments`, `segmentDeclaration`) a `reference` with
  the family of what it names; in a path that does not resolve, the leading segments that name
  something on their own (looked up in every namespace at the reference) keep their family and
  the path is `unresolvedReference` from its first unknown segment on; keywords by their grammar
  rule (a rule with `name=` or `propertyScale` declares; punctuation is `operator`; a keyword in
  `Value` or assigned as a value, `trigger schedule`, `holds site`, is a `fixedValue`; `where`'s
  `not` an attribute keyword); identifiers by their assignment (`value`/`values` a fixed value,
  a `properties` key an attribute keyword, a `propertyScale`'s property a declared id);
  `STRING`/`TEXT_BLOCK` strings, `INT`/`DECIMAL` numbers. A multi-line comment or text block is
  one token per line without the line break (Langium's own splitting miscounts after line 0).
  VS Code declares the non-standard types and the modifiers in its manifest
  (`semanticTokenTypes` with a standard super type, `semanticTokenModifiers`). Tests:
  `test/semantic-tokens.test.ts`, every role on the golden example (plus a probe department for a
  block comment, unresolved paths and a contribution block).
- **Not offered:** formatting (no formatter; never on save).
