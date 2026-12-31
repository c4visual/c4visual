# Public API

Everything is exported from `src/index.ts`; `test/index.test.ts` pins the runtime exports.

- **`generateBpmn(description: ProcessDescription, callActivities?: ReadonlySet<string>):
  BpmnGenerationResult`** (synchronous, pure; the tasks with an id in `callActivities` get the tag
  `bpmn:callActivity`, nothing else differs):
  `{ ok: true, xml }` or `{ ok: false, issues }` from the model's structural validator, with no
  partial XML on refusal. Shape decoding belongs to `api-contract.ProcessDescriptionSchema`;
  workspace reference resolution/authorization lives elsewhere. This creates one collaboration,
  participant/process, lanes, none events, plain tasks, exclusive split/join gateways, parallel
  split/join gateways and loops (an exclusive converging gateway, the repeated part and an
  exclusive diverging gateway whose named repeat flow goes back), plus DI for every
  pool/lane/node/flow. Task links (`system`, data, manual, interfaces) and open points
  remain outside BPMN; there are no extension attributes, BPMN data objects or manual-task
  subtypes. Every authored attribute is XML-escaped. All supplied IDs stay unchanged; a local
  deterministic allocator reserves them before synthetic definitions/collaboration/lane-set/
  diagram/plane/shape/edge/label IDs, including collisions caused by the 100-character crop.
  Given the same input arrays the output bytes match, without clock/randomness/IO/dependencies.
  Lane and branch order remain intentional. Longest-path columns advance left to right; bounded
  structured branch tracks give each lane separate rows, including empty-branch corridors.
  Plain sequences use compact node/label-envelope columns and occupied single-track lane
  space. Diagrams with gateways size each column band by its nodes and labels (with their track
  offsets) and the gap after it by the corridors it needs (#391): 80 units by default, a split's
  40 + 32 per further branch + 20 + 40, an exclusive split's answer label (280) on top, a loop
  split's exit answer (280 + 40) when the exit target is the next column; no fixed column width
  and no row floor beyond the plain one (the tallest node or label sets the cell). Columns and tracks
  follow the forward flows (a loop's repeat flow left out); the repeated part stays on the loop's
  track. The repeat flow leaves the loop split upwards into an empty corridor row just above that
  track (an enclosing loop's above a nested one's), crosses lanes in the gap left of the split's
  column band and enters the loop join from above; its answer label sits under the corridor,
  right of the rising segment, and the loop split's name below the gateway. This keeps small
  generated processes readable at their normal initial fit without changing imported files.
  Labels have explicit room and DI bounds. Vertical split/target approaches use gaps outside the
  complete column bands, accounting for every sibling's width/track offset across lanes; neither
  shorter branches nor crossed lane changes may cut through another task. Layout helpers
  are internal. Real browser modeler/visual proof is recorded with the story before completion.
  Shared diagram-ui labels use geometric precision so Linux Chromium's fit-scale glyph hinting
  cannot widen canvas-measured text past its shape; this rendering fix does not change XML/DI.
- **`parseBpmn(xml) → Promise<BpmnParseResult>`**: `{ ok: true, document, warnings }` or
  `{ ok: false, error: { reason: "doctype" | "invalid" | "notBpmn" | "tooDeep" | "unsupportedElement" | "unsupportedId", message }, warnings }`;
  never throws. `tooDeep`: an element nested more than 100 levels deep (`MAX_ELEMENT_DEPTH`),
  found by a linear scan of the tags before parsing (comments, CDATA, processing instructions,
  declarations and quoted attribute values skipped, each delimited as the parser does,
  notes/behavior.md; an empty element `<x/>` counts as deep as
  `<x></x>`), so every runtime refuses the same files and
  no pass over the tree reaches the call stack. `invalid`: not well-formed XML (also an empty file or one without a root element) or an element id used twice;
  `unsupportedId`: an element id the parser does not read and would drop with its subtree (notes/behavior.md);
  `unsupportedElement`: an element of the BPMN model namespace the parser does not know or does not
  accept at that place and would drop with its subtree, or a tag name that is a valid XML name the
  parser cannot read (notes/behavior.md, with the order of the reasons);
  `notBpmn`: well-formed XML whose root is not BPMN 2.0 `definitions` (moddle-xml's `failed to
  parse document as <…>` after a start tag, pinned in `test/parse.test.ts`). Async only because
  bpmn-moddle is (the work is synchronous). `warnings` and `message` are the parser's English
  text, not user-facing.
- **`BpmnDocument`**: `processes`, `participants`, `lanes`, `flowNodes`, `sequenceFlows`,
  `messageFlows`, each sorted by id, absent values omitted. Flow nodes carry `type` as in bpmn-js (`bpmn:UserTask`),
  `category` (`activity`/`event`/`gateway`/`other`), `task` (counts for coverage), `name`
  (whitespace collapsed), `process`, `subProcess`, innermost `lane` (a sub-process's own lanes
  list its contents; a node none of them lists inherits the sub-process's lane), `attachedTo` (boundary events), `triggeredByEvent: true` (event
  sub-processes), `link` (link events, `BpmnLink { name, end: "throw" | "catch" }`: the name of
  the first `linkEventDefinition`, else the event's own name; a link event without either has
  none) and `bounds` (first diagram showing it).
  Lanes have `parent` (the enclosing lane of a `childLaneSet`; for a sub-process's top lanes the
  lane of the sub-process) and their own sorted `flowNodes`; participants have `process` unless they
  are black-box pools. Message flows (`BpmnMessageFlow`: `id`, `name`, `source`, `target`) come
  from every collaboration; each end is a flow node or a participant id as written.
- **`parseBpmnFiles(files, paths) → Promise<BpmnFiles>`**: parses the given paths of a `FileSet`;
  paths not in it are left out (= missing for PR-001). **`bpmnFilePaths(model)`**: the sorted
  `bpmnFile` paths of all processes. The engine does
  `checkBpmnLinks(model, await parseBpmnFiles(files, bpmnFilePaths(model)))`.
- **`stepOrder(document, processId?) → readonly string[]`**: every flow node id exactly once. The
  display order: the journey numbers its steps in it; the journey/Medienbruch analysis looks for
  writers in it only for a step no start event reaches (filter it to the mapped steps).
- **`flowGraph(document) → StepFlow`** (type from `model`; all pools): `successors` per flow node
  (sorted ids; nodes without an edge have no entry), `pools` (the BPMN process of every node) and
  `unreached` (sorted). The edges: sequence flows (loop flows included), an activity to its
  boundary events, a throwing link event to every catching link event of the same link name in
  its process or sub-process (`connectLinks` in `link-events.ts`, shared with `stepOrder`; never
  across a pool or sub-process border), an expanded sub-process to the nodes directly
  inside it that nothing leads to (start events and other nodes without an incoming flow; every
  node directly inside when there are none), every node inside one (at any depth) to its boundary
  events, the nodes where it completes (those directly inside that lead on by no flow, a
  sub-process inside through where that one completes) to its flow targets, and not the
  sub-process itself to them (reaching definitions follow these edges, so none may pass a
  write inside it), and every node of the
  process or sub-process an event sub-process sits in (at any depth, its own contents excepted) to
  the event sub-process, and the message flows between pools: an end on a pool's border (a
  participant with a process) stands for every node of that process, a source on an expanded
  sub-process's border for it and every node inside it; a black-box pool's message flows and a
  message flow inside one process add no edge. No self edges, no edges to unknown ids. Not read:
  the association from a compensation boundary event to its handler, so the handler is a
  fragment (spec §13).
  **Connectors** keep the graph linear in the file, including link names with multiple throws
  and catches. A set that stands for its members is one
  `successors` key that is absent from `pools`. Its id starts with as many `#` as needed to
  distinguish it from every flow node, then its kind and a node or process id. Kinds include
  `link` (from matching throws to matching catches, keyed by the first throw id in sorted order),
  `all` (every node
  inside a sub-process: its children and the `all` of each child sub-process; leads to its
  boundary events, its border's message targets, the event sub-processes around it), `done`
  (where a sub-process completes; a child sub-process relays through its own), `upTo`/`downFrom`
  (several event sub-processes in one place: `upTo` i leads to 0..i, `downFrom` i to i..last, so
  the nodes of event sub-process i reach all others with two edges), `out`/`in` (a pool's
  border). A last pass replaces every connector with at most one edge in or out by its edges
  (never more edges than before), so a diagram without many-to-many sets has none. A connector
  never writes or reads, so paths and reaching definitions are those of the pairwise edges;
  `test/pairwise-flow.ts` keeps the pairwise construction as the oracle (fixtures, a crafted
  document, random documents). `flowGraph` has no recursion and stays linear in the nesting
  depth too (that link-event case aside).
  `unreached`: the nodes no start event at the top level of their process reaches along these
  edges without the message flows (a message flow only adds paths). No DI input, every record in
  id order, so moving shapes never changes it. The engine puts it into `StepSequence.flow`;
  `flowReaches` in `model` is the check over it (the rules run on the serialized sequence, so the
  check lives where they do).
- **`processCoverage(process, document)`**: `{ process, total, mapped, unmapped }`, task ids in
  step order.
- **`unknownLinkIds(process, document) → { steps, lanes }`**: the step and lane ids of a process
  that point at nothing in its parsed file (PR-002), each sorted in code-unit order without
  duplicates. PR-002 reports each declaration of these ids; the step-linking panel uses it to
  mark broken links.
- **`diffBpmn(before, after) → BpmnDiff`**: what a diagram change did, matched by BPMN id (an id
  change is a removal plus an addition). `flowNodes`: `added`/`removed` (the whole `BpmnFlowNode`
  of its side), `renamed` (`BpmnRename`), `retyped` (`BpmnRetype`, bpmn-js type before and after)
  and `moved` (`BpmnLaneMove`: innermost lane before and after; a side outside every lane has no
  `before`/`after`, sub-process contents move with it). `lanes`: `added`, `removed`, `renamed`.
  `sequenceFlows`: `added`, `removed` and `reconnected` (`BpmnReconnect`: same id, other
  `source`/`target`, which bpmn-js does when an end is dragged). `messageFlows`: the same three
  lists for the message flows between pools (`BpmnMessageFlowDiff`; an end is a flow node
  or a participant id): they are reachability edges (`flowGraph`), so a save that only draws,
  deletes or reconnects one is not "only the layout". A name set or cleared is a rename
  without `before` or `after`. Every list is sorted by id; equal documents give only empty lists.
  Not compared: DI (shapes moved on the canvas), pools and processes, sub-process
  nesting, boundary attachments, lane nesting, flow names, link names. Step links
  are diffed by the model's `diff`, not here.
- **`bpmnSemanticsEqual(before, after)`**: whether the two documents mean the same process,
  equal in everything but `bounds` (DI): the one test of "only the layout changed" for the
  process editor's save dialog and the proposal review (#436). Conservative: a link event that
  leads elsewhere, a flow's label, a boundary event's activity, a pool all count.
- **`bpmnUnlistedChanges(before, after)`**: whether an element both sides have changed in what
  `diffBpmn` does not list (a link event's `link`, a sequence or message flow's `name`,
  `attachedTo`, `triggeredByEvent`, `process`/`subProcess`, a lane's `parent`). Both screens
  show one neutral sentence for it (`processEdit.saveDialog.diagramUnlisted`), and for a file
  that means something else while no list names a change.
- **`processBranches(document) → ProcessBranches`** (type from `model`, #578; all pools): the ways a process can take instead of
  another, in the drawn order, and per flow node the innermost one only it is reached by. A **choice** is each way out of a gateway with
  several (not a parallel one) and out of another node with several of which one has a label; an **event** is one at the border of an
  activity, or an event sub-process. "Only it" is dominance over `flowGraph` without the message flows, with each way of a choice as a
  node of its own: a node behind a join stands on no branch, a way back has no node of its own, and all that follows a way that
  alone goes on stands on that way. A stray node with no way in is no start where the drawing has a start event. For `testCaseCoverage` in `model`.
  Not told apart, because the parser does not read it: a condition on a flow without a label; a compensation event, whose handler hangs on an
  association, so the event is a branch without a step and the handler stands on none; an error end event, which leads on out of its sub-process as in `flowGraph`.
- **`exchangeNames(xml, exchange)`**: the document with other words for each `name`, note (`text`) and description (`documentation`), and for each line of a comment (`comment`), told by element and attribute and never by searching; everything else
  stays byte for byte. For the demo company in another language (#1027), through the engine's `exchangeTexts`.
- **`checkBpmnLinks(model, files) → { diagnostics, coverage }`**: runs `bpmnLinkRules` (one module
  per code in `src/rules/`, `{ code, severity, check(context) }` like the model rules) over every
  process with a `bpmnFile`, and `unknownDescribedSteps` (C4V-DOC-004, `src/rules/doc-004.ts`) over every
  document: it lies here because a drawn task is a step (ADR-0049 §2). Diagnostics are sorted with `compareDiagnostics`; coverage is per
  parsed process, by key.
