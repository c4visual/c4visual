# ADR-0005: Stammdaten as objects with attribute groups

- **Status:** Accepted; amended by [ADR-0040](0040-business-data-model.md) (fields keyed per
  object, in groups and in transaction data)
- **Date:** 2026-11-04
- **Updated:** 2026-11-28: amendment note, see [below](#amendment-2026-11-28--fields-adr-0040).

## Context

In manufacturing, one master-data object often has several source systems. PLM leads the
engineering data of the Materialstamm, the ERP leads planning and purchasing data, and the CRM leads
customer contact data. "Who leads what" (Datenhoheit) is the key question, while field-level
modeling would be MDM-scale effort.

## Decision

- `masterData` objects consist of **attribute groups** (`group`). Each group has **exactly one**
  `leading` system (error otherwise), `maintainedBy` departments and optional `consumers`.
- Objects without groups use object-level statements as one implicit group.
- `consumers` exist at object level (consumes some group) and group level (consumes this group); the
  validator checks that an interface carries the data to each consumer.
- `attributes` is an informal field list for documentation and search.
- **Transaction data** (Bewegungsdaten) is a separate concept, `transactionData`, with an `origin`
  system. Interfaces carry it; process steps read and write it.
- Field-level modeling can be added later as a `field` statement inside groups without breaking
  existing files.

## Amendment 2026-11-28 — fields (ADR-0040)

[ADR-0040](0040-business-data-model.md) adds the field level this decision left for later, and
amends it where the field level differs from "a `field` statement inside groups":

- A `field` sits inside a group, in an object without groups (the implicit group) or in
  **transaction data**; an object-level field beside explicit groups is an error (C4V-MD-006).
- Fields are **keyed per object**, `field:<object>.<field>`, unique across the object's groups:
  the group is the field's containment and its leading-system context, not part of its key, so a
  field keeps its key when it moves group or the object gets groups (invariant 3).
- A field is no data element: `carries`, `reads` and `writes` keep referencing objects and
  groups, and the leading system stays per group (exactly one, invariant 6).
- `attributes` stays the informal list; existing files keep compiling unchanged (ADR-0040's soft
  keywords).

## Consequences

- Enables the Stammdaten map, the Datenhoheitsmatrix and conflict rules C4V-MD-001…005.
- Interfaces and process steps can reference whole objects or single groups.

## Alternatives considered

- **Object level only:** simpler, but can't express split ownership, the most common real-world case.
- **Field level:** valuable for interface specs, but a huge modeling effort for SMEs.
