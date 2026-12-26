# Diagnostics

- `src/diagnostic.ts`: `Diagnostic` is `@c4visual/model`'s `Diagnostic` (`code`, `severity`,
  `params`, optional `target` key) with a required `source` (file + LSP-style zero-based range).
  Sort with `compareDiagnostics` from the model.
- **Who reports what** (never one fact twice): this package checks names, paths and references
  against the shared index: syntax errors (`isSyntaxError`), C4V-REF-001/002/003, C4V-ID-002, C4V-ID-003
  (cross-file, but a scoping ambiguity of the path syntax), C4V-FILE-001/002 (by folder),
  C4V-VAL-001 (closed value sets, per statement), C4V-VAL-002 (a system `category` close to a known
  one) and C4V-SYN-002 (repeated statements, per block). The merge in `@c4visual/model` checks
  declarations by key across all files: C4V-ID-001 (duplicates), C4V-FILE-003/004 (department
  declarations and contributions) and C4V-VAL-004 (a property's `propertyScale` declared again); see
  `packages/model/test/merge.test.ts`. C4V-VAL-003 needs the merged scales, so
  `propertyValueDiagnostics(files, model)` (`src/property-values.ts`) runs after the merge (the
  engine calls it), not in the per-file linking checks; it checks every file, so a scale edited in
  one file rechecks the values of all others.
- **Targets:** REF and ID-002 findings target the nearest enclosing keyed declaration (a step's
  finding targets its process); FILE and ID-003 findings the declaration itself. The source is
  the reference text or the declared identifier.
- **Formulas**: an operand that names nothing is C4V-REF-001 at the operand (position
  keyword `formula`, accepts `measure`). The lexer keeps spec 1.0's view of `+ - * / ( )`
  outside a formula (`unknownOperators` in `lexer.ts`): there they are unknown characters
  (C4V-SYN-003, a hyphen still cuts an id for `recovered-names.ts`); inside one a malformed
  formula is the parser's C4V-SYN-001. The `(` nested deeper than `MAX_PARENTHESIS_DEPTH` (32) is
  C4V-SYN-007 `{ max }`, cut as C4V-SYN-005 cuts (`isSyntaxError` includes it; the web editor's
  copy in `working-copy-store.ts` too).
- **Field paths**: a hop that names no field of the object the segment before
  references is C4V-REF-001 at the hop (a bare id, suggestions among that object's fields); a hop
  after a segment that names nothing, or after a field whose own `references` names nothing, gets
  none (`hopReachable`); a path that is only a line's header (`time rechnungsposition.rechnung`)
  is C4V-REF-002 `{ kind: transactionData, keyword, expected: [field], named }` (`headerWithoutHop`).
- **C4V-REF-001** `{ reference }` as written, plus `suggestion` (`closestCandidate`: edit distance
  at most 40 % and never more than 8 characters, case-insensitive, also against trailing path parts,
  among the visible names of accepted kinds, none for or with a name over 100 characters; a file's
  repeated name is searched once, `Suggestions`, which never changes a result, so a full and an
  incremental linking agree; every distance banded and bounded, `boundedEditDistance`: the case-insensitive
  one by the limit and the best so far, the tie-breaks only on a tie and by the best's values, so a
  single or clearly closer candidate costs one bounded comparison, `test/suggestions.test.ts`) when one is close, and the hint param `prefix` (`resolvedPrefix`): the key
  of the declaration that the longest proper prefix of the dot path names in the reference's
  scope (`element:erp` for `erp.fehlt`, `element:erp.app` for `app.fehlt` inside `erp`), absent
  for a bare name or when no prefix resolves; a field path's start (`time`, `by`, `where`, a
  column's `maps`, type `PathStartTarget`, which holds no object) looks its prefixes up as `from`
  does (`prefixReferenceType`: `MeasureSource`), so `time rechnung.fehlt` carries
  `data:rechnung` like `from rechnung.fehlt`; the rename rewrites that prefix, and
  `diagnosticsDelta` maps `reference` through it. **C4V-REF-002** `{ reference, kind, keyword, expected }`:
  `kind` and `expected` are declaration keywords (`group`, not `attributeGroup`; `kind` is `local system`,
  `local module` or `local interface` where only an element of the catalog is accepted, `refusedKind`),
  `keyword` is the position (`leading`, `interface` for endpoints, `->` for relationships; a document's
  `describes`, `describes interface` and `describes … step`, spec 1.6), plus `suggestion` like
  REF-001 (`uses einkauf`, a department → `erp.einkauf`) and the hint param `named`: the
  key of the declaration the text names (`data:material.dispo`, `org:einkauf`), the resolved
  target or the one found in any namespace; the rename rewrites the segments naming it, a
  promote or map writes the new key's text, and `diagnosticsDelta` then compares the
  finding by that key instead of its `reference`. A name that exists only in another
  namespace is REF-002, not REF-001. A document's `describes` names a process of another department
  first (level `everyProcess`): REF-001 with `named`, also beside an own document, role or local of that
  id. **C4V-REF-003** `{ element, system }` (keys): a relationship
  endpoint of an accepted kind whose key does not lie below the enclosing system's key
  (`app -> erp.db` inside `system mes`), at the endpoint, targeting the system; a wrong kind stays
  REF-002 only. Keys, not nodes, so a duplicated system's parts are its own. Plus `suggestion`
  (`ownPart`) when the enclosing system block has a part of the endpoint's trailing id: its
  path relative to the system, a direct part (`db` for `erp.db`) before the parts in resolution
  order (`app.api` for `erp.app.api`); never the relationship's other endpoint (`app -> erp.app`
  gets none, it would read `app -> app`).
- **C4V-ID-002** (info) `{ id }` + `suggestion` (the lower_snake_case form, if any): keyed
  declarations and steps of processes without `bpmn`; lanes, steps of processes with `bpmn` and
  steps written as strings carry BPMN ids. A department id is checked once, at its first block
  (first declaration in path order, else first contribution); so is **C4V-ID-003**
  `{ department, element }` (keys), against top-level systems, actors, zones and assets
  (`element:<id>`) and, when none has the id, against top-level master data and transaction data
  (`data:<id>`): the heads of the two-segment paths a department's `<id>.<role or local>` shares a
  reference position with (`COLLIDING_TOP_LEVEL_TYPES` in `linking-checks.ts`). Schemas and value
  streams head dotted paths too, but a department declares nothing in their namespaces and no
  reference type spans them and a department-scoped one, so they stay out.
- **`propertyScale`** (spec §5): `'propertyScale' property=(ID | STRING) values+=STRING
  (',' values+=STRING)*`, a top-level `Declaration` beside `CatalogDeclaration` and `Department`
  (not a catalog declaration: no `name`, no key, not exported to the index, not renamed). The
  builder puts the scales of catalog files into `PartialModel.propertyScales` (property, values as
  written, provenance with the key as `selectionRange`); one in a department file is C4V-FILE-002
  `{ kind: "propertyScale", id: <property> }` at its key and is not built. **C4V-VAL-003**
  (warning) `{ value, property, expected }` + `suggestion` (`closestAllowedValue` of
  `value-checks.ts`, as for VAL-001): a counted property value (the first per key of a block; a
  department contribution's `properties` do not count) outside its property's scale, at the
  value, targeting the enclosing keyed declaration.
- **C4V-VAL-001** (error) `{ value, keyword, expected }` + `suggestion` (`closestCandidate`
  among the allowed values, dropped when it would replace every character written: `level 11` →
  `1`, `level 7` → none): asset `kind` (`ASSET_KINDS`), document `kind` (spec 1.6, another set in a department
  than in the catalog), process `category` (`PROCESS_CATEGORIES`;
  a system `category` is an open set), interface `trigger` (`TRIGGER_KINDS`; `schedule "<text>"`
  is the keyword form and always valid; a trigger close to `schedule` suggests `schedule "…"`,
  the form it is written in) and `level` outside 0-4 (`ISA_LEVELS`) on a system, zone
  or asset; `closedValueSet(node)` names the set (completion offers the same). `value`
  is the source text, the range the value's, the target the enclosing element. Every statement is
  checked, also a repeated one. The builder keeps dropping the value (and applying the default of
  `defaultSystemLevel`/`defaultAssetLevel`), so the model stays well-formed and the error makes
  the drop visible (an analysis such as C4V-OT-001 can change with it).
- **C4V-VAL-002** (info) `{ value }` + `suggestion` (always present): a system `category` (also of a
  `local` system) outside `KNOWN_SYSTEM_CATEGORIES` whose `closestAllowedValue` is one, unless the
  two differ only in case (`SCADA`) or the value is shorter than four characters
  (`MIN_HINTED_CATEGORY_LENGTH`: `cam` and `pdm` are the domain's own categories, not typos of `cad`
  and `plm`): `scda` → `scada`; `hausintern`, `cam` and `plm` give nothing. At the value, targeting
  the system; every statement is checked, also a repeated one. `valueFinding` returns it, so
  `checkValue` reports both codes. The builder keeps the value as written (open set, no default
  applied in its place); `protocol` and `format` are not covered (no known value of theirs drives a
  level, an icon or a finding).
- **C4V-SYN-002** (warning) `{ keyword }` (`src/statement-checks.ts`): a single-valued
  statement written again in the same block (`statements` of one node), at each extra
  statement's whole range, targeting the enclosing element (a step's finding its process). The
  set (`SINGLE_VALUED_STATEMENTS`) is the builder's scalars, the ones it reads with
  `first`/`firstKey`: keep the two in step when a statement is added
  (`test/repeated-statements.test.ts` fails for a statement type that is in neither list). Not
  reported: lists (they concatenate), `leading` (C4V-MD-002), `external`/`manual` (the same when
  repeated), a repeated `properties` key and a lane's performer (the grammar allows one).
  Contribution blocks are separate blocks (C4V-FILE-004 is the merge's).
- **C4V-FILE-001** `{ department, folder }`: every department block in `departments/<folder>/`
  whose id differs. **C4V-FILE-002** `{ kind, id }`: a top-level catalog declaration in a
  department file, or a `department` in a catalog file. Files outside `catalog/` and
  `departments/<id>/` have no placement rules.
- **C4V-SYN-001** params `{ found, expected }`, exactly `diagnosticParams` of `packages/i18n`;
  both messages render `expected` ("Erwartet: …"). `found` = offending source text (`EOF` at the
  end of the file); `expected` = comma-separated tokens the parser would accept there, keywords
  quoted (`'}'`), terminals by name (`ID`, `STRING`, `INT`, `TEXT_BLOCK`), `EOF`; never empty.
  After an unknown statement or a stray top-level token, `expected` lists the statements allowed
  in that block or the top-level keywords (Chevrotain alone would only report `'}'` or `EOF`).
  This is computed from the grammar (FIRST sets of the loop before `'}'`), so new blocks get it
  without code changes; add a case to `test/syntax-errors.test.ts` for each new block. Known gap:
  the optional tail of the preceding element is not listed (`step s "S" foo` lists the process
  statements, not `'{'`). **Lexer errors at an unclosed string or block comment** (`found`
  contains `"` or `/*`; the parser skips the characters) take what the parser expected at the
  next token: the `expected` of its error there (`system s "S {}` → `"` and `S` both expect
  `STRING`), or the token itself if the parser accepted it, and the top-level keywords at the end
  of the file. `syntaxDiagnostics` lexes such a file once more for the token offsets (only when
  one occurs), so it takes the parser services (`Lexer`, `ParserErrorMessageProvider`).
  **Only its own file decides a finding:** Chevrotain puts every error at the end of a file on one
  shared end-of-file token, often with the same message (`'}'` missing), so (token, message) names
  an error only within one parse. `C4visualParserErrorMessageProvider.collect` therefore runs each
  parse and ties the expected tokens to that parse's own exceptions; keyed by token across parses,
  the file parsed last decided the `expected` of every unclosed file, and repairing it made the
  unchanged error of another file look new to `diagnosticsDelta`.
  **Soft keywords** (spec §2): `collapseSoftKeywords` (`expected-tokens.ts`) writes a list
  that holds every soft keyword (the `Id` rule's expansion) as one `ID`, in the grammar FIRST sets
  and in the lists Chevrotain gives; a list with only some of them (their statements) keeps them.
  **A swallowed soft keyword** is C4V-SYN-001 `{ found, expected: "ID" }` too, but from the linking
  checks (`swallowedSoftKeyword` in `syntax-errors.ts`, called by `linking-checks.ts`): a
  reference that names nothing (instead of its C4V-REF-001) or a value outside its closed set
  (instead of its C4V-VAL-001) that is exactly a soft keyword, starts a later line than the
  statement keyword right before it in the same statement ends (a lone `owner` above `unit …`),
  targets the element like the finding it replaces. A word that resolves or is a valid value, a
  list item after a comma and a declaration id get nothing: they compiled under spec 1.0.
  **A document without `kind`** (spec 1.6) is C4V-SYN-001 `{ found: "document", expected: "'kind'" }` at its
  id, also from the linking checks (`kindlessDocuments`), unless a syntax error lies in the document. Only
  `linkWorkspace` and the workspace session report it (`parseSource` and the language server's
  `linkedDocuments` see the parse-level syntax errors only).
- **C4V-SYN-003** (error) `{ found }` + `suggestion`: every other lexer error, a
  character no token starts with (`ü`, `§`, `;`, `'`), at those characters, no target. When
  `found` is letters (`\p{L}`, `\p{M}`), the word around it (letters, digits, `_`; a reference
  path's `.` ends it) transliterated by `@c4visual/model`'s `transliterate` (umlauts → `ae`,
  `ß` → `ss`, accents dropped, case kept) is the `suggestion` if it is an identifier and no
  reserved word (`stückliste` → `stueckliste`, `Bär` → `Baer`, `rôle` → none, `日本` → none). Every
  unknown run of the word carries the same suggestion (`Müllerstraße`: at `ü` and at `ß`), and
  the parser errors whose token starts inside such a word (`ckliste`) are dropped: the word is
  reported once. Errors outside the word stay (`owner bär }` → also `}` expects `'->'`).
  `isSyntaxError(code)` (`diagnostic.ts`) is true for C4V-SYN-001, -003, -004, -005, -006 and -007:
  every `file_has_errors` check (planners, `metadata.ts`, `writeDepartmentText`, the rename) uses
  it, and `writeDepartmentText`'s `invalid_text` passes a SYN-003 `suggestion` on. The web
  editor's `working-copy-store.ts` keeps its own copy of the six codes (it does not load this
  package): add a new syntax code there too.
- **C4V-SYN-004** (error) `{ found, example }`, `RESERVED_WORD_AS_ID`: a parser error whose
  token is a reserved word (`DSL_RESERVED_WORDS` of `@c4visual/model`, `manual` included) where
  the parser expects an identifier and no statement keyword (`expectsIdentifier`: `expected` contains `ID`
  and otherwise only terminals, the `'}'` of a `properties` block or the keywords `Value` takes,
  `'manual'`, `'count'`, `'site'`, `'legalEntity'`; the soft keywords count as `ID`). So: a declaration's id (`masterData vendor "…"`), a step id, a reference (`uses
  asset`, `erp.module`, `owner site`), an open value (`category process`), a `properties` key
  (`owner "Max"`). At the keyword, no target; C4V-SYN-001 would have said "Expected: ID" there.
  Only on the line where the token before it ends (`continuesLine`, the error's `previousToken`):
  a keyword that starts a new line follows an unfinished statement (a lone `owner`, `uses` or
  `system` above an existing line, the state while typing), so it stays C4V-SYN-001 with
  `expected` `ID`. Where statement keywords are expected too (a system block, whose
  relationships start with an ID), a misplaced keyword stays C4V-SYN-001 with the list.
  Follow-up errors of the same declaration stay C4V-SYN-001. A new
  text needs a new code (codes are never reused), hence not a variant of C4V-SYN-001. `example`
  is `identifierExample(found)`, the keyword in lower_snake_case with `_id` (`vendor_id`,
  `master_data_id`), the id the message proposes instead.
- **Hostile files** (`lexer.ts`, `test/hostile-files.test.ts`): a `.c4v` file comes from
  an upload, a push or an editor and may be built to stop or slow down the compile. It gets
  diagnostics, never a thrown error, and the same ones in every runtime (invariant 2: nothing
  may depend on the stack size).
  - **An unclosed block comment** is one hidden token to the end of the file
    (`C4visualTokenBuilder` replaces the terminal's pattern by `blockComment`, one `indexOf`;
    the grammar's regular expression stays as the documentation and for Langium's comment
    tooling) and one C4V-SYN-001 at its `/*` (`C4visualLexer` adds the lexer error). Before, the
    regular expression failed at every `/*` only after reading to the end of the file: 240 KB
    of `/* ` took 7 s. What follows an unclosed `/*` is comment, as in the Monarch and TextMate
    grammars.
  - **C4V-SYN-005** (error) `{ max }`: blocks nest at most `MAX_BLOCK_DEPTH` (32) deep. Only
    `Capability` nests in itself, and the parser descends one rule per level: 260 levels
    overflowed the main thread's stack, 1000 a worker's. `C4visualLexer` counts `{`/`}` tokens
    (so braces in strings and comments do not count) and ends the token list before the first
    `{` that is one too deep; the lexer error's message is the code, at that `{`. The parser
    reads what stands before it (the syntax tree is partial), and `syntaxDiagnostics` drops the
    parser's errors at that end of the tokens. A new self-nesting rule needs no code here.
  - **C4V-SYN-006** (error) `{}`: `sharedLangiumParser` catches a parse that runs out of stack
    (`RangeError`, SpiderMonkey's `InternalError`), drops the parser as after any throw and
    returns the parse of an empty text with one lexer error at the file's start. No known
    input reaches it: the one that did, V8's regular expression engine on one `STRING` of about
    5 million characters, is gone (below). Any other error is still thrown.
  - **A string literal** is one scan of its characters (`C4visualTokenBuilder` replaces the
    `STRING` terminal's pattern by `stringLiteral`, `START_CHARS_HINT` `"`), matching exactly
    what the grammar's regular expression matches (`test/hostile-files.test.ts` compares both).
    The regular expression kept one backtracking entry per character and ran out of stack at a
    length that depends on the runtime.
  - **At most `MAX_SYNTAX_DIAGNOSTICS` (100) per file**, the first by position
    (`syntaxDiagnostics`): only the first 100 lexer errors are turned into diagnostics (each
    one costs a transliteration and a scan of the words), then the list is cut after sorting.
  - `convertTextBlock` finds the indentation in a loop: `Math.min(...lines)` overflowed the
    stack at 150,000 lines.
  - Not bounded here: Chevrotain's error recovery costs about 0.1 ms per parser error, so a
    file of several megabytes of `actor actor actor …` parses for a minute. The server's compile
    pool ends such a compile (`executionMs`) and limits what one caller runs at a time
    (apps/server/CLAUDE.md).
