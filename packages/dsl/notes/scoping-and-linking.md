# Scoping and linking

- **`linkWorkspace(files)`** (async) parses all `.c4v` files of a `FileSet` (other paths are
  skipped) into one fresh, private set of services, links them in one shared index and runs the
  linking checks. Files are processed in path order (code-unit order), so the result does not
  depend on the input order, and concurrent calls do not see each other. `parseSource` stays the
  unlinked single-file parse.
- **One grammar parser per thread** (`shared-parser.ts`): `C4visualModule` gives every set
  of services the same `LangiumParser`, `Lexer` and `ParserErrorMessageProvider`, built once per
  module instance (per Node process, per browser worker), so a fresh set (each `linkWorkspace`,
  each session, `parseSource` on new services) no longer builds them. Measured before the change
  (warm, median of 15 runs, Vitest on the dev machine): a fresh set cost about 25 ms, of which
  `createLangiumParser` about 20 ms (`prepareLangiumParser` 3 ms: Langium defines the rules;
  `finalize`, i.e. Chevrotain's `performSelfAnalysis`, 17 ms: grammar recording, validations in
  `development` mode and the LL(*) lookahead of `chevrotain-allstar`) and the lexer about 5 ms;
  cold 40 + 7 ms and 16 ms. Injecting the rest costs 0.1 ms, and the grammar is loaded once per
  module already (`generated/grammar.ts`). `linkWorkspace` of one small file went from 20.4 to
  0.5 ms, of the example workspace (14 files) from 49.6 to 20.2 ms. It also ends a leak: every
  new lexer registered its 69 token types in Chevrotain's module-global `tokenIdxToClass`, which
  never frees them. Why it is safe: `LangiumParser.parse` is synchronous, so parses in one thread
  never interleave; the parser keeps the lexer, value converter, AST reflection and error message
  provider (none holds workspace state; the provider keeps the expected tokens per error of each
  parse, `collect`) and the `Linker`, which builds each reference (`buildReference`, `buildMultiReference`) and resolves it
  later. The shared parser's linker (`ParseLinker`) hands that to the linker of the services that
  asked for the parse, so a reference resolves in its own workspace, also lazily (without eager
  linking). The per-set `LangiumParser` is a proxy whose `parse` does that; Langium calls only
  `parse` on it (`DefaultLangiumDocumentFactory`, `DefaultAsyncParser`). After each parse it
  parses `""`, so the parser keeps no CST of the last document; a parse that throws drops the
  parser and the next one is built anew, with the thread's one lexer and error message provider
  (sets made earlier keep theirs, and `syntaxDiagnostics` reads the expected tokens from it). The
  saving applies where a new set links: `linkWorkspace` and compiles on new sets (the server's
  compile cache, the CLI, the save gate, tests). A session builds its services once, so a session
  update (the web worker, the VS Code server) costs what it did, and the editors' 150 ms
  `UPDATE_DEBOUNCE_MS` stays. Not shared: documents, index, document builder, scope
  caches and the linker (per-workspace state; pooling whole sets would have to remove documents,
  which unlinks the ASTs a result returned), and the LSP's `CompletionParser` (built once per
  language server). Check `LangiumParser`'s constructor and `assign` on a Langium upgrade:
  `test/shared-parser.test.ts` fails if a reference resolves through the wrong linker.
- **`createWorkspaceSession({ shared? })`** keeps one workspace linked across changes (editors,
  live preview, working copies): `load(files)` replaces the workspace, `update({ upsert, delete })`
  re-parses the changed `.c4v` files (other paths are skipped; a path both upserted and deleted is
  rejected), and both return `{ linked, relinked }`: `linked` equals `linkWorkspace` of the current
  texts, `relinked` lists the files re-parsed or relinked since the previous result (the others
  keep their `ParsedFile` object). `onLinked(listener)` reports every build of the shared services
  that leaves all workspace documents linked, also builds by other callers (a language server's
  `DocumentBuilder.update`/`build`), via `C4visualDocumentBuilder.onBuilt`, which fires at the end
  of every build, also one without documents (a delete nothing depends on), where Langium's
  `onBuildPhase` stays silent. Calls run one after another, each as a `WorkspaceLock` write;
  a write cancelled by another caller's write runs again. Workspace documents have the URI
  `c4visual:/<path>` (`workspaceDocumentUri`, `workspaceFilePath`); others are ignored. Without
  `shared`, the session creates its own services and updates without Langium's validation; given
  shared services (a language server's) need the C4visual language and `C4visualSharedModule`, and
  their build options stay as they are. An open `TextDocuments` document wins over upserted text.
  `limitTo(includes)` limits the workspace to some paths (the engine's compiler: the catalog and
  department files): `load` and `update` skip another path, and a `c4visual:/` document of one
  that another caller builds (a language server's open buffer or file event for a file outside the
  layout) is not in `linked` and exports nothing (`C4visualIndexManager.limitExports`), so no
  reference of the workspace reaches its declarations, no change of it relinks a file, and
  `linkedDocuments` (rename, code actions) leaves it out. It is still linked against the
  workspace, so its buffer has hovers and completion. Called before the first build.
- **`updateUnlinked(change)`** (#870) is only for planning a list of operations (`applyOperations` of the engine;
  `scripts/architecture.test.mjs` holds that): it parses the changed files and leaves them and every file the change affects unlinked.
  Langium resolves a reference of such a file when its `ref` is read, with the scopes and the index of that moment, so a reader gets
  what `update` would have linked. The next build drops what was resolved that way (`Linker.unlink`), and the next `load` or `update` links everything.
  - Its result holds until the next change: then `files` throws, and so does every reference of a file that was parsed anew. A reference of
    a file that was not parsed anew answers for the new state. No listener is called.
  - A file's `diagnostics` are only sure to hold its syntax errors. Two of them depend on links, so a file whose tree may have one is
    checked in full (`maySyntaxErrorNeedLinks`): a document without `kind`, and a soft keyword that an unfinished statement swallowed.
    Whoever adds a check that reports a code of `isSyntaxError` in `linkingDiagnostics` adds its case there.
  - Read `reference.ref`, never `reference.error` or `$nodeDescription`: those do not resolve anything.
- **What a change relinks** (`incremental-build.ts`, injected by `createC4visualServices`):
  Langium relinks a document whose references point into a changed document or do not resolve,
  and decides that before the changed documents are parsed again. Path-ordered resolution needs
  more: an earlier duplicate takes over references (spec §4), a department-local declaration
  shadows a global one, and ID-002/003 and the REF suggestions look at names of other files. So
  `C4visualIndexManager` records each document's exports (name, type, department, department with
  display name, a line's `partOf` text, its place among the document's exports of that name and
  a field's object's place, so swapping duplicates changes them) and `takeChangedNames()` returns the names that changed
  and whether one is master or transaction data; `C4visualDocumentBuilder`
  (Langium 4.4's `buildDocuments` plus one step) then resets and links, in the same build, every
  linked document that `isAffectedByNames` selects: a reference whose text or
  `<department>.<text>` is a changed name, a hop or a field's `unit` whose id ends one, a field
  path's start whose `<line>` of `<line>.<header id>` is one (a department-local line in another
  file shadows the catalog's), a department whose id is one,
  or any unresolved or wrong-kind reference; and when an object with a record changed (added,
  removed, another header), every document with a `->` hop or a field's `unit`: they walk the
  header chain (`recordFields`), whose files the document may not refer into (a line's `partOf`
  changed while a hop elsewhere reaches its header's field: incremental equals a fresh link,
  `test/workspace-session.test.ts`, also over every state of a small workspace in a Gray-code walk).
  Without a `C4visualIndexManager` it relinks everything
  (invariant 2).
  `C4visualDocumentFactory` holds the session's texts (`holdText`), so updates need no file
  system: open text document, then held text, then the file system. Check a Langium upgrade
  against `buildDocuments` of `DefaultDocumentBuilder`; `test/workspace-session.test.ts` fails
  without the extra step.
- **Global index** (`C4visualScopeComputation`): every keyed declaration under its full dot path
  (`declarationPath`): `erp`, `erp.app.api`, `material.dispo`, `werk_a`, `beschaffung` (nested
  capabilities stay bare), `vertrieb.innendienst` (role), `einkauf.lieferantenbewertung` (local),
  `o2c` (processes are global), `kunde.nummer` (a field, by its object also inside a group,
  spec 1.1). Department-scoped descriptions (`C4visualDescription`) carry
  `department`. There are no document-local symbols.
- **Resolution** (`C4visualScopeProvider.scopeAt(container, type)`): (0) inside a field (spec
  1.1), the **record** level: the fields of the field's object by their id, whichever group
  holds them (`recordFields`, source order; built only for a field reference and the type-less
  C4V-REF-002 lookup, never for `references`); a field reference (type `DataField`) inside a field
  (its `unit`) has this level alone, never a global one, so `unit waehrung` names only a field of
  the same record; outside a field (the start of a field path, type `PathStartTarget`,
  also a column's `maps` inside a schema block, where the schema level adds nothing of the
  field namespace, and `from` of type `MeasureSource`) a field resolves at the department and global levels
  by `<object>.<field>` as every other declaration (`rechnung.datum`; a local object's field
  relative to its department); for
  transaction data the level
  then holds the fields of its `partOf` header and the header's header, each object's own
  fields first, so a line's `unit waehrung` names the header's field and a line's own field of
  that id wins; the chain is a loop that stops at a cycle (C4V-MD-007) or a header that is no
  transactionData, and resolving it reads the `HeaderStatement`'s reference, whose own scope has
  no record level (no cyclic resolution); (1) inside a system block,
  its parts by path relative to the system (`app`, `app.api`); (2) inside a department block, the
  department-scoped declarations of that department from all its files, by path relative to it;
  (3) the global index (inside a schema block, spec 1.2, first the **schema** level: its
  tables and columns by their path relative to it, `schemaParts`: `rechnungskopf`,
  `rechnungskopf.nummer`, as a system's parts; a column's `references`, resolves there as
  `dim_datum.datum_key` and globally as `bi_mart.dim_datum.datum_key`; a table's `loadsFrom`, likewise as `stage` and `bi_mart.stage`); (4) at a field path's start only, the **header** level after the
  global one: `<line>.<header id>` names the line's `partOf` statement (`lineHeader`: the line
  resolves as `DataElement` at the levels of the path's statement, never of the path itself, so
  no recursion over the dots; a field of the line with that id comes first). It is a lookup
  scope with no listed elements (`HeaderScope`: completion and suggestions never offer it). A
  `->` hop (`PathHop`) has the **path** level alone: `recordFields` of the object the segment
  before references (`hopObject`: the start's field or header, the previous hop's field; a field
  references its `references` target, a header statement its header), or no level at all. Only
  the segment before is read, which the linker linked already (document order), so hops never
  resolve recursively. Each level holds only the reference type's namespaces (Langium's
  `isSubtype` on `OrgElement`, `ArchitectureElement`, …) and is ordered by file path, then
  position, so a duplicated id resolves to the declaration the merge keeps.
  `scopeLevels(container, type)` returns the same levels as arrays, innermost first (completion
  ranks by them). A document's `describes` (reference type `DescribedElement`, spec 1.6) looks its name
  up by place (`placeReferenceType`): in the catalog as `ArchitectureElement` at the global level, in a
  department as `Process` at the **processes** level alone, the processes that department declares
  (`C4visualDescription.processOf`, part of the export signature, so a process that moves to another
  department relinks the documents naming it). A process of another department is C4V-REF-001.
- **One name in several namespaces** (`preferredDeclaration` in `scope-levels.ts`): a reference
  type that spans namespaces (`MeasureSource` = data and field at `from`; `Performer` = role,
  element and org at `role` and `recipients`) can find one name twice at a level: a field and a
  group of one object are both `<object>.<id>` (`material.dispo`), a role and a `local`
  declaration of one department both `<department>.<id>`. Each namespace has one declaration of
  the name, its first (the one the merge keeps); among those the name resolves to the first of a
  kind the position accepts (`referencePosition(container).accepts`), else to the first of all,
  so `from material.dispo` is the field although its group comes first, and a duplicate within
  a namespace (`actor erp` before `system erp` at `leading erp`) still resolves to the first.
  `scopeAt(container, type, accepts?)` returns a `LevelsScope` over the levels that applies it
  per level (`accepts` by default from the container's position); `resolveReferenceText` takes
  `site.accepts` the same way (default: the position of `site.node`; a planner whose site is a
  block passes the kinds, `checkedReference` does), and completion offers a name by the
  description it resolves to (`resolvingDescriptions`). Two declarations of accepted kinds
  under one path (a catalog object's field `kunde.umsatz` and a department `kunde`'s local
  object `umsatz` at `from`) stay in source order; the department's id is then C4V-ID-003, an
  error, so a workspace without errors has no such pair. `test/scope-preference.test.ts`.
- **Scope levels** (`scope-levels.ts`): the one implementation of those rules, shared by
  `C4visualScopeProvider` (descriptions from Langium's index) and `resolveReferenceText` (entries
  from the linked trees, so `planOperation` stays synchronous): `scopeLevelsAt(node, type?)`
  (which levels apply, innermost first, `global` last, then `header` at a field path's start,
  `record` alone for `DataField` inside a field, `path` alone or none for a hop; a department
  whose id did not parse has none), `recordFields(object)`, `hopObject(hop)`,
  `referencedObject(segment)`, `headerText(text)`, `lineHeader(line, id)`,
  `systemParts(system)` (modules, then each container followed by its components, by path
  relative to the system), `departmentRelativeName(department, path)`, `inNamespaces(type,
  referenceType)`, `preferredDeclaration(candidates, typeOf, accepts)` and `compareSourceOrder`
  (file path, then position; its two keys
  `compareSourceFiles` and `compareSourceOffsets` order the edit API's cached per-file index).
  Each side only supplies the declarations of a level from its own source; change a rule here,
  not in either of them.
- **Keys:** after `linkWorkspace`, `reference.ref` is the target node (any file) or `undefined`
  (then REF-001/002 is reported). `elementKeyOf(node)` is the model key of a declaration
  (`role:vertrieb.innendienst`, `element:einkauf.lieferantenbewertung`, `data:material.dispo`,
  `process:o2c`); `referenceKey(reference)` the key of its resolved target. A wrong-kind target
  (REF-002 within the namespace) still resolves and has a key; a name that exists only in another
  namespace does not resolve. `scopingDepartment(node)` is the department of roles, `local`
  declarations and their parts; `sourceFileArea(path)` classifies a file by folder.
  `declarationKeyword(node)` is the DSL keyword (`group` for an attribute group).
