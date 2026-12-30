# ADR-0009: First-class domain concepts

- **Status:** Accepted
- **Date:** 2026-11-04
- **Updated:** 2026-11-29: the well-known property `code` of sites and legal entities (see [Update 2026-11-29](#update-2026-11-29-the-org-code-code)).
- **Updated:** 2026-12-06: `lifecycle` and `lifecycle_until` on processes, `end_of_life` an archived process (see [Update 2026-12-06](#update-2026-12-06-lifecycle-of-a-process)).
- **Updated:** 2026-12-28: `business_owner` on processes (see [Update 2026-12-28](#update-2026-12-28-who-answers-for-a-process)).
- **Updated:** 2026-12-12: the well-known property `review_status` of processes (see [Update 2026-12-12](#update-2026-12-12-review-status-of-a-process)).
- **Updated:** 2026-12-30: archived processes are no use of a system, and the reminder of a notice period comes 90 days before the last day to give notice (see [Update 2026-12-30](#update-2026-12-30-use-by-archived-processes-and-the-notice-period)).

## Context

Beyond systems, roles, departments, processes and Stammdaten, several concepts could be built in
or left as generic properties. Built-in concepts get grammar, validation and views; generic ones are
cheap but carry no semantics.

## Decision

Built in from the start:

- **Org structure + capabilities:** company, legal entities, sites (Werke), the department hierarchy
  (`partOf`) and a nested business capability map (`capability`, `supports`).
- **Interfaces as objects:** id, direction, protocol, format, trigger, middleware, owner and carried
  data. Manual interfaces are explicit.
- **OT / shop floor:** zones, assets (machines, PLCs, terminals, gateways, …) and ISA-95 levels
  on systems and assets.

Generic `properties` for now: **portfolio and compliance data** (lifecycle, costs, criticality,
keep/invest/migrate/retire, GDPR, NIS2). `vendor` is the one exception and is a typed attribute.

## Consequences

- Grammar, rules (CAP, IF, OT) and views (ISA-95 layered landscape, capability heatmap) cover these
  concepts.
- Typing portfolio attributes later must keep existing `properties` working (migration warning, not
  an error).

## Alternatives considered

- Making portfolio and compliance first-class now: valuable for Management, but it pulls the
  product towards a full enterprise-architecture tool before the core works.

## Update 2026-11-14 (well-known property keys)

Update 2026-11-14 ("build the missing pieces", after the competitor
analysis ranked lifecycle, owners and cost as needed before the first public release).

Portfolio data stays `properties`: no grammar change, every existing workspace stays valid. A
documented set of **well-known property keys** is typed by convention instead:
`lifecycle`, `lifecycle_until`, `criticality`, `hosting`, `business_owner`, `it_owner`,
`vendor_support_until`, `contract_end`, `notice_period_months`, `cost_per_year`, `users` and
`disposition`. [Spec §5](../reference/language-specification.md#5-common-attributes) lists what each holds and on which
element kinds it is well-known.

- **One table.** `WELL_KNOWN_PROPERTIES` in `packages/model` names the keys, their types, values
  and aliases. The validation (`dsl`), the labels (`enums:wellKnownProperty` and one `enums` set
  per value key in `packages/i18n`), the spreadsheet import, the element panel, the Architektur
  overview and the landscape filters read it; nothing else knows the keys.
- **Checked, never refused.** A malformed date or number is C4V-VAL-005, a value outside a key's
  values C4V-VAL-006, both warnings: the migration warning this ADR's consequences asked for.
  The value is kept as written. The German words of `criticality` (`niedrig`, `mittel`, `hoch`,
  `kritisch`) are aliases, so the reference workspace stays valid.
- **A company's own words win.** A `propertyScale` declared for a well-known key replaces the
  built-in values of that key: its values are checked (C4V-VAL-003) and shown as written.
- **No clock in the pipeline.** A compile reports what the files say (C4V-VAL-007: a system
  marked `end_of_life` that steps of processes in use still name). The two findings that depend on the day
  (C4V-VAL-008 vendor support ended, C4V-VAL-009 the last day to give notice near or past,
  [Update 2026-12-30](#update-2026-12-30-use-by-archived-processes-and-the-notice-period)) are
  computed by `portfolioDateFindings(model, today)` for a date the caller passes in: the CLI's
  `validate --today` (default: the current date) and the web app (the viewer's current day, on
  the element panel and the Architektur overview). They are not part of the cached compile, the
  diagnostics list, its counts or the "no new errors" gate, so those stay a function of the
  commit alone (core invariant 2).
- **Currency.** `cost_per_year` is a plain number in the workspace's currency: `c4visual.json`
  gets an optional `currency` (ISO 4217, default EUR), which the compile hands on as
  `CompanyModel.currency`.
- **Writing.** Experts write the keys in the DSL (completion offers the keys and values inside
  `properties`); the spreadsheet import's systems sheet has one column per key
  ([ADR-0032 update](0032-spreadsheet-import.md#update-2026-11-14-well-known-property-columns));
  every channel uses the existing `setProperty` operation. The guided form „Beschreibung
  korrigieren“ is not extended.
- **Not decided here.** Colouring the landscape by these keys is a separate story. The capability
  heatmap's colour-by options keep the keys with values and leave out the ones that hold a date,
  a number or an owner's name (following the heatmap's legend, which lists a
  handful of values: a value per system gives no legend).

The element kinds per key in spec §5 ("on systems;
where noted also on modules, interfaces, capabilities, assets"): every key is well-known on
systems; contract, support and cost keys also on assets (machines have contracts); `users` and
`disposition` also on modules; `hosting` on systems only.

## Update 2026-11-29 (the org code `code`)

Update 2026-11-29 ("Org dimensions", with [ADR-0042](0042-physical-sources-and-dwh.md) §5): the
key `code` is in `WELL_KNOWN_PROPERTIES`.

A DWH's org dimension (a table that `holds site` or `holds legalEntity`) is keyed by the org
element's **physical code**, the value the source systems store (a plant number, a company
code), not by its DSL id. That code becomes the well-known property **`code`**:

| Key | Holds | Well-known on |
|---|---|---|
| `code` | text: the code under which the source systems store the org element (a Werk's plant number, a legal entity's company code) | site, legalEntity |

- **One table, as above:** the key is a row of `WELL_KNOWN_PROPERTIES` (type `text`, kinds
  `site` and `legalEntity`), with its label in `enums:wellKnownProperty`; spec §5's table
  gains the row. On every other element kind `code` stays a free property, so existing
  workspaces keep their meaning.
- **Checked, never refused:** a text value takes any string, so `code` adds no new diagnostic.
  It is never derived from the id and never guessed.
- **What it is for:** the join itself pairs the fact's column with the org dimension's key
  column (ADR-0042 §5) and reads no value; `code` documents which value of that column stands
  for which Werk or legal entity, for the people and the AI clients that read the model. It is a
  declared code, never a data row (ADR-0040 §9).
- **Writing:** Experts write it in `properties` like every key (completion offers it on sites
  and legal entities); every channel uses the existing `setProperty` operation, which addresses
  the org structure.

Following the rule "Org dimensions" and this ADR's "one
table" rule (a well-known key instead of a new statement, so no grammar change).

## Update 2026-12-06 (lifecycle of a process)

Update 2026-12-06 (the owner's decision on archiving a process, #272, with spec 1.3 of
[ADR-0043](0043-value-streams-and-process-hand-offs.md)): a process the department no longer runs
can be **archived** instead of deleted. It keeps its files and history, leaves the everyday views
and can be restored. The form is this ADR's "one table" rule again, not a new statement:

| Key | Holds | Well-known on |
|---|---|---|
| `lifecycle` | `planned`, `active`, `phase_out` or `end_of_life` | … as above, and process |
| `lifecycle_until` | date: the planned end of the current phase | … as above, and process |

- **One table, as above:** `process` joins the kinds of both rows of `WELL_KNOWN_PROPERTIES`;
  spec §5's table names it. The values, their labels and their check (C4V-VAL-005, C4V-VAL-006)
  are the systems'. `planned`, `active` and `phase_out` mean on a process what they mean on a
  system and change no view.
- **`end_of_life` is archived.** `isArchivedProcess` and `activeProcesses` in `packages/model`
  are the one test. An archived process leaves the process list, the process map, „Vorher /
  Nachher“ of other processes, the hand-offs (it is placed nowhere and relates to no process),
  the value-stream findings (C4V-VS-002 to -007), Medienbrüche (C4V-PR-003), the step × system
  matrix and the use of systems
  ([Update 2026-12-30](#update-2026-12-30-use-by-archived-processes-and-the-notice-period)). It stays in search, the editor, its own page and the diff. A workspace that declares
  its own `propertyScale lifecycle` archives what is written exactly `end_of_life`.
- **A reference to it** from an active process's `triggers` is the new finding C4V-VS-009
  (warning): the hand-off ends at an archived process. `notTriggers` naming one is no finding.
- **No keyword, no reserved word.** The grammar is unchanged and the reserved-word list stays at
  57 (ADR-0040). A workspace whose process already wrote a `lifecycle` (a free property until
  now) is checked like a system's from spec 1.3 on, and one written `end_of_life` archives its
  process; the spec's 1.3 version note names this.
- **Deleting stays a separate decision** (#264): archiving keeps the declaration and its
  history, deleting removes them.

## Update 2026-12-12 (review status of a process)

Update 2026-12-12 (story #402, spec 1.3): a process gets a **review status**, how far its
modelling has got, independent of its `lifecycle` (whether it runs). Teams had renamed processes
(„… (Entwurf)“) to mark them as ready. Again this ADR's "one table" rule, not a new statement:

| Key | Holds | Well-known on |
|---|---|---|
| `review_status` | `draft` (Entwurf), `in_review` (In Abstimmung), `approved` (Abgestimmt) or `rework` (Überarbeitung nötig) | process |

- **One table:** a new row of `WELL_KNOWN_PROPERTIES`, on processes only; spec §5's table names
  it. A value outside the four is C4V-VAL-006 (warning), as for `lifecycle`; a `propertyScale
  review_status` replaces the built-in check as for every well-known key. `processReviewStatus`
  and `isApprovedProcess` in `packages/model` are the one reading.
- **No status is no status:** a process without the key is „ohne Status“, never treated as
  approved. The status changes no view's content and no finding; the process map can colour by it
  ([ADR-0039](0039-colour-profiles-are-app-settings.md)).
- **Who approved and when** are no model fields: the audit log and the git history answer it
  (the process page's „Statusverlauf“, [ADR-0046](0046-keyusers-commit-process-review-status.md)).
- **No keyword, no reserved word:** the grammar is unchanged, the reserved-word list stays at 57.
  A process `review_status` written before as a free property is checked from spec 1.3 on.
- **Writing:** the department operation `setProcessReviewStatus`
  ([ADR-0022](0022-semantic-edit-operations.md#update-2026-12-12-the-review-status-of-a-process)),
  committed directly by Experts, admins and the department's KeyUsers (ADR-0046).

## Update 2026-12-28 (who answers for a process)

This extends the decision (story #727). `business_owner` is well-known on processes as well: the role or function that answers for the process. The
maturity score has counted it since #396, but only the editor could set it.

- **Text, never checked.** What a workspace has written there already stays valid whatever it says: no new finding, no new meaning, and the score
  stays as it was. A company's own `propertyScale business_owner` counts as before. So the language gets no new minor version.
- **A role or function, no person.** The form asks for it and says why: a name would stay in the git history. Nothing checks it, because a
  program cannot tell a function from a name.
- **Writing:** `setProperty` of a process, with this one key
  ([ADR-0022](0022-semantic-edit-operations.md#update-2026-12-28-who-answers-for-a-process)).

## Update 2026-12-30 (use by archived processes, and the notice period)

This corrects two rules of the model check within the decision (stories #784 and #851). No key, no code and no severity changes; all findings here are infos and
block nothing.

- **An archived process is no use of a system.** Its steps counted until 0.6.3 for C4V-VAL-007, C4V-VAL-008 and C4V-SYS-002, and in „Was hängt an diesem System?“,
  although the update of 2026-12-06 had taken archived processes out of the other views and findings. A system that only archived processes name now gets C4V-SYS-002: it may be
  ready to be switched off. The places that list the users of a system go on naming these processes and say that they are archived.
- **C4V-VAL-009 comes 90 days before the last day to give notice** and stays until the contract ends. Until 0.6.3 it appeared on that very day, when it was too late to
  ask anybody. 90 days are enough to ask the departments and to get another offer. A setting for it can follow when somebody asks for one.
- **The last day** is `contract_end` minus `notice_period_months`; for a contract that ends with its month it is the last day of a month, too (30 June and three months:
  31 March). The text names it and says whether it has passed. What the contract says decides.
