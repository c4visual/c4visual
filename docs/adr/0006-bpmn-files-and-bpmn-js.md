# ADR-0006: BPMN 2.0 files + bpmn-js, links in the DSL

- **Status:** Accepted; extended by [ADR-0025](0025-bpmn-modeler-saves.md) (what a modeler save
  keeps and changes in a `.bpmn` file)
- **Date:** 2026-11-04

## Context

Processes must be shown as BPMN and linked to systems, interfaces and data, so we can derive
which systems a process touches and where Medienbrüche occur. Companies may already have BPMN from
Signavio, ADONIS, Bizagi or Camunda Modeler; KeyUsers should also be able to edit processes in the
browser.

## Decision

- Processes are **standard BPMN 2.0 XML files** (with DI) in the department folder, versioned with
  the DSL.
- They are rendered with **bpmn-js**: a viewer with overlays, and a modeler with a step-linking side
  panel.
- **Semantics live in the DSL:** `process … { bpmn "…"; lane <id> {…}; step <id> {…} }`
  references BPMN element ids. BPMN files need no custom extension attributes, so they round-trip
  through external tools that keep element ids stable.
- Processes without BPMN are allowed: steps are then declared in order in the DSL.
- BPMN is parsed with bpmn-moddle (isomorphic) for validation, step order and coverage.

## Consequences

- Real BPMN and compatibility with existing tools; KeyUsers can draw processes.
- Deleted or renamed BPMN ids surface as C4V-PR-002 with quick fixes.
- Two files per linked process (BPMN + DSL); the modeler keeps them in sync through the DSL
  edit API.
- bpmn-js license: the bpmn.io watermark must remain visible.

## Alternatives considered

- **Import and view only:** least effort, but every change needs an external tool.
- **Text-first process DSL with generated BPMN:** consistent and diff-friendly, but limited BPMN
  features and auto-layout quality, and no import of existing BPMN.
