# ADR-0015: Views are derived from the model

- **Status:** Accepted
- **Date:** 2026-11-04

## Context

In Structurizr, views (`systemContext`, `container`, …) are declared in the DSL and their layouts
are stored in the workspace. Our users (KeyUsers, Management) should never maintain diagrams, and the
four first-release views (landscape, process journey, Stammdaten map, capability heatmap) follow
directly from the model.

## Decision

- In v0, **all views are derived**: `packages/views` computes a `ViewGraph` from the compiled model
  and a `ViewRequest { type, focus, audience, filters }`. The DSL has no `views` block.
- Layouts are **computed by elkjs**, deterministically (sorted inputs, fixed options), so the same
  model always gives the same picture.
- **Curated views** (saved filters and pinned positions, e.g. for a design deck) are deferred. When
  they come, they will be stored as files in the company repo (versioned with the model), never only
  in the database.

## Consequences

- No view maintenance for anyone; every new element appears automatically in the right views.
- Less layout control at first. Layout quality and stability (small model change → small picture
  change) become important engineering goals.

## Alternatives considered

- **Structurizr-style declared views:** full control, but continuous maintenance that our audiences
  won't do.
- **Layouts stored in the database:** convenient, but violates "git is the source of truth"
  (root CLAUDE.md, invariant 1).
