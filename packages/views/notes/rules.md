# Rules

- Isomorphic: no Node or DOM APIs and no IO in `src` (the tsconfig has no DOM or Node types).
  Runs in Node and Web Workers.
- **Deterministic:** sort every output by id or key (`compareStrings`, never `localeCompare`); no
  `Date.now()`, randomness or environment-dependent options. Same input → deep-equal graph and
  positions. Aim for stability: a small model change should give a small layout change.
- Views are derived ([ADR-0015](../../../docs/adr/0015-derived-views.md)); there are no view
  definitions in the DSL.
- Use the analyses and rules from `model` (journey, lineage, coverage, OT boundary) through their
  results (and the diagnostics); don't recompute them. Reading a field (`local`, `protocol`,
  `leading`, `properties`) is fine.
- Semantics only: never put a color, CSS class or token name into a graph.
- Labels are element names from the model, plus i18n keys for generated labels. No hard-coded
  text. A new generated label needs its key in `packages/i18n` (de + en) in the same change.
