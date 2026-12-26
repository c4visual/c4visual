# Value stream review context

Read before changing `src/value-stream-review.ts` (#397, ADR-0045): the model context the AI review
report of a value stream reads, and the only keys a report point may name.

- **Input:** a compile (`model`, `diagnostics`, `stepSequences`), a value stream key, a locale.
  Pure: no IO, clock or randomness; the same compile and locale give the same bytes
  (`valueStreamReviewJson`, compact JSON). The server builds it on `main`'s commit; it names no
  ref, commit, time or user.
- **Processes:** the stream's active core processes placed on one of its stages, as the maturity
  score counts them, in stage order, then by key: steps in the drawn order (`processJourney` with
  the BPMN step order), lanes, `business_owner` and `lifecycle`, follow-ups, predecessors,
  declines, the open hand-off hints on this stream (`handOffHintsOnStream`), the Medienbrüche, and
  `otherStreams`: the other value streams the process stands on with its stage there. Follow-ups,
  declines and step links are global, so the prompt says that a change for this stream changes
  those streams too, and a point names them in `alsoAffects`.
- **Linked processes** (spec 1.5, ADR-0048, #497): a step's `calls` is the called process's key,
  its name in `names`, also when it is not on the value stream; that process itself is not added
  to `processes` (as a follow-up elsewhere is not), and its own calls are not followed: a process
  only it calls is a key only when the context names it for another reason (an unplaced core
  process of an involved department in the maturity breakdown). The text of C4V-PR-010 prints the
  whole loop of calls, but a finding's text adds no key. A call
  ends the hint between the two processes, so without the link the AI would read a missing
  hand-off. A `calls` that names no process is left out; without a call the bytes are as before.
  Adding it raised the server's report and draft prompt versions to 4.
- **Around them:** the systems (`journey.elements`, interface endpoints), interfaces, data read and
  written (master data and groups with their leading systems, transaction data with its origin),
  the KPIs over that data (`measureObject`) with their department, the departments, the findings
  whose target is the stream, a stage or one of the processes (and C4V-VS-004 hints whose
  follow-up is one; never one about documents, `isDocumentFinding`, ADR-0049 §8), rendered with `renderDiagnostic` in the locale, element keys left as keys;
  and the whole `valueStreamMaturity` breakdown.
- **Targets** (spec 1.4, #407): the last section before `names`, `targets`: the stream's own
  `expects`/`avoids`/guidelines and per stage its effective target (`stageTarget`: its own
  `expects` or its stream's, the `avoids` and guidelines of both), empty lists left out; absent
  when the stream and its stages state nothing, so every other section keeps its bytes. The
  maturity breakdown then has the dimension `targetFit`, a valid point dimension. Adding it raised
  the server's `VALUE_STREAM_REPORT_PROMPT_VERSION` to 2.
- **No records (ADR-0040 §9):** declared names, descriptions, properties, keys and finding messages
  only; never data rows, samples or counts of data.
- **Caps** (`VALUE_STREAM_REVIEW_LIMITS`): 60 processes, 80 steps per process, 200 findings, 80
  KPIs; what is cut is counted in `truncated` / `stepsCut`, and a stage whose placed processes
  were cut carries `processesCut`, so it never reads as an empty stage (#423). Over the findings'
  cap errors are kept before warnings before infos, the kept ones in their own order; under the
  cap the bytes are as before. The server keeps the counts with the report (`cut`).
- **Keys:** `names` maps every element key anywhere in the context (but in finding messages) to
  its display name; `valueStreamReviewKeys` is that set, the refs the server keeps.
- **Sizing:** the demo company's two value streams give 82 KB and 33 KB of JSON; a live run
  (2026-12-12, ADR-0045) counted 40,549 and 17,288 input tokens, about one token per 2.1 bytes.
  `test/value-stream-review.test.ts` keeps their reservation (2.0 bytes per token) below half the
  default per-report limit.
