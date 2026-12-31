# @c4visual/bpmn

Reads BPMN 2.0 XML for linking and analysis (parse, step order, flow graph, link checks C4V-PR-001,
-002, -004, -007, coverage, structural diff) and generates new interview diagrams from the
supported structured description. Rendering and editing happen in `diagram-ui`
(bpmn-js). It never writes or reserializes imported files and is isomorphic (no Node APIs, no IO).

## Rules

- **Imported files stay read-only here.** `generateBpmn` writes only new structured drafts, never
  accepts or reserializes imported XML; the parser has no `toXML` API (the generator uses its own
  plain-BPMN serializer). Modeler saves of existing files must keep unknown extension elements and
  attributes ([ADR-0025](../../docs/adr/0025-bpmn-modeler-saves.md): ids, names, lanes, flows, DI,
  vendor extensions with their namespaces kept; XML comments, formatting, attribute order and
  attributes equal to their BPMN default may drop); `test/roundtrip.test.ts` enforces it.
- No custom extension attributes are required or assumed
  ([ADR-0006](../../docs/adr/0006-bpmn-files-and-bpmn-js.md)); vendor extensions are opaque.
- Accept real-world ids: Signavio `sid-…`, Camunda/bpmn.io `Activity_…`, Bizagi GUIDs.
- XML parsing must not resolve external entities: `<!DOCTYPE` before the first tag is refused
  (`reason: "doctype"`) before parsing, and saxen never expands entities; `test/xxe.test.ts` tests
  both layers. The scans before parsing delimit markup as saxen does (notes/behavior.md).
- Output is plain, sorted data (records by id, code-unit order via `compare.ts`) typed with
  `packages/model` types; absent values are omitted.
- `parseBpmn` never throws; its `warnings`/`message` are English parser text, not user-facing, and
  `message` stays out of diagnostic params (the `reason` enum is labelled via
  `enums:bpmnParseError.<reason>`).
- `stepOrder` is the display order only (journey numbering, task lists, the `linkStep` hint, the
  writers of a step no start event reaches); whether a writer reaches a step is `flowGraph`'s part
  ([ADR-0030](../../docs/adr/0030-handovers-follow-sequence-flow-reachability.md)). `flowGraph`
  never reads DI, so moving shapes never changes it; message flows never affect `stepOrder`.
- Link events (`connectLinks` in `link-events.ts`) are shared by `stepOrder` and `flowGraph` and never
  cross a pool or sub-process border.
- Diagnostic params follow `packages/i18n` `diagnostic-params.ts` (`process`, `file`, `bpmnId`,
  PR-004 `unmapped`/`total`); PR-001/004/007 point at the process id, PR-002 at the step or lane id.
- Link rules: one module per code in `src/rules/`, shaped `{ code, severity, check(context) }` like
  the model rules; diagnostics sorted with `compareDiagnostics`.
- Everything public is exported from `src/index.ts`; `test/index.test.ts` pins the runtime
  exports. Generator layout helpers stay internal.
- `generateBpmn` is synchronous and pure: same input arrays give the same bytes, no
  clock/randomness/IO/dependencies, no partial XML on refusal, every authored attribute
  XML-escaped, supplied IDs never changed; task links, open points and extension attributes stay
  out of BPMN. Real browser modeler/visual proof is recorded with the story before completion.
- Tests: fixtures in `test/fixtures/*.bpmn`, read with `import.meta.glob` (`?raw`), no Node APIs.
  The order-to-cash fixture is a byte copy of the example (`fixtures.test.ts` fails on drift). A
  new fixture joins the round trip automatically: update the pinned fixture list in
  `test/roundtrip.test.ts`. The round-trip test types `toXML` locally (no module augmentation), so
  `src` still cannot call it.
- The Muster order-to-cash example may get only narrow DI repairs (logical model, ids,
  names, membership, systems and step order unchanged); XML geometry is not browser proof.

## Map

```
src/
  index.ts           public exports
  bpmn-moddle.d.ts   declaration for bpmn-moddle's main export (it ships none)
  types.ts           BpmnDocument and the parse result
  parse.ts           parseBpmn, parseBpmnFiles, bpmnFilePaths, DOCTYPE guard
  order.ts           stepOrder
  exchange-names.ts  exchangeNames: other words for the names of a drawing (#1027)
  flow.ts            flowGraph (successors, pools, unreached; ADR-0030)
  link-events.ts     connectLinks: throwing → catching link events of one name and process level
  branches.ts        processBranches: the ways a process can take, and the nodes only one leads to (#578)
  coverage.ts        processCoverage
  rules/             BpmnLinkRule and one module per code (PR-001, -002, -004, -007)
  unknown-link-ids.ts unknownLinkIds (used by PR-002 and the step-linking panel)
  links.ts           checkBpmnLinks, bpmnLinkRules
  diff.ts            diffBpmn and its result types
  compare.ts         code-unit string order
  generate.ts        new-diagram validation, collision-safe IDs, plain XML/DI serializer
  generate-layout.ts internal deterministic lane/column/branch layout
test/                fixtures/, helpers.ts (bpmnXml, shape, process, modelOf), xml-scan.ts
```

## Notes

- [Owns](notes/owns.md): read before changing what the package is responsible for (parsing, step
  order, flow graph, link checks, coverage, diff).
- [Rules](notes/rules.md): read before changing anything that writes, parses or reserializes BPMN
  (read-only imports, ADR-0025 save contract, extensions, ids, entities).
- [Public API](notes/public-api.md): read before changing `generateBpmn` (its layout), `parseBpmn`,
  `BpmnDocument`, `stepOrder`, `flowGraph`, `processCoverage`, `unknownLinkIds`, `diffBpmn` or
  `checkBpmnLinks`.
- [Behavior](notes/behavior.md): read before changing the DOCTYPE guard, PR-007 parse failures,
  step-order tie-breaks, pool order, coverage task types, PR-002 or diagnostic params.
- [Layout](notes/layout.md): read before adding, moving or splitting a source file.
- [Tests](notes/tests.md): read before adding a fixture or changing the round-trip guard, the
  generator guard or the generated-BPMN E2E spec.
- [Reference drawing readability](notes/reference-drawing-readability.md): read before
  changing the Muster order-to-cash DI or `example-readability.test.ts`.
