# ADR-0012: Modern, audience-adaptive UI

- **Status:** Accepted
- **Date:** 2026-11-04

## Context

Structurizr's web UI feels old-fashioned. Our audiences differ: Management wants calm,
presentation-ready pictures; KeyUsers want their department; Experts want density and precision.

## Decision

- **shadcn/ui + Tailwind CSS 4**: a modern, calm base. shadcn components are copied into
  `apps/web` and owned by us.
- **Design tokens** as CSS variables: light/dark themes and **company branding** (logo, primary
  color).
- **Audience-adaptive layouts:** Management and KeyUser modes are calm, with large canvases, few
  controls and a presentation mode. Expert mode adds a tree navigator, an inspector panel and a
  DSL/diagnostics panel next to the diagram.
- **Navigation:** Ctrl+K command palette, semantic zoom with animated drill-down between levels,
  deep links that include the ref.
- **Accessibility target:** WCAG 2.2 AA. Keyboard navigation in diagrams; color is never the only
  carrier of meaning (heatmaps use patterns and labels).

## Consequences

- One component system for all modes; modes differ in layout presets and visible detail.
- The diagram styling (React Flow nodes, bpmn-js overlays) uses the same tokens.

## Alternatives considered

- **Microsoft Fluent 2** (M365 look): familiar, but less distinctive and harder to brand.
- **Dense pro-tool layout everywhere:** great for Experts, heavy for Management and KeyUsers.
