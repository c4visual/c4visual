# Public API

The main entry exports from `src/index.ts`; `test/index.test.ts` pins its runtime exports, so a
change there is deliberate and updates this section. `@c4visual/engine/classify` is a lightweight
entry for path-only callers: it exports `classifyFile`, `FILE_KINDS`, `WORKSPACE_CONFIG_FILE` and
the types `FileClassification`/`FileKind` without evaluating the DSL compiler or Langium. It uses
the shared `@c4visual/dsl/source-files` folder rule; do not import the DSL root from it.
`test/light-classify.test.ts` checks that boundary.

- **`compile(files: FileSet, documents?: DocumentList): Promise<CompileResult>`**. `documents` are the
  Markdown files of the workspace (spec 1.6, ADR-0049) with their content ids (`documentList` of `model`
  sorts them and marks refused names); a text is never an input, and a `.md` file in `files` is not read.
  Without `documents` the caller does not know them: no finding calls a text missing or left over
  (C4V-DOC-001, -002, -005). Whoever shows findings or gates a save passes the list, `[]` for a workspace
  without texts; the same holds for `load` and for `applyOperations`' `documents`.
  Async only because Langium's document
  builder and the BPMN parser are. Calls are independent (each links in fresh Langium services)
  and may run concurrently.
- **`CompileResult`** (plain JSON, round-trips unchanged):
  - `model: CompanyModel`, the merged model with the BPMN step names filled in (see "Behavior";
    `{ elements: {} }` after C4V-FILE-005).
  - `diagnostics: readonly Diagnostic[]`, every stage's findings, sorted with
    `compareDiagnostics`.
  - `stepSequences: StepSequences`, the BPMN step order per process whose BPMN file parsed (see
    "Behavior"), keyed by process key. It is what the process rules got, and it makes the result
    a `RuleContext` / `ViewContext` as it is:
    `deriveView(result.model, request, result.diagnostics, result)`.
  - `bpmnCoverage: readonly ProcessCoverage[]` (`bpmn`): mapped vs. all BPMN tasks per process
    whose file parsed, by process key.
  - `stats: CompileStats { files, elements, diagnostics }`: files per `FileKind`, elements in the
    model, findings per severity. Counts only, no timings (determinism).
- **`createCompiler(options?: CompilerOptions) → Compiler`**: one workspace compiled across changes
  (live preview, process editor, working copies). `CompilerOptions.session?`: the `dsl`
  `WorkspaceSession` to link on, e.g. `createWorkspaceSession({ shared })` on a language server's
  services; default a session of its own. `Compiler`:
  - `session`: that session (the LSP of a worker runs on it);
  - `load(files: FileSet, documents?: DocumentList) → Promise<CompileResult>`: replaces the workspace;
  - `update(change: CompilerChange) → Promise<CompileResult>`:
    `CompilerChange { upsert?: [path, content][], delete?: path[], documents? }` (the whole new list of
    documents; absent: it stays), paths of any `FileKind` (the
    last upsert of a path wins, unknown deletes are skipped); a path both upserted and deleted
    rejects the call and changes nothing. Named apart from api-contract's `FileChange` (upload
    status) and ADR-0021's `FileChanges`: the server turns a `FileChanges`' `{ path, content }`
    objects into these `[path, content]` tuples before it calls `update`;
  - `files() → FileSet`: a copy of the current files, as of the last completed call.
  Every result deep-equals `compile(compiler.files(), documents)` with the last list given. Calls run one after another in call order.
- **`plannedDeclarations(files, operations, options?) → Promise<PlannedDeclarations>`**: plans the
  batch in order exactly as `applyOperations` does (same planners, hints and `interview` scope,
  one shared loop `planInOrder`), without compiling, and answers per operation the element keys it
  adds (sorted; a rename adds its new key), with a refusal the first one (`RefusedOperation`) and
  the keys of the operations before it. The ids a
  planner derives without an `id` (`suggestId` over its taken ids) come from the planner itself, so
  the interview's scope check (`packages/mcp`) names what an earlier operation of a call creates
  exactly as the host's `applyOperations` will (`test/planned-declarations.test.ts`). The server
  calls it only in its compile worker (`planInterviewDeclarations`).
- **`applyOperations(files, operations, options?) → Promise<ApplyResult>`** (ADR-0022): the server's
  `previewEdits`/`commitEdits`/`proposeOperations`, the browser's working copy and the interview get
  the edited files, the compile and the findings delta in one pure call. All or nothing; no limit on
  the batch size (ordinary api-contract routes allow 1-50). Input is `InterviewOperation[]`;
  ordinary schemas still admit only `EditOperation[]`. `ApplyOptions`:
  - `interview?: { department: OrgKey }`: trusted server session context for `writeDepartmentText`,
    never client request fields. The call replays the complete accumulated draft from its
    original base `files`; it derives original paths and tracks actual creates itself. It accepts
    no caller-created-path allowlist. A file that merely exists in an overlay is not proof of
    draft ownership. Missing context refuses the fallback; ordinary operations need none.
    The server's trusted interview worker request forwards only its validated department;
    ordinary worker requests still strip interview context and accept ordinary EditOperation only.
    This adds no server write channel.
  - `base?: Pick<CompileResult, "diagnostics">`: the compile of `files` (the server's cached compile
    of the head). Without it the input is compiled too; the result is the same either way.
  - `extraChanges?: FileChangeSet` (`model`; ADR-0021's `FileChanges` fits): generated files (the
    interview's BPMN draft), applied after the operations, for files the operations do not plan; an
    upsert replaces a file, a delete of a missing path is skipped. A path both upserted and
    deleted, or one an operation edits, creates or deletes, throws (a caller bug: the operation's
    edit and summary would claim a change the result does not contain).

  `ApplyResult = AppliedOperations | RefusedOperation`:
  - `AppliedOperations { ok: true, files, deleted, edits, renamedKeys, summaries, planHash, result,
    introduced, resolved }`: `files` (a `FileSet`) are the files the batch writes, new or with
    changed content, by path; `deleted` the input files it deletes, sorted; together they are the
    batch's `FileChanges` (a file that ends as it was is in neither). `edits`: each operation's
    `WorkspaceEdit` (`dsl`, re-exported as a type), on the files as the operations before left
    them. `renamedKeys`: input key → result key, composed across the operations (a key the input
    did not declare, or one renamed back, is left out), sorted. `summaries`: one
    `OperationSummary` per operation (see "Behavior"). `planHash`: SHA-256 hex of the
    `FileChanges`. `result`: deep-equals `compile(files after the batch)`. `introduced`/`resolved`:
    `diagnosticsDelta(base, result, { renamedKeys, movedPaths: movedPathsOf(changes, files) })`.
  - `RefusedOperation { ok: false, index, failure: EditFailure }`: the first operation a planner
    refused. A planner bug (overlapping edits, an edit of a missing file) throws instead.
- **`planHashOf(changes: FileChangeSet) → string`**: canonical SHA-256 of the complete write's
  upserts and deletes. Shared with the first-import adapter, which adds its starter
  manifest and company after the row operations; those files must be bound by the preview hash
  too. The same implementation that `applyOperations` uses, with no Node dependency.
- **`summarizeOperation(operation) → OperationSummary`**: the summary `applyOperations` gives each
  operation (see "Behavior"); exported so apps/web tests its summary texts against what the server
  sends.
- **`classifyFile(path) → FileClassification`**, `FileKind`, `FILE_KINDS`: `config`
  (`c4visual.json` at the root, `WORKSPACE_CONFIG_FILE`), `catalog` (`.c4v` below `catalog/`),
  `department` (`.c4v` below `departments/<id>/`, with `department`), `bpmn` (`.bpmn` below
  `departments/<id>/`, with `department`), `ignored` (everything else, including `.c4v` and `.bpmn`
  files outside that layout, which the compile reports as C4V-FILE-006). Case-sensitive; the
  folder rule is `dsl`'s `sourceFileArea`.
- **`checkDslVersion(config: string | undefined) → Diagnostic | undefined`**,
  `SUPPORTED_DSL_VERSIONS` (`["0"]`), `UNSUPPORTED_DSL_VERSION` (`"C4V-FILE-005"`).
- **`setInstructionWarnings(text, edit: InstructionWarningsEdit) → string | undefined`**: `c4visual.json` with
  other choices of who is told about missing work instructions (spec 1.7, ADR-0050;
  [details](workspace-currency.md#warnings-about-missing-work-instructions)).
- **`starterWorkspace({ company, locale, comment? }) → FileSet`**: `c4visual.json` (the
  supported `dslVersion`, `defaultLocale`) and the one `company` in `STARTER_ORGANIZATION_FILE`
  (`catalog/organization.c4v`; its id from `suggestId`), which compile without a diagnostic. The
  server lays them under the first spreadsheet import of an empty `main`.
- **`exchangeTexts(files, exchange) → FileSet`** (from `exchange-texts.ts`, #1027): the same workspace with other words. `exchange(text, file, place)` gets each text that people read in a `.c4v` file, told by
  its place in the syntax tree (`exchangeTexts` and `OTHER_STRINGS` of `dsl`), each name in a drawing (`drawing`) and each comment line of both (`comment`); `undefined` leaves it. Ids, codes, files, addresses and physical
  names are never handed over, so keys and links stay. The value of a property (`approved`) and a technology (`Microsoft SQL Server`) are, and some mean something to the rules: the caller leaves those, or findings change. Throws for a `.c4v` file with a syntax error. The server's demo company in another language uses it.
- **`scaffoldFiles({ company, locale, texts, fallbackName }) → Promise<FileSet>`** (from
  `apps/cli/src/scaffold.ts`): the four files of a new workspace in path order (`c4visual.json`,
  the company in `catalog/organization.c4v`, a commented example in `catalog/systems.c4v`, the
  department `it`), each with its `//` comment from `texts` (`ScaffoldTexts`: the caller's
  `ui:scaffold.template.*`; the engine holds no texts). The company's id is `identifierOf(company)`;
  when that is missing or the scaffold does not compile with it (a keyword such as `system`), the
  id of `fallbackName`, else `company_name`. Compiles to check, so the result has no diagnostic.
  `c4visual init` writes it; the web's "Eigenes Unternehmen anlegen" commits it as the first
  commit of `main` (`commitChanges`, `expectedParent: null`).
- **`identifierOf(name) → string | undefined`**: a display name as a `lower_snake_case` DSL
  identifier, transliterated by `model`'s `transliterate` like `suggestId` (umlauts, `ø`, `ł`,
  `æ` …; accents dropped; compatibility forms such as `ﬁ` unfolded first with NFKC, which also composes a decomposed name, so NFD and NFC give the
  same id); `undefined`
  when nothing usable is left. The scaffold writes its names with `dsl`'s `stringLiteral`, the
  one literal writer (line breaks as `\n`), like `starterWorkspace`.
- **`closestAllowedValue(written, values) → string | undefined`**, re-exported from `dsl`:
  the compiler's "did you mean …?" for a value of a value set (C4V-VAL-001, C4V-VAL-002): the
  closest value within 40 % edit distance, case-insensitive, unless it would replace every
  character. `packages/mcp`'s interview draft check names the same suggestion for an open-set
  value (a local interface's `protocol manuell` → `manual`) without depending on `dsl`.
