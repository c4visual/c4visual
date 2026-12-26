# Diagnostic params

`diagnosticParams` lists, per code, the params its messages interpolate; rules must provide exactly
these (plus the optional hint params `suggestion`, on C4V-PR-003 `manualInterfaces`, on
C4V-REF-001 `prefix`, and on C4V-REF-002 and C4V-REF-001 `named`, which messages never interpolate).
`packages/model` cannot import this package, so rule authors treat the map as the spec of
`Diagnostic.params`; apps use the types.
`apps/cli/test/diagnostic-params.test.ts` checks the emitted side: it compiles the example
and broken fixtures that raise every code and compares each diagnostic's params with the map.
Value conventions:

- Element params (`diagnosticKeyParams`: `system`, `data`, `process`, `interface`, `department`,
  `element`, `consumer`, `catalogElement`, `capability`, …) hold the element key as produced by
  `@c4visual/model` (`element:erp.pps`, `data:material.dispo`), or a `readonly string[]` of keys.
  Messages must read well with a display name or a DSL path in their place.
- Text params are interpolated as they are: `reference` (as written, also when it does not resolve),
  `id`, `found`, `folder`, `bpmnId`, `suggestion`. Step params (`step`, `fromStep`, `toStep`) hold
  the step id (the BPMN id with BPMN); steps have no key.
- `file` is workspace-relative with `/`. `kind`, `expected`, `keyword` hold DSL keywords; label
  kinds with `enums:elementKind`. The `expected` of C4V-SYN-001 holds the token labels the parser
  accepts at the error, comma-separated (`'site', '}'`, `ID`, `STRING`, `EOF`), never empty.
  C4V-SYN-003 has only `found` (the unknown characters); its "did you mean" is the transliterated
  id (`stueckliste`), a `suggestion` like every other. Its one text serves an umlaut in an id, a
  typographic quote and a trailing `;`, so it names all three. C4V-SYN-004 has `found`
  (the keyword), repeated as a quoted property key (`"vendor"`), and `example`, the ID it
  proposes: the keyword in lower_snake_case with `_id` (`vendor_id`, `master_data_id`),
  valid also when the keyword is camelCase. The
  `kind` of C4V-PR-009 is the DSL keyword `step` or `lane`, written before the `id` as in the
  file ("“step s1”").
- Enum params (`diagnosticEnumParams`, param → `enums` set) hold a value of a closed set; the
  renderer interpolates its label `enums:<set>.<value>`, so messages must read well with the label
  in their place. `reason` (C4V-PR-007): why the BPMN file cannot be read, `doctype`,
  `invalid` (not well-formed XML), `notBpmn`, `tooDeep` (elements nested more than 100 levels
  deep), `unsupportedElement` (an element the BPMN parser does not read) or `unsupportedId` (an
  element id it does not read), labelled by `enums:bpmnParseError`, whose labels
  are clauses ("it is XML, but not BPMN 2.0"; German capitalised after the colon: "Sie ist XML,
  aber kein BPMN 2.0"). `textProblem` (C4V-DOC-001) and `unreadable` (C4V-DOC-005) are clauses too; a label
  may itself interpolate a param, as `documentTextProblem.missing` does with the optional `file`.
  `test/enums.test.ts` lists the set with the spec value sets.
- Counts and levels are numbers. No param may be an i18next option name (`count`, `context`, …).
