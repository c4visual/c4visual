# ADR-0007: Editing: DSL for Experts, guided forms + proposals for KeyUsers

- **Status:** Accepted; extended by [ADR-0021](0021-one-write-path.md) (Experts write `main` and
  scenarios directly through the editor, forms, the modeler, uploads and git push, one commit per
  save, the "no new errors" gate; AI and MCP always propose) and
  [ADR-0022](0022-semantic-edit-operations.md) (forms express semantic edit operations); review
  and merge of proposals extended by [ADR-0023](0023-change-proposal-workflow.md); extended by
  [ADR-0025](0025-bpmn-modeler-saves.md) (`.bpmn` files saved by the modeler are re-serialised,
  not text-edited)
- **Date:** 2026-11-04

## Context

Experts (IT/architects) are happy to write DSL. KeyUsers (department process owners) don't write
code but know their department best. Management mostly reads. Edits must not destroy the
formatting and comments of hand-written files.

## Decision

- **Experts** edit DSL in VS Code (extension) or in the browser's Monaco editor with the Langium
  language server and live preview.
- **KeyUsers** use **guided forms** for their own department: add a system they use, fix a
  description, link a BPMN task. Forms express semantic operations; `packages/dsl` turns them into
  **minimal text edits** against the concrete syntax tree (formatting and comments preserved).
  KeyUser changes are saved as **change proposals** (`proposal/*` branches) that an Expert reviews
  (semantic diff + comments) and merges.
- **Management** reads and comments.
- Experts can also upload files.

## Consequences

- `packages/dsl` needs an edit API with round-trip tests: apply an edit, re-parse, compare the model,
  and leave untouched text byte-identical.
- The proposal workflow (branches, review, merge, conflicts) is core work.
- Whole-file regeneration or pretty-printing is forbidden for UI edits.

## Alternatives considered

- **Code editors only:** less UI work, but KeyUsers depend on Experts for every change.
- **Read-only web UI:** simplest, weakest adoption.
- **Full visual editing** (drag-and-drop canvas writing back to DSL): highest potential, by far the
  most work and the hardest part to get right. Can build on the edit API later.
