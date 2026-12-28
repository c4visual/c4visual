# Layout

```
src/
  bpmn-moddle.d.ts   declaration for bpmn-moddle's main export (it ships none); referenced from parse.ts
  types.ts           BpmnDocument and the parse result
  parse.ts           parseBpmn, parseBpmnFiles, bpmnFilePaths, DOCTYPE guard
  order.ts           stepOrder
  flow.ts            flowGraph (successors, pools, unreached; ADR-0030)
  link-events.ts     connectLinks: throwing → catching link events of one name and process level
  branches.ts        processBranches (which nodes stand on which branch, #578)
  coverage.ts        processCoverage
  rules/             rule.ts (BpmnLinkRule), pr-001.ts, pr-002.ts, pr-004.ts, pr-007.ts
  unknown-link-ids.ts unknownLinkIds (step and lane ids missing from a file; used by PR-002)
  links.ts           checkBpmnLinks, bpmnLinkRules
  diff.ts            diffBpmn and its result types
  compare.ts         code-unit string order
  generate.ts        new-diagram validation, collision-safe IDs and plain XML/DI serializer
  generate-layout.ts internal deterministic lane/column/branch layout (no imported-file writer)
```
