# Tests

`test/step-order-scaling.test.ts` holds `stepOrder` to the plain quadratic walk it replaced
(`test/step-order-reference.ts`) on random graphs and counts its work on large ones: a rule change of
the order changes both.

Fixtures in `test/fixtures/*.bpmn`: the example's order-to-cash (a copy; `fixtures.test.ts` fails
when it drifts from `examples/`), a Signavio-style export (`sid-…`, nested lanes, vendor
metadata), gateways with a boundary event and a loop, a collaboration with three pools and
sub-processes, two pools joined by message flows node to node and on both pools' borders
(`two-pools-message-flows.bpmn`), a file without DI (Bizagi-style GUIDs) and a Camunda Modeler save with bpmn-js
colours (`bioc:`/`color:` on shapes, edges and labels) and Camunda extension elements
(`camunda:properties`, `camunda:inputOutput`, an execution listener) whose namespaces it already
declares. Small cases are inline XML built with
`bpmnXml`/`shape` from `test/helpers.ts`; `process(...)`/`modelOf(...)` build model processes
without the DSL. `test/diff.test.ts` diffs inline documents (plus the order-to-cash fixture
against itself). Fixtures are read with `import.meta.glob` (`?raw`), no Node APIs.

**Round-trip guard** (`test/roundtrip.test.ts`): every fixture goes through bpmn-moddle
`fromXML` → `toXML({ format: true })`, as a modeler save does (ADR-0025). `parseBpmn` of the
output must deep-equal the original document, `stepOrder` must be equal, every vendor element and
attribute must survive (compared by namespace URI, not prefix) and the output must declare no
namespace the input did not; on the colours/Camunda fixture `bioc`, `color` and `camunda` stay
declared exactly once each (no second prefix for a URI). XML comments, formatting, attribute order and attributes equal to
their BPMN default may change. `test/xml-scan.ts` is the namespace-aware scanner behind it. The
test types `toXML` locally (no module augmentation), so `src` still cannot call it. A new fixture
joins the round trip automatically (update the pinned fixture list in the test).


**Generator guard** (`test/generate.test.ts`): refused unsupported graph has no XML; repeated
input is byte-identical without mutation; authored text is escaped, task/link/open-point metadata
is absent, supplied IDs remain intact despite synthetic/cropped collisions, and declared
lane/branch order wins over lexical IDs. Real parse/order/flowGraph assertions cover nested joins
and separately terminal branches. Public generated-XML waypoints must avoid unrelated node
rectangles, including equal-length crossed-lane branches, nested three-lane assignments and
three branches at both supported levels. Long DE/EN fixtures are exact generator snapshots and
join the unchanged imported-file/modeler-save roundtrip suite.
`test/generate-labels.test.ts` holds every flow clear of every node and answer label (#429): two
reported three- and two-lane cases and 1,500 seeded nested processes from `test/random-process.ts`
(exclusive, parallel and loop blocks, empty branches, 40–65-character answers).

`apps/web/e2e/writes/generated-bpmn.spec.ts` imports those exact fixtures into the real bpmn-js
modeler, checks rendered SVG text against other labels/node shapes and inside its own task,
retains overview/detail screenshots, renames a task and saves a proposal. The saved XML must
preserve lane/flow/node identities and real parser/order/reachability results; main is unchanged,
metadata stays absent and the watermark remains visible/hit-testable. It uses run-unique files
on the disposable E2E stack and cleans them/proposals afterwards; no demo workspace is used.
