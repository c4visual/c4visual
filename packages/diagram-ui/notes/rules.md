# Rules

- Presentation only: no data fetching and no business rules. Props in, events out.
- Style with Tailwind classes and the design tokens (CSS variables) of `src/theme/tokens.css`.
  Light and dark themes must both work; no hard-coded colors.
- **The bpmn.io watermark must remain visible** (bpmn.io license,
  [ADR-0014](../../../docs/adr/0014-mit-license-dependency-policy.md)).
- Accessibility: focusable nodes, aria labels from element names; never use color alone (use
  patterns or labels in heatmaps and status markers).
- Performance: memoized node components; target smooth interaction with ≥ 500 nodes.
- All UI text via `packages/i18n`.
- **Modeler saves follow [ADR-0025](../../../docs/adr/0025-bpmn-modeler-saves.md):** the `.bpmn` is
  serialised with `saveXML({ format: true })` and `exporter="C4visual"` only when the drawing
  changed; ids are never editable and the replace menu keeps them; default bpmn-js modules only
  (plus the `translate` service with our texts, which changes no save), so a save adds no
  namespace.
