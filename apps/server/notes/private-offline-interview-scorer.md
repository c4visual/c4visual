# Private offline interview scorer

`ai/eval/interview-score.ts` consumes real `CompileResult`s, explicit target department and the
normalized active `InterviewOperation[]`; optional canonical `BpmnFiles` come from the existing
pure `@c4visual/bpmn` workspace package. This is a declared internal dependency, not another parser
or provider. The synchronous scorer performs no IO and never imports the engine runtime.

The versioned JSON report has category TP/FP/FN, precision/recall/F1, exact/unique-normalized-name
pairs, ambiguous/unmatched identities, graph order/branch semantics, real parsed gateway/label
claims, task/manual coverage, semantic-target free-text share with raw active-operation counts,
separate identity coverage versus strict attribute fidelity, and typed approximation/open-point
evidence. Undefined rates and unrun checks stay explicit; no overall grade, thresholds, weights,
currency conversion, real-model quality or workflow pass is inferred. Full input/population,
normalization and integration rules are in the scorer contract.
Since `interview-score/3` `scoreFacts(expected, actual, layout)` with a category's
`CLAIM_LAYOUTS` entry also keeps `unmatchedClaims`: the unmatched claims by field name (actual
references aliased) and the differing fields of unique same-identity pairs. A new signature field
changes its layout in the same change (a length mismatch throws).
An archived process (`lifecycle end_of_life`, `isArchivedProcess`, #272) is outside the scored
department on both sides (`scopedElements`): no interview drafts one, and a model without one
scores as before, so the version stays `interview-score/8`; the persona literal tests leave it out
as well (the golden's „Auftragsannahme per Fax“).
Descriptions and usage purposes compare whitespace-collapsed (`literalText`, `interview-score/4`), nothing else normalized; the Muster personas quote every scored literal and, since
`muster-persona/3`, every role, process, step, local system and local interface name in
„…“ (identity matching pairs those by key or unique normalized name), checked by
`test/interview-persona-literals.test.ts`, and the golden is never edited to fit.
`lanePerformers` counts a step performed by its own department (the department lane of an unknown
performer) as no performer (`interview-score/5`, the quality gates' interpretation note).
`interview-score/6` adds `measures`, `reports` and `fields` (`KPI_SCORE_CATEGORIES`, after
the 13 `SCORE_CATEGORIES`; `ALL_SCORE_CATEGORIES` is both, and the quality gates read all 16): the
department's KPIs and reports with their business statements only (never data links) and the
fields of the data `fieldHolderDepartments` opens to the department on either side, without
IT's attributes. KPIs and reports join the element matching; fields match within their object
(`matching.fields`). Their literals are in `scoredLiterals`, quoted since `muster-persona/4`
(`/5`, also names each report recipient as the department or the role it is); their quality
gates are binding since `interview-d4/8` (the maintainer approved them); since
`interview-d4/9` their completeness gates bind only with the focus `kpis-and-reports`.
The evaluation workflow owns provenance, gates, findings parity and repeated personas. Expected answers never enter interview prompts.

`interview-score/7` gives repeated process step names distinct planner IDs when scoring the free-text share.

`interview-score/8` adds the populations of the focus `value-stream` (ADR-0017 update
2026-12-06, `VALUE_STREAM_SCORE_CATEGORIES`): `stages` (one claim per stage an own process sits
on: process and stage) and `followUps` (one claim per declared follow-up: process and follow-up,
also another department's process), each identified by all its fields. Their `claims.*` and
`fidelity.*` gates have the other populations' bars; since `interview-d4/11` their completeness
gates bind only with the focus `value-stream`, never in the general interview. The other
categories are unchanged.
