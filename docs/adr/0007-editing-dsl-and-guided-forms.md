# ADR-0007: Editing: DSL for Experts, guided forms + proposals for KeyUsers

- **Status:** Accepted; extended by [ADR-0021](0021-one-write-path.md) (Experts write `main` and
  scenarios directly through the editor, forms, the modeler, uploads and git push, one commit per
  save, the "no new errors" gate; AI and MCP always propose) and
  [ADR-0022](0022-semantic-edit-operations.md) (forms express semantic edit operations); review
  and merge of proposals extended by [ADR-0023](0023-change-proposal-workflow.md); extended by
  [ADR-0025](0025-bpmn-modeler-saves.md) (`.bpmn` files saved by the modeler are re-serialised,
  not text-edited); amended by [ADR-0046](0046-keyusers-commit-process-review-status.md)
  (2026-12-12, #402: the first direct-commit exception, a KeyUser commits the review status of
  the own department's processes without a proposal) and by
  [ADR-0051](0051-departments-approve-their-own-documents.md) (2026-12-27, #569: a KeyUser merges a proposal
  that changes nothing but documents of the own department)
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
  (semantic diff + comments) and merges. One that changes nothing but documents of a department its KeyUsers
  merge as well ([Update 2026-12-27](#update-2026-12-27-569-a-department-approves-its-own-documents)).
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

## Update 2026-12-12 (#402): the review status is committed directly

KeyUser changes stay change proposals, with one exception decided by the owner on 2026-12-12:
the review status of a process of the KeyUser's own department (`review_status`, one closed-list
property) is committed directly, logged and shown in the process's „Statusverlauf“
([ADR-0046](0046-keyusers-commit-process-review-status.md)). A save that combines it with any
other edit stays a proposal. ADR-0026 and ADR-0041 widen what a KeyUser may *propose*; ADR-0046 is
the only change a KeyUser *commits*.

## Update 2026-12-27 (#569): a department approves its own documents

A KeyUser merges, declines and asks back on a proposal that changes nothing but documents of the own department, whoever
wrote it ([ADR-0051](0051-departments-approve-their-own-documents.md)). The server decides that from the merge result.
Every other proposal stays with the Experts. Before, only Experts and admins did so for any proposal.
