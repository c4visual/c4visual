# ADR-0003: Catalog + department files with local elements

- **Status:** Accepted; amended by [ADR-0040](0040-business-data-model.md) (the namespaces
  `field`, `measure` and `report`; department files also declare measures and reports) and
  [ADR-0042](0042-physical-sources-and-dwh.md) (the namespace `schema`, catalog only) and
  [ADR-0043](0043-value-streams-and-process-hand-offs.md) (the namespaces `valueStream` and
  `stage`, catalog only)
- **Date:** 2026-11-04
- **Updated:** 2026-11-28: amendment note, see [below](#amendment-2026-11-28--the-business-data-model-adr-0040).
- **Updated:** 2026-11-29: amendment note for the physical layer, see
  [below](#amendment-2026-11-29--physical-sources-and-the-dwh-adr-0042).
- **Updated:** 2026-12-05: amendment note for value streams, see
  [below](#amendment-2026-12-05--value-streams-adr-0043).

## Context

Departments describe overlapping parts of the company: Einkauf and Produktion both use the ERP and
the Materialstamm. The merged company model needs one identity per shared element. SMEs also have
plenty of shadow IT (Excel lists, Access databases) that departments know about and IT doesn't.

## Decision

- **Workspace layout:** `catalog/**` (owned by IT/Experts) declares shared elements: company,
  sites, actors, systems, Stammdaten, transaction data, interfaces, capabilities, OT.
  `departments/<id>/**` (owned by that department) declares the department, its roles, usage,
  processes and `local` elements.
- Departments **reference catalog ids**. Unknown elements are declared as **`local`**: they are
  department-scoped (`einkauf.lieferantenbewertung`), flagged for review (C4V-LOC-001) and later
  **promoted** to the catalog or **mapped** to an existing element via code actions.
- **Typed namespaces:** ids are unique per namespace (org, element, data, interface, capability,
  process, role). Bare references in a department file resolve department-local first, then
  globally.
- The merge is a **deterministic union** with provenance. Duplicate declarations are errors; there is
  no fuzzy matching in the core (name-similarity hints only, C4V-LOC-002).
- Ownership, and therefore KeyUser permissions, follows the **folder**.

## Amendment 2026-11-28 — the business data model (ADR-0040)

[ADR-0040](0040-business-data-model.md) amends this decision in two points; everything else
stands:

- **Typed namespaces:** besides org, element, data, interface, capability, process and role there
  are `field` (`field:<object>.<field>`, keyed per object across its groups), `measure` and
  `report` (global ids, `measure:nettoumsatz`).
- **Department files** also declare the department's **measures** (Kennzahlen) and **reports**
  (Berichte), inside the department block. Like processes, their ids are
  global, not department-scoped; their owner is the block's department; they are never `local`
  and never declared in the catalog. Ownership keeps following the folder.

## Amendment 2026-11-29 — physical sources and the DWH (ADR-0042)

[ADR-0042](0042-physical-sources-and-dwh.md) amends this decision in one point; everything
else stands.

- **Typed namespaces:** besides org, element, data, interface, capability, process, role,
  `field`, `measure` and `report` there is `schema`: one namespace for a physical schema, its
  tables and their columns, keyed by id paths (`schema:<schema id>`,
  `schema:<schema id>.<table id>`, `schema:<schema id>.<table id>.<column id>`). A schema id is
  unique in the namespace (C4V-ID-001); the keys stay stable under a physical rename, which edits
  only the quoted name.
- **Catalog only:** a `schema` block is declared in `catalog/` only, one block per physical
  schema and no contributions from other files. It is **never declared in a department file and
  never `local`**: a department's shadow IT stays a `local` system, and its tables are not
  modelled (`local schema` is a non-goal). A schema block in a department file or marked
  `local` is refused with a diagnostic of the existing placement rules. Ownership keeps
  following the folder, so only Experts and admins write schemas, tables and columns
  ([ADR-0022, Update 2026-11-29](0022-semantic-edit-operations.md#update-2026-11-29-schema-operations)).

Following ADR-0042 §1 ("Placement") and the rule "IT only".

## Amendment 2026-12-05 — value streams (ADR-0043)

[ADR-0043](0043-value-streams-and-process-hand-offs.md) amends this decision in one point;
everything else stands.

- **Typed namespaces:** two more, `valueStream` (`valueStream:<id>`) and `stage`, a value
  stream's stages keyed by their stream (`stage:<stream>.<stage>`).
- **Catalog only:** a `valueStream` block is declared in `catalog/` only, never in a department
  file (C4V-FILE-002) and never `local`; Experts and admins maintain it. A department places its
  own processes on its stages (`stage`) and names their follow-ups (`triggers`, `notTriggers`)
  in its own folder: a read-only reference to the catalog and to other departments' processes,
  so the folder rule needs no exception.

Following ADR-0043 §1 and §8.

## Consequences

- Predictable merges and simple, path-based permissions.
- Shadow IT becomes visible instead of being blocked.
- Needs a review queue UI and promote/map code actions.
- IT must maintain the catalog; departments can't change shared elements directly.

## Alternatives considered

- **Strict catalog:** unknown references are errors. Consistent, but departments stay blocked and
  shadow IT stays invisible.
- **Decentralized + reconciliation:** every department declares everything and a matcher plus UI
  resolves duplicates. Flexible, but the results depend on heuristics and stored decisions.
