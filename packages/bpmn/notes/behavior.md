# Behavior

- **Security:** a document with a `<!DOCTYPE` before its first tag is refused (`reason: "doctype"`)
  before parsing; BPMN never needs one. The guard and the depth scan (`tooDeep`) delimit markup
  exactly as saxen does (`markupAt` in `parse.ts`): a comment's `-->`, a processing instruction's
  `?>` and a CDATA section's `]]>` are searched from the `<` itself (`<!-->`, `<!--->` and `<?>`
  are complete), a declaration and a tag end at the first `>` outside quoted values, and a quote
  nothing closes opens no value; the DOCTYPE is found behind comments, processing instructions,
  CDATA, other declarations and text. A scan that read on where the parser stops would let a
  DOCTYPE or deep nesting through; change `markupAt` only together with saxen's parse loop. Underneath, saxen has no DTD support and no IO: declared
  entities are never expanded (`&xxe;` stays literal text), so no file or network access and no
  entity expansion attacks. Both layers are tested in `test/xxe.test.ts`.
- **Parse failures** (`ok: false`: not well-formed XML, not BPMN 2.0, `<!DOCTYPE`, empty file,
  elements nested more than 100 levels deep, an element id or an element the parser does not
  read) are
  C4V-PR-007 (error) at the process id, one per process linking the file, and get no
  PR-002/PR-004 and no coverage. The parser's `reason` is the `reason` param, an enum value the
  renderer labels with `enums:bpmnParseError.<reason>`; its `message` (English, technical)
  stays out of the params, and `BpmnFiles` still has it.
- **Ids the parser refuses:** moddle-xml reads an element id only if it is ASCII letters, digits,
  `_`, `-` and `.` and does not start with a digit, `-` or `.` (an optional `prefix:` before it),
  and only once per file. In its lax mode it skips any other element with its whole subtree and
  only warns, so a task `Prüfung_1` (a valid XML name) would vanish with its flows, a process
  `Auftragsprüfung` with everything in it. `parseBpmn` refuses such a file instead:
  `reason: "unsupportedId"` for an id outside the pattern (it wins when both occur), `invalid`
  for a duplicate id. bpmn-js reads with the same parser, so the modeler would not show the
  element and a save would drop it. Ids of vendor extension elements are not checked.
- **Elements the parser refuses** (`reason: "unsupportedElement"`, #357), two cases:
  - An element of the BPMN model namespace that moddle-xml does not know (a misspelt
    `<bpmn:usertask>`, a `<bpmn:foo>`) or does not accept where it stands (a task inside a task, a
    `bpmn:` element directly in `extensionElements` or in a DI plane). Lax mode skips it with its
    whole subtree and every flow that references something in it, with the warnings `unknown type
    <bpmn:…>` and `unrecognized element <bpmn:…>`; moddle-xml writes its own prefix `bpmn:` for
    the namespace whatever prefix the file uses, and a vendor namespace never gets it. Only the
    model namespace counts: an unknown `bpmndi:` element, an unknown attribute and anything in a
    vendor namespace (in `extensionElements`, where it is kept opaque with all it contains, or
    elsewhere, where it is skipped with a warning) are read as before.
  - A start tag whose name saxen cannot read although it is a valid XML name: a letter outside
    ASCII in the name or the prefix (`<x:prüfung>`, `<prüf:check>`), in any namespace, vendor
    extensions included. saxen stops there (`invalid nodeName`, `illegal first char nodeName`), and
    bpmn-js cannot open the file either. It says the same of a name XML does not allow (`<1a>`,
    `<a$b>`), so `parseBpmn` finds the tag itself (`firstUnreadableTagName`, on `markupAt`, the
    name test as in saxen's parse loop) and checks the name against XML 1.0's `Name`: valid is
    `unsupportedElement`, anything else stays `invalid`. An attribute with such a name is still
    skipped with a warning only.
- **Which reason wins** when a file has several problems: `doctype`, then `tooDeep` (the scans
  before parsing); then what stops the parser, the first in document order (an unreadable tag
  name: `unsupportedElement` or `invalid`; a root that is not BPMN: `notBpmn`; any other
  well-formedness error: `invalid`); then what the parser left out of a file it read to the end,
  wherever each stands: `unsupportedId`, `unsupportedElement`, a duplicate id (`invalid`).
- **Step order**, per process: a node comes after every node leading to it (joins wait for all
  branches); among ready nodes the one with the leftmost DI shape centre comes first, then the
  lower id; nodes without a shape follow those with one, so without DI the id decides. Flows back
  into the current path (found by a depth-first walk in the same tie-break order) close a loop
  and are ignored. Boundary events follow their activity, and a catching link event follows the
  throwing link events of its link name in the same process or sub-process (`connectLinks`).
  An expanded sub-process is followed directly by its contents. Unreachable nodes (event sub-processes, fragments) come last, each
  round starting at the leftmost remaining node without remaining predecessors. Without a start
  event, the walk starts at the nodes nothing leads to.
- **Several pools:** processes in pool order (participant shape top to bottom, then left to right),
  pools without a shape after them, ties by process id. Message flows do not affect the order;
  a handover along one counts whatever the pool order (`reachingWriters` in `model`).
  `stepOrder(document, id)` takes a process or participant id; unknown ids give `[]`.
- **Coverage tasks:** every task type, call activities and sub-processes without flow nodes of
  their own (collapsed). Expanded sub-processes do not count; their contents do. All pools of the
  file count. Steps on events or gateways are valid (no PR-002) but do not change coverage.
- **PR-002:** a step id must be a flow node; a lane id must be a lane or a participant.
- **Diagnostic params** (contract in `packages/i18n` `diagnostic-params.ts`): `process` is the
  process key, `file` the workspace path, `bpmnId` the id as written, PR-004 `unmapped`/`total` are
  numbers. PR-001, PR-004 and PR-007 point at the process id, PR-002 at the step or lane id.
