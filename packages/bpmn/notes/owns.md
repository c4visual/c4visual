# Owns

- **Parsing** with `bpmn-moddle` (isomorphic): flow nodes (id, type, name, lane), sequence flows,
  message flows, lanes, participants, DI bounds.
- **Step order:** deterministic traversal from start events along sequence flows. Tie-break by DI
  x-position, then id; loops are visited once
  ([spec §13](../../../docs/reference/language-specification.md#13-processes-and-bpmn-linking)). It is the display order
  (journey numbering, task lists, the `linkStep` hint) and decides which writers come before a
  reading step; whether a writer reaches the step is the flow graph's part
  ([ADR-0030](../../../docs/adr/0030-handovers-follow-sequence-flow-reachability.md)).
- **Flow graph** (`flowGraph`): each flow node's successors, the pools and the nodes no start
  event reaches. Handovers, C4V-PR-003 and C4V-PR-005 follow it (spec §13 Reachability, ADR-0030);
  it never reads DI.
- **Link checks:** C4V-PR-001 (file missing), C4V-PR-002 (unknown step/lane id), C4V-PR-004
  (coverage below 100 %), C4V-PR-007 (file present but unreadable), and C4V-DOC-004 (a document describes a
  step that is neither declared nor drawn).
- **Coverage stats** per process: mapped tasks / total tasks.
- **Structural diff** of two parsed documents (`diffBpmn`), for the save dialog and proposal
  reviews ([ADR-0025](../../../docs/adr/0025-bpmn-modeler-saves.md)).
