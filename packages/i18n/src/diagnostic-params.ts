/**
 * Interpolation params per diagnostic code: the contract between the rules that emit a diagnostic
 * (`Diagnostic.params`) and its messages in `locales/<locale>/diagnostics.json`. Every message
 * interpolates exactly the params listed here, in both languages (enforced by tests).
 *
 * Value conventions:
 * - Element params (listed in `diagnosticKeyParams`) hold the element key as produced by
 *   `@c4visual/model` (`element:erp.pps`, `data:material.dispo`,
 *   `element:einkauf.lieferantenbewertung`), or a list of keys. The app resolves each key before
 *   interpolation: to the display name for Management and KeyUsers, to the DSL path for Experts.
 * - Text params hold source text, not keys: `reference` (as written, also when it does not
 *   resolve), `id` (the identifier itself), `found`, `folder`, `bpmnId`. The `id` of
 *   C4V-ID-001 arrives as the duplicate declaration's key (`element:erp`); the renderer prints
 *   its DSL path (`erp`) for every reader, never a display name.
 * - Step params (`step`, `fromStep`, `toStep`) hold the step id; for processes with BPMN that is
 *   the BPMN element id. Steps have no key.
 * - `file` is a workspace-relative path with forward slashes.
 * - `kind`, `keyword` and `expected` hold DSL keywords (`system`, `leading`). Apps may label
 *   element kinds with `enums:elementKind`. Exceptions: the `expected` of C4V-SYN-001 holds token
 *   labels, comma-separated: keywords quoted (`'{'`), terminals by name (`ID`, `STRING`), `EOF`;
 *   the `expected` of C4V-VAL-001 holds the values of a closed value set (`plc`, `core`, `0`).
 * - Enum params (listed in `diagnosticEnumParams`) hold a value of a closed set; the renderer
 *   interpolates its label `enums:<set>.<value>` instead (an unknown value as it is). `reason`
 *   (C4V-PR-007): why the BPMN file cannot be read, `doctype`, `invalid`, `notBpmn`,
 *   `tooDeep`, `unsupportedElement` or `unsupportedId`, labelled with `enums:bpmnParseError`. `valueFormat` (C4V-VAL-005): what a well-known property holds,
 *   `date`, `integer` or `number`, labelled with `enums:propertyFormat`. `tableRole` (C4V-SRC-017): a
 *   table's derived role, labelled with `enums:tableRole`. `dbtProblem` (C4V-SRC-018): `invalid`
 *   or `duplicate`, labelled with `enums:dbtNameProblem`. `fieldType` (C4V-KPI-015): a field's
 *   `type`, labelled with `enums:fieldType`. `targetMiss` (C4V-VS-010): `outside` or `avoided`,
 *   labelled with `enums:targetMiss`. `textProblem` (C4V-DOC-001) with `enums:documentTextProblem` and
 *   `unreadable` (C4V-DOC-005) with `enums:documentUnreadable`. `notice` (C4V-VAL-009): `open` or
 *   `missed`, labelled with `enums:noticeDay`. A label may itself interpolate params.
 * - `value` (C4V-VAL-001, C4V-VAL-002) is source text: the value as written. The `value` and `property` of
 *   C4V-VAL-003 are a property's value and key (unquoted), its `expected` the scale's values.
 * - Lists may arrive as `readonly string[]`: the renderer joins them with `", "`, and `cycle` with
 *   `" → "`. A `cycle` of C4V-ORG-001, C4V-MD-007, C4V-KPI-005, C4V-PR-010 or C4V-SRC-006 holds at
 *   most 64 keys (spec §15); one cut there does not end with the key it starts with (or is that key
 *   alone), and the renderer appends `" → …"` (the same in German and English), so its message
 *   ends with an ellipsis.
 * - Counts and levels are numbers. Param names avoid i18next option names (`count`, `context`, …).
 * - Any diagnostic may carry the optional text param `suggestion` ("did you mean …?"). Messages
 *   never interpolate it; `@c4visual/diagnostic-text` appends `ui:diagnostics.didYouMean` when it
 *   is present.
 * - C4V-PR-003 may carry the optional element param `manualInterfaces`: the `protocol manual`
 *   interfaces (sorted keys) that document the Medienbruch without resolving it. Messages never
 *   interpolate it; `@c4visual/diagnostic-text` appends `ui:diagnostics.manualHandover` when it
 *   is present.
 * - C4V-REF-001 may carry the optional key-valued hint `prefix`: the key of the declaration that
 *   the longest resolving prefix of the unknown dot path names (`element:erp` for `erp.fehlt`).
 *   Messages never interpolate it and nothing is appended, so it is deliberately not in
 *   `diagnosticKeyParams`; a rename maps `reference` through it.
 * - C4V-REF-002 may carry the optional key-valued hint `named`: the key of the declaration that
 *   the reference of the wrong kind names (`data:erp.kopf` for `uses erp.kopf`). Like `prefix`:
 *   no message interpolates it, nothing is appended and it is not in `diagnosticKeyParams`; under
 *   a rename, promote or map of that declaration, which rewrite the text, the diagnostics delta
 *   compares the finding by this key. C4V-REF-001 carries it too for a document that describes a
 *   process of another department (spec 1.6): the text names it, but it is out of reach there.
 * - All four are hint params (`HINT_PARAMS` in `@c4visual/model`): a diagnostics delta ignores
 *   them.
 */
export const diagnosticParams = {
  /** `capability`: the leaf capability without support. */
  "C4V-CAP-001": ["capability"],
  /**
   * `document`: the document; `textProblem`: `missing`, `outside`, `neither` or `both` (spec 1.6). The
   * first two carry the optional text param `file`, the workspace path, which their label interpolates;
   * `missing` also `suggestion`, a file that differs in letter case only.
   */
  "C4V-DOC-001": ["document", "textProblem"],
  /** `file`: the Markdown file no document names (spec 1.6). */
  "C4V-DOC-002": ["file"],
  /** `document`: a document that describes the archived `process` (spec 1.6). */
  "C4V-DOC-003": ["document", "process"],
  /** `document`: a document that describes `step`, which the `process` does not have (spec 1.6). */
  "C4V-DOC-004": ["document", "step", "process"],
  /** `file`: a Markdown file; `unreadable`: `encoding`, `size` or `name` (spec 1.6). */
  "C4V-DOC-005": ["file", "unreadable"],
  /** `process`: a process without a work instruction; `stage`: its first stage (spec 1.6). */
  "C4V-DOC-006": ["process", "stage"],
  /** `department`: key from the block header (`org:<id>`); `folder`: the folder name. */
  "C4V-FILE-001": ["department", "folder"],
  /** `kind`: the declaration keyword (`system`, `department`, …); `id`: the declared id. */
  "C4V-FILE-002": ["kind", "id"],
  /** `department`: declared twice, or only contributed and never declared. */
  "C4V-FILE-003": ["department"],
  /**
   * `department`: the contributed department; `keyword`: the attribute only its declaration may set
   * (`partOf`, `sites`, `description`, `tags`, `url`, `properties`).
   */
  "C4V-FILE-004": ["department", "keyword"],
  /**
   * `file`: the settings file (`c4visual.json`); `dslVersion`: the value as written (`""` when the
   * file or the key is missing); `supported`: the versions this release compiles (list).
   */
  "C4V-FILE-005": ["file", "dslVersion", "supported"],
  /** `file`: the `.c4v` or `.bpmn` file outside `catalog/` and `departments/<id>/` (spec §3). */
  "C4V-FILE-006": ["file"],
  /**
   * `id`: the duplicate declaration's key, rendered as its DSL path (see above); `file`: where
   * the other declaration is.
   */
  "C4V-ID-001": ["id", "file"],
  /** `id`: the offending id. Optional `suggestion`: the `lower_snake_case` form. */
  "C4V-ID-002": ["id"],
  /** `department` and `element`: the department and the top-level element sharing one id. */
  "C4V-ID-003": ["department", "element"],
  "C4V-IF-001": ["interface"],
  "C4V-IF-002": ["interface"],
  /** `element`: the endpoint used as both source and target. */
  "C4V-IF-003": ["interface", "element"],
  /** `measure`: the measure without `description` (spec 1.1). */
  "C4V-KPI-001": ["measure"],
  /** `measure`: a measure without `from` and `formula` (spec 1.1): linked to no data yet. */
  "C4V-KPI-002": ["measure"],
  /**
   * `measure`: a measure whose `aggregation` (`sum`, `average`, `min` or `max`, as written) needs a
   * number; `from`: the field that is no `number`, `amount` or `quantity`, or the transactionData
   * or masterData it names (spec 1.1).
   */
  "C4V-KPI-003": ["measure", "aggregation", "from"],
  /**
   * `measure`: a measure whose `keyword` (`time`, `by`, `where` or `unit`) path to the field
   * `field` starts at the object `start`, neither its data `data` nor a `partOf` ancestor of it
   * (spec 1.1).
   */
  "C4V-KPI-004": ["measure", "keyword", "field", "start", "data"],
  /**
   * `cycle`: the measures of a formula cycle (spec 1.1), a list of keys from the measure the
   * finding is at back to it (`measure:a`, `measure:b`, `measure:a`); at most 64 keys (spec §15).
   */
  "C4V-KPI-005": ["cycle"],
  /** `measure`: a measure without `overTime` over the periodic snapshot `data` (spec 1.1). */
  "C4V-KPI-006": ["measure", "data"],
  /**
   * `measure`: a measure without `time` whose fact `data` has `dateFieldCount` (a number: 0, or 2
   * and more) date fields instead of one (spec 1.1).
   */
  "C4V-KPI-007": ["measure", "data", "dateFieldCount"],
  /**
   * `measure`: a measure whose display name or alias `name` (as it wrote it) another department's
   * measure `otherMeasure` (the smallest key) also has; `otherDepartment`: that measure's
   * department. Reported at each measure of the pair.
   */
  "C4V-KPI-008": ["measure", "name", "otherMeasure", "otherDepartment"],
  /**
   * `measure`: a measure whose `aggregation` (`sum` or `average`, as written) adds up the `from`
   * field `field`, whose unit is the field `unitField` row by row, and no `by` path ends at
   * `unitField` (spec 1.1).
   */
  "C4V-KPI-009": ["measure", "aggregation", "field", "unitField"],
  /** `report`: the report whose tool `system` is a `local` system (spec 1.1). */
  "C4V-KPI-010": ["report", "system"],
  /**
   * `field`: a field of the transaction data `data` that references master data; `group`: the
   * attribute group holding the master data's key field (the object of an object without groups);
   * `system`: the origin of `data` (its header's for a line without one), as declared, which
   * neither leads, consumes nor receives `group` (spec 1.1).
   */
  "C4V-KPI-011": ["field", "data", "group", "system"],
  /**
   * `report`: a report whose tool `system` (as declared) gets the records of the fact `data`, which
   * one of its KPIs is computed from, neither through an interface nor as their origin (spec 1.1).
   */
  "C4V-KPI-012": ["report", "system", "data"],
  /**
   * `measure`: a measure whose `where` filter over the field `field` names `value` (as written),
   * which is none of `codes` (the field's code list in source order, or `true`, `false` of a
   * boolean field; a list of text, spec 1.1). One finding per value.
   */
  "C4V-KPI-013": ["measure", "field", "value", "codes"],
  /**
   * `measure`: a measure with both `formula` and `from`; `from`: the field or object `from`
   * names (spec 1.1).
   */
  "C4V-KPI-014": ["measure", "from"],
  /**
   * `measure`: a measure whose `where` filter ends at the field `field`, whose type `fieldType`
   * (an enum param, labelled with `enums:fieldType`) is neither `code` nor `boolean` (spec 1.2).
   * One finding per `where` line.
   */
  "C4V-KPI-015": ["measure", "field", "fieldType"],
  /** `element`: the local element (`element:einkauf.lieferantenbewertung`). */
  "C4V-LOC-001": ["element", "department"],
  /** `catalogElement`: the catalog element with a similar name. */
  "C4V-LOC-002": ["element", "catalogElement"],
  /** `data`: the group (`data:material.dispo`) or, for an implicit group, the object. */
  "C4V-MD-001": ["data"],
  /** `systems`: the leading systems (list). */
  "C4V-MD-002": ["data", "systems"],
  /** `consumer`: the consuming system, module, container or asset. */
  "C4V-MD-003": ["data", "consumer"],
  /** `system`: the local leading system. */
  "C4V-MD-004": ["data", "system"],
  /** `data`: the masterData object. */
  "C4V-MD-005": ["data"],
  /** `field`: the object-level field; `data`: its masterData object, which has groups (spec 1.1). */
  "C4V-MD-006": ["field", "data"],
  /**
   * `cycle`: transaction data keys along the `partOf` cycle, ending where it started (list,
   * joined with →; spec 1.1); at most 64 keys (spec §15).
   */
  "C4V-MD-007": ["cycle"],
  /** `data`: the transaction data with fields, none of them a key field of its own (spec 1.1). */
  "C4V-MD-008": ["data"],
  /**
   * `data`: the masterData object with fields; `label`: its `key "…"` label as written, which
   * names none of its key fields (spec 1.1).
   */
  "C4V-MD-009": ["data", "label"],
  /**
   * `data`: the masterData object or attribute group whose `attributes` lists the entry;
   * `attribute`: the entry as written; `field`: the object's field of that display name (spec 1.1).
   */
  "C4V-MD-010": ["data", "attribute", "field"],
  /**
   * `cycle`: department keys along the cycle, ending where it started (list, joined with →); at
   * most 64 keys (spec §15).
   */
  "C4V-ORG-001": ["cycle"],
  /** `companies`: number of `company` declarations found. */
  "C4V-ORG-002": ["companies"],
  /** `element`: the OT asset or system at `level` (≤ 2); `system`: the level-4 system. */
  "C4V-OT-001": ["interface", "element", "level", "system"],
  /** `file`: the BPMN path the `bpmn` statement resolves to. */
  "C4V-PR-001": ["process", "file"],
  /** `bpmnId`: the step or lane id missing from the BPMN `file`. */
  "C4V-PR-002": ["process", "bpmnId", "file"],
  /**
   * Medienbruch: `data` written by `fromStep` on `fromSystem`, read by `toStep` on `toSystem`.
   * Optional `manualInterfaces`: the manual interfaces documenting the handover (list).
   */
  "C4V-PR-003": ["process", "data", "fromStep", "fromSystem", "toStep", "toSystem"],
  /** `unmapped`: BPMN tasks without a step mapping; `total`: all BPMN tasks of the process. */
  "C4V-PR-004": ["process", "unmapped", "total"],
  /** `system`: the step's system, neither leading system nor consumer of `data`. */
  "C4V-PR-005": ["process", "step", "data", "system"],
  "C4V-PR-006": ["process", "step"],
  /**
   * `file`: the BPMN path that is in the workspace but does not parse; `reason`: why (enum param,
   * `enums:bpmnParseError`): `doctype`, `invalid` (not well-formed XML), `notBpmn`, `tooDeep`
   * (elements nested more than 100 levels deep), `unsupportedElement` (an element the BPMN parser
   * does not read) or `unsupportedId` (an element id it does not read).
   */
  "C4V-PR-007": ["process", "file", "reason"],
  /** `file`: a `.bpmn` file below `departments/<id>/` that no process's `bpmn` statement names. */
  "C4V-PR-008": ["file"],
  /**
   * `kind`: `step` or `lane` (the DSL keyword); `id`: the step or lane id the process has already
   * (with BPMN the BPMN element id), as written without quotes. Reported at each copy after the
   * first.
   */
  "C4V-PR-009": ["process", "kind", "id"],
  /**
   * `process` calls itself (a step's `calls`, spec 1.5), directly or through other processes;
   * `cycle`: a shortest loop through it (process keys, starting and ending with it).
   */
  "C4V-PR-010": ["process", "cycle"],
  /** A step of `process` calls the archived process `calledProcess` (`lifecycle end_of_life`). */
  "C4V-PR-011": ["process", "calledProcess"],
  /** `reference`: the reference as written. Optional `suggestion`: the closest known path. */
  "C4V-REF-001": ["reference"],
  /**
   * `reference`: as written; `kind`: its actual element kind; `keyword`: the reference position
   * (`leading`, `uses`, `interface` for endpoints, `->` for relationships); `expected`: the
   * accepted kinds (list).
   */
  "C4V-REF-002": ["reference", "kind", "keyword", "expected"],
  /**
   * A relationship endpoint (`->`) that is a part of another system: `element`: the part;
   * `system`: the system whose block holds the relationship. Optional `suggestion`: the own
   * system's part of the same trailing id, by its path relative to the system (`db`), never the
   * relationship's other endpoint.
   */
  "C4V-REF-003": ["element", "system"],
  /**
   * `table`: a source table holding the attribute group `data` (an explicit group, the object of
   * an object without groups, or transaction data) that its `system` (the table's system, at
   * system level) neither leads, has as origin, consumes nor receives through an interface (keys).
   */
  "C4V-SRC-001": ["table", "data", "system"],
  /**
   * `column`: a column whose `maps` path starts at `start`, an object its `table` neither holds
   * nor has as the header of a line it holds (keys).
   */
  "C4V-SRC-002": ["column", "start", "table"],
  /**
   * `table`: a DWH table that loads the attribute group `data` (an explicit group, the object of an
   * object without groups, or transaction data) from the source table `from`, whose `system` (at
   * system level) neither leads nor creates it; an info when the system receives it through an
   * interface (a copy), else a warning (keys).
   */
  "C4V-SRC-003": ["table", "from", "data", "system"],
  /**
   * `table`: a dimension that loads from two or more tables, one of them `from`, which has no
   * column for `fields`, the key fields of the master data `data` the dimension holds (keys; a
   * list of keys).
   */
  "C4V-SRC-004": ["table", "from", "data", "fields"],
  /**
   * `table`: a table that loads the group `data` from the table `from` of another system; no
   * interface from `fromSystem` to `toSystem` (the two tables' systems, at system level) carries
   * it (keys).
   */
  "C4V-SRC-005": ["table", "from", "data", "fromSystem", "toSystem"],
  /**
   * `cycle`: a shortest `loadsFrom` cycle through the reported table, from it back to it (keys); a
   * self-load is no cycle; at most 64 keys (spec §15).
   */
  "C4V-SRC-006": ["cycle"],
  /**
   * `table`: a DWH fact table that holds the transaction data `data` but has no column for
   * `fields`, key fields of its grain (its own and its headers'): aggregated (keys; a list of keys).
   */
  "C4V-SRC-007": ["table", "data", "fields"],
  /**
   * `element`: a table or column (spec 1.2) with the same physical name, in the schema dialect's
   * folded case, as `first`, the earlier table of the schema or column of the table (keys).
   */
  "C4V-SRC-008": ["element", "first"],
  /**
   * `field`: a field the measure `measure` uses (its `from` or on a `time`, `by`, `where` or `unit`
   * path) that no column of a table of its leading or origin system stores, though a table of that
   * system stores its object `data` (keys; the finding is at `data`).
   */
  "C4V-SRC-009": ["data", "field", "measure"],
  /**
   * `table`: a DWH fact table that holds the fact `data` (key) but has no column for `role`, a
   * role the fact reaches (the field path as the DSL writes it, text: `rechnung.werk`).
   */
  "C4V-SRC-010": ["table", "data", "role"],
  /**
   * `table`: a DWH fact table without a non-`references` column that maps `field`, the `time` of
   * the measure `measure` over the data the table holds (keys).
   */
  "C4V-SRC-011": ["table", "measure", "field"],
  /** `table`: a dimension table with a surrogate key and no business-key column (key). */
  "C4V-SRC-012": ["table"],
  /**
   * `column`: a column that maps the same `field` as `first`, an earlier column of its table
   * (keys); the mapping's identity ends at `field`.
   */
  "C4V-SRC-013": ["column", "first", "field"],
  /**
   * `schema`: a schema block for the same system, database and physical schema as `first`, the
   * earlier block (keys).
   */
  "C4V-SRC-014": ["schema", "first"],
  /**
   * `column`: a column whose `maps` path is not in its canonical form; `canonical`: the canonical
   * path as the DSL writes it (text, `rechnung.kunde`).
   */
  "C4V-SRC-015": ["column", "canonical"],
  /**
   * `column`: a DWH column storing `field` whose lineage stays ambiguous after the preferences:
   * `columns`, the columns it may be loaded from (keys; a list of keys).
   */
  "C4V-SRC-016": ["column", "field", "columns"],
  /**
   * `element`: the schema, table or column a meaningless statement is on (key); `keyword`: the
   * statement (`dbt`, `landing`, `history`, `kind`, `surrogate`); `tableRole`: the derived role of its
   * table, for `landing` of the schema's first loading table (an enum param, `enums:tableRole`):
   * `source`, `fact`, `dimension` or `dwh`.
   */
  "C4V-SRC-017": ["element", "keyword", "tableRole"],
  /**
   * `table`: a table whose `dbt` name (`dbt`, text as written) has a `dbtProblem` (an enum param,
   * `enums:dbtNameProblem`): `invalid` (no dbt node name) or `duplicate` (an earlier table of the
   * same system, by key, has it).
   */
  "C4V-SRC-018": ["table", "dbt", "dbtProblem"],
  /**
   * `column`: a column whose `references` names `referenced`, a column that is no key column of
   * an allowed table (keys).
   */
  "C4V-SRC-019": ["column", "referenced"],
  /** `schema`: a schema without a dialect (no matching container `technology`, no `dialect`). */
  "C4V-SRC-020": ["schema"],
  /**
   * `found`: the offending source text (`EOF` at the end of the file); `expected`: the tokens the
   * parser accepts there (never empty; for unknown characters, what it expected at the next token).
   */
  "C4V-SYN-001": ["found", "expected"],
  /**
   * `keyword`: the single-valued statement written again in the same block (`owner`, `category`,
   * a step's `system`, …); only the first one takes effect.
   */
  "C4V-SYN-002": ["keyword"],
  /**
   * `found`: the unknown characters as written (`ü`, `§`, `;`, `“`). Optional `suggestion`: for letters
   * inside a word, the word transliterated to an identifier (`stückliste` → `stueckliste`).
   */
  "C4V-SYN-003": ["found"],
  /**
   * `found`: a keyword of the language (`vendor`, `asset`, `owner`) written where the parser
   * accepts an identifier and no keyword: a declaration's id, a reference, a `properties` key.
   * `example`: an id to write instead, the keyword in `lower_snake_case` with `_id` (`vendor_id`,
   * `master_data_id`).
   */
  "C4V-SYN-004": ["found", "example"],
  /**
   * `max`: how deep blocks may nest (`MAX_BLOCK_DEPTH` of `dsl`, 32). At the `{` of the first
   * block that is nested deeper; the file is read up to it.
   */
  "C4V-SYN-005": ["max"],
  /** No params: the file as a whole cannot be read (the parser ran out of stack). */
  "C4V-SYN-006": [],
  /**
   * `max`: how deep the parentheses of a `formula` may nest (`MAX_PARENTHESIS_DEPTH` of `dsl`,
   * 32). At the `(` of the first parenthesis nested deeper; the file is read up to it.
   */
  "C4V-SYN-007": ["max"],
  "C4V-SYS-001": ["system"],
  "C4V-SYS-002": ["system"],
  /**
   * `value`: the value as written (`plcc`, `11`); `keyword`: its statement (`kind`, `category`,
   * `trigger`, `level`); `expected`: the allowed values (list: `machine`, `plc`, …, or the levels
   * `0` to `4`). Optional `suggestion`: the closest allowed value (`schedule "…"` for a trigger
   * close to `schedule`).
   */
  "C4V-VAL-001": ["value", "keyword", "expected"],
  /**
   * `value`: a system `category` as written (`scda`), no known category but close to one; the
   * `suggestion` (always present) is that known category.
   */
  "C4V-VAL-002": ["value"],
  /**
   * `value`: the property value (unquoted); `property`: its key; `expected`: the values of the
   * property's `propertyScale`, lowest first (list). Optional `suggestion`: the closest of them.
   */
  "C4V-VAL-003": ["value", "property", "expected"],
  /** `property`: the property key; `file`: where its first (kept) `propertyScale` is declared. */
  "C4V-VAL-004": ["property", "file"],
  /**
   * A well-known property (spec §5) whose value is malformed: `value` (unquoted), `property`
   * (its key) and `valueFormat`, what the key holds: `date`, `integer` or `number` (an enum
   * param, labelled with `enums:propertyFormat`).
   */
  "C4V-VAL-005": ["value", "property", "valueFormat"],
  /**
   * A well-known property with built-in values whose value is none of them (and the workspace
   * declares no `propertyScale` for it): `value`, `property` and `expected`, the built-in values
   * (list). Optional `suggestion`: the closest of them or of their aliases.
   */
  "C4V-VAL-006": ["value", "property", "expected"],
  /** `system`: its `lifecycle` is `end_of_life` while process steps still run on it. */
  "C4V-VAL-007": ["system"],
  /**
   * Date-relative (not part of a compile, `portfolioDateFindings`): `system`, which processes
   * still use; `date`: its `vendor_support_until` (ISO date), before the reference date.
   */
  "C4V-VAL-008": ["system", "date"],
  /**
   * Date-relative: `element` (a system or asset); `date`: its `contract_end` (ISO date);
   * `months`: its `notice_period_months` (number, not in the text); `lastDay`: the last day to give notice, the first
   * minus the second (ISO date); `notice`: `open` up to that day, `missed` after it (an enum param,
   * labelled with `enums:noticeDay`). The reference date is at most 90 days before `lastDay`.
   */
  "C4V-VAL-009": ["element", "date", "months", "lastDay", "notice"],
  /**
   * Value streams (spec 1.3, ADR-0043). `stage`: a later stage of the value stream `valueStream`
   * whose display name equals that of the earlier `otherStage`.
   */
  "C4V-VS-001": ["stage", "otherStage", "valueStream"],
  /**
   * `process` names a second stage `stage` of the value stream `valueStream`; `firstStage`, the
   * first written, counts.
   */
  "C4V-VS-002": ["process", "stage", "firstStage", "valueStream"],
  /** `process` names itself in `keyword` (`triggers` or `notTriggers`); the entry is ignored. */
  "C4V-VS-003": ["process", "keyword"],
  /**
   * A hand-off hint: `followUp` reads `data` (transaction data keys, sorted) that `process` writes,
   * `process` neither `triggers` nor `notTriggers` it, and neither calls the other (spec §13).
   */
  "C4V-VS-004": ["process", "followUp", "data"],
  /** `stage` of `valueStream`: no process is placed on it. */
  "C4V-VS-005": ["stage", "valueStream"],
  /** `process`: a core process (or one without category) on no value stream. */
  "C4V-VS-006": ["process"],
  /** `process` names `followUp` in both `triggers` and `notTriggers`; `triggers` counts. */
  "C4V-VS-007": ["process", "followUp"],
  /** `valueStream`: a value stream without stages. */
  "C4V-VS-008": ["valueStream"],
  /** `process` names the archived process `followUp` (`lifecycle end_of_life`) in `triggers`. */
  "C4V-VS-009": ["process", "followUp"],
  /**
   * Value stream targets (spec 1.4). The step `step` of `process`, placed on `stage`, runs in
   * `system` (modules collapsed to their system), which misses the stage's target: `targetMiss`
   * (an enum param, labelled with `enums:targetMiss`) is `outside` (no expected system or
   * category) or `avoided`. `targets`: for `outside` the expected categories and systems, for
   * `avoided` the avoided system and category `system` matches; a list of system keys and
   * categories, which are no keys and stay as written (a renderer's fallback for unknown keys).
   */
  "C4V-VS-010": ["process", "step", "stage", "system", "targetMiss", "targets"],
} as const satisfies Readonly<Record<string, readonly string[]>>;

/**
 * Params whose values are element keys (or lists of keys). A renderer resolves exactly these to
 * display names or DSL paths before interpolation; every other param is interpolated as it is.
 */
export const diagnosticKeyParams = [
  "calledProcess",
  "capability",
  "catalogElement",
  "column",
  "columns",
  "consumer",
  "cycle",
  "data",
  "department",
  "document",
  "element",
  "field",
  "fields",
  "first",
  "firstStage",
  "followUp",
  "from",
  "fromSystem",
  "group",
  "interface",
  "manualInterfaces",
  "measure",
  "otherDepartment",
  "otherMeasure",
  "otherStage",
  "process",
  "referenced",
  "report",
  "schema",
  "stage",
  "start",
  "system",
  "systems",
  "table",
  "targets",
  "toSystem",
  "unitField",
  "valueStream",
] as const;

/**
 * Params whose values are enum values, by the `enums` set that labels them. A renderer interpolates
 * the label `enums:<set>.<value>` instead of the value (its own placeholders filled first); a value
 * the set does not have stays as it is. Their messages must read well with the label in their place.
 */
export const diagnosticEnumParams = {
  dbtProblem: "dbtNameProblem",
  fieldType: "fieldType",
  notice: "noticeDay",
  reason: "bpmnParseError",
  tableRole: "tableRole",
  targetMiss: "targetMiss",
  textProblem: "documentTextProblem",
  unreadable: "documentUnreadable",
  valueFormat: "propertyFormat",
} as const satisfies Readonly<Record<string, string>>;

/** Every diagnostic code of spec §15. */
export type DiagnosticCode = keyof typeof diagnosticParams;

/** A param value, as in `@c4visual/model`: a key, text, number or list (see conventions above). */
export type DiagnosticParamValue = string | number | readonly string[];

/**
 * The params a rule passes for diagnostic `C`, plus the optional `suggestion`, for C4V-PR-003 the
 * optional `manualInterfaces`, for C4V-REF-001 the optional `prefix` and for C4V-REF-001 and
 * C4V-REF-002 the optional `named`.
 */
export type DiagnosticParams<C extends DiagnosticCode> = {
  readonly [P in (typeof diagnosticParams)[C][number]]: DiagnosticParamValue;
} & { readonly suggestion?: string } & (C extends "C4V-PR-003"
    ? { readonly manualInterfaces?: readonly string[] }
    : unknown) &
  (C extends "C4V-REF-001" ? { readonly prefix?: string } : unknown) &
  (C extends "C4V-DOC-001" ? { readonly file?: string } : unknown) &
  (C extends "C4V-REF-001" | "C4V-REF-002" ? { readonly named?: string } : unknown);
