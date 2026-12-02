# ADR-0030: Handovers follow sequence-flow reachability; display order stays the drawn order

- **Status:** Accepted
- **Date:** 2026-11-08
- **Builds on:** [ADR-0006](0006-bpmn-files-and-bpmn-js.md) (BPMN is parsed for step order; the
  task links live in the DSL by BPMN id) and [ADR-0015](0015-derived-views.md) (the process
  journey is derived from the model). Changes the analysis semantics of
  [spec §13](../reference/language-specification.md#13-processes-and-bpmn-linking); no ADR is superseded.
- **Updated:** 2026-11-10, when the handover after a join is exact (a clarification,
  see [Update 2026-11-10](#update-2026-11-10)); 2026-11-14, message flows are edges and the
  cross-pool exception of decision 4 has ended (see [Update 2026-11-14](#update-2026-11-14)),
  and a writer in a pool drawn below the reader's counts along a message flow (see
  [Update 2026-11-14, pool order](#update-2026-11-14-pool-order)); 2026-11-14, the writer is a
  step with a system, may write the data at another granularity, link events are edges and a
  chain of interfaces carries a handover (see
  [Update 2026-11-14, release review](#update-2026-11-14-release-review)); 2026-11-16, every
  writer whose write reaches the step hands over (option (a), reaching definitions; see
  [Update 2026-11-16](#update-2026-11-16))

## Context

The process analyses (the journey's handovers, C4V-PR-003 Medienbruch, C4V-PR-005) walk one flat
list per process: `stepOrder` in `packages/bpmn`, a topological sort along the sequence flows with
a tie-break by DI x-position, then id (spec §13). A handover goes from the closest earlier step in
that list that writes the data (`precedingWriter` in `packages/model`).

The flat list ignores gateways, so it gives findings that no run of the process can produce, and
the findings depend on where shapes sit (confirmed on `main` d4e4157f):

- **False handovers across exclusive branches.** Start → XOR split → `Task_X` (CRM, writes
  `angebot`) → join, and split → `Task_Y` (ERP, reads `angebot`) → join. With `Task_X` drawn left of
  `Task_Y`, the journey shows the handover `Task_X` → `Task_Y` and C4V-PR-003 fires on `Task_Y`,
  although the two tasks never run in the same case.
- **Layout-dependent findings.** Moving only the two shapes (`Task_Y` left of `Task_X`) removes the
  handover, and C4V-PR-005 fires on `Task_Y` instead of C4V-PR-003.
- **A hidden real handover.** Start → `W0` (CRM, writes `d`) → split → `X` (ERP, writes `d`) |
  `Y` (ERP, reads `d`): `X` is drawn closer, so `Y` sees no handover (same system) and the real
  Medienbruch `W0` → `Y` is lost.

The interview assistant drafts processes with simple exclusive gateways
([ADR-0017](0017-interview-assistant.md)), the process editor shows findings live and the
Management view counts Medienbrüche, so the pattern will be common and visible. Both rules are
warnings, so the "no new errors" gate ([ADR-0021](0021-one-write-path.md)) is not affected.

Three options were on the table: (a) full path-aware analysis (reaching definitions over the
control-flow graph), (b) keep the flat list and label the findings as approximate, (c) a hybrid.
The maintainer chose (c).

## Decision

1. **The drawn order stays the display order.** `stepOrder` does not change. The journey numbers
   its steps in it, the process editor's task list shows it, and `linkStep` places a new step at
   the place it hints (`hints.stepOrder`). `Handover.fromIndex` and `toIndex` stay positions in
   that order.
2. **A handover W → S counts only when a sequence-flow path leads from W to S.** For each step S
   and each data `d` it reads, the writer is the **closest earlier step (in step order) that writes
   `d` and reaches S**. Earlier writers that do not reach S (another branch of an exclusive or a
   parallel gateway) are skipped. ("step" here means a step with a
   system; one without a system that writes `d` is passed through. See
   [Update 2026-11-14, release review](#update-2026-11-14-release-review).) If no earlier step that reaches S writes `d`, the read is checked
   as C4V-PR-005 (leading system or consumer), as a read without a writer is today. C4V-PR-005 has
   "may" semantics: it is raised only when no writer reaches S on any path. A path to S on which no
   step writes `d` (an empty branch beside a writing one) is not reported. C4V-PR-003 and
   C4V-PR-005 keep their codes, severities and params.
3. **Reachability is a property of the flows, not of the layout.** The edges are the sequence
   flows (loop flows included), an activity to its boundary events, an expanded sub-process to
   every node inside it, and every node inside an expanded sub-process to where the sub-process
   leads. An event sub-process counts as reached by every node of the process or sub-process it
   sits in. Decision 2 still requires the writer to come before S in step order: a writer before S
   that reaches S only over a loop flow counts; a writer after S never counts, even when it runs in
   an earlier pass of the loop. A node that no start event of its process reaches along these edges
   (a fragment, or every node of a drawing that has no flows yet) keeps today's rule as a reader:
   every step before it in step order counts as reaching it. DI positions only decide the step
   order, and so which writers come before S (decision 5).
4. **Message flows count as edges once they are parsed.** `packages/bpmn` does not read message
   flows yet. Until it does, the check is skipped across pools: a step in another pool of the same
   file counts as reaching S when it comes earlier in step order, which is today's behaviour. The
   story that parses message flows makes them edges and ends this exception (done, see
   [Update 2026-11-14](#update-2026-11-14)).
5. **Several writers after a join, and loops, stay approximate, and the spec says so.**
   (Superseded on 2026-11-16 by option (a), reaching definitions: every writer whose write
   reaches S hands over, also over a loop flow; see [Update 2026-11-16](#update-2026-11-16).) When S
   can be reached on paths with different last writers of `d` (branches that write `d` and join
   before S), one handover per read and data is reported, from the reaching writer closest in step
   order, so the choice can still follow the drawn order and a second handover is not shown. The
   handover shown is exact when all writers that reach S lie on one path; a path on which no step
   writes `d` is not reported (decision 2). Loops are approximate too: when a writer and S sit on
   two branches that a loop connects, only the step order decides whether the writer comes before
   S, so moving the two shapes can still change the finding.
6. **Without BPMN nothing changes.** A process without BPMN (or whose file is missing or
   unreadable) runs in written order, one path, so every earlier step reaches every later one.
7. **Where it lives.** `packages/bpmn` computes the flow edges (deterministic, sorted by id, with
   no DI input); the engine passes them on in the process's `StepSequence`, with the pool of each
   flow node; `packages/model` (`precedingWriter`, the journey, C4V-PR-003 and C4V-PR-005) filters
   the writers by reachability. A `StepSequence` without edges means "every earlier step reaches",
   the written-order case. The names are the implementation story's.

## Consequences

- Exclusive and parallel branches that no loop flow connects no longer hand over to each other,
  and moving shapes no longer changes findings for reads between such branches. The journey
  edges, the Medienbruch counts and the live findings in the process editor follow.
- A read on one branch of data written only on the other becomes C4V-PR-005 where it was
  C4V-PR-003 (or nothing). Existing workspaces can see warnings change after the upgrade. A
  proposal's diagnostics delta compiles both heads with the same engine (the compile cache is keyed
  by engine version), so the upgrade alone shows no findings as new or fixed there.
- Real handovers hidden by a closer writer on another branch now show (the `W0` → `Y` case).
- A step in an event sub-process (error handling, say) still gets its handovers from the main
  flow, because the event sub-process counts as reached by every node around it. A drawing without
  flows yet (a sketch in the process editor, an imported fragment) keeps today's findings instead
  of turning every read into C4V-PR-005.
- Spec §13 defines "reaches" and states the limits (several writers after a join; writers that
  reach S only through a loop; no check across pools until message flows are parsed);
  `docs/product/views.md` says that the journey numbers steps in the drawn order while handovers
  follow the flows.
- The golden fixture does not move: its only BPMN process (`o2c`) is one linear chain, and `p2p`
  and `plan_to_produce` have no BPMN.
- The regression test is `packages/engine/test/step-order-branches.test.ts`
  (no handover between the two branches of an XOR split; the same findings when only the branch
  shapes move).

## Alternatives considered

- **(a) Full path-aware analysis** (reaching definitions over the control-flow graph, with
  message flows): exact also after joins and layout-free throughout, but several writers per read
  change `Handover`, the journey edges and the C4V-PR-003 params, C4V-PR-005 needs a "may" or
  "must" semantics, and message flows have to be parsed first. Medium-large cost for a case
  (writers on two branches that join) that real workspaces have not shown yet; it stays open if
  they do. (Built on 2026-11-16, see [Update 2026-11-16](#update-2026-11-16). Message
  flows are parsed, C4V-PR-005 kept its "may" semantics, and `Handover` and the
  C4V-PR-003 params kept their shape: one record and one finding per writer.)
- **(b) Keep the flat list and label the findings as approximate** in the spec, the finding
  tooltip and the journey legend: small, but false Medienbrüche stay in the counts and moving a
  shape still changes the findings.
- **A branch-aware display order** (sorting the list so branches never interleave): does not help,
  because any single list puts one exclusive branch before the other.

## Update 2026-11-10

Update 2026-11-10: decision 5 overstated the precision of the analysis. Its sentence "the
handover shown is exact when all writers that reach S lie on one path" and its parenthesis
"(branches that write `d` and join before S)" are read as follows. The decision itself does not
change: one handover per read and data, from the reaching writer closest in step order.

- **The approximate case also covers an earlier writer plus one rewriting branch.** Start → `W0`
  (CRM, writes `d`) → split → `X` (ERP, writes `d`) | an empty branch → join → `S` (ERP, reads `d`):
  `W0` and `X` lie on one path, yet the run through the empty branch has `W0` as its last writer.
  The analysis takes `X`, so the Medienbruch `W0` → `S` is not shown.
- **Exact means one last writer.** The handover shown is exact when every path from the start to S
  on which a step writes `d` has the same last writer of `d`. A path on which no step writes `d`
  is still not reported (decision 2).
- **The interview's evidence follows.** `processJoinApproximations` in `packages/model` marks a
  paired XOR join when its incoming flows carry different last writers of the same data, also when
  one of them comes before the split; generated drafts carry it as a typed approximation open
  point, not as a diagnostic. Spec §13 states the corrected limit.

## Update 2026-11-14

Update 2026-11-14 (following decision 4 and spec §13, which named the
cross-pool exception as temporary until message flows are read): `packages/bpmn` parses message
flows (`BpmnDocument.messageFlows`), and `flowGraph` adds them as edges. Steps in different pools
of one file now reach each other only along a path that uses message flows; the exception of
decision 4 has ended. Decision 4's own words ("once they are parsed") settle the change; the
following points are what the drawing leaves open, each decided by the cheap safe default:

- **An end on a pool's border stands for every node of that pool.** A message flow drawn from or
  to a participant (not to a task or event inside it) does not say which node sends or receives,
  so every flow node of the pool's process counts as its end. A source on an expanded
  sub-process's border counts as the sub-process and every node inside it. This keeps the old
  "every step reaches" behaviour for the direction the drawing shows and adds no other edge; a
  round trip whose two ends are both borders can still connect two exclusive branches of one pool
  (approximate, like decision 5).
- **A black-box pool passes nothing on.** A participant without a process has no steps, so its
  message flows add no edge. An edge through it would turn the common customer round trip (order
  in at the start, invoice out at the end) into a loop that connects every branch of the process,
  which decision 3 exists to prevent.
- **Message flows only add paths.** `unreached` stays the nodes no start event of their own process
  reaches along the other edges, so a message flow never takes a node out of the fallback "every
  step before it counts". A message flow inside one process (not valid BPMN) adds no edge.
- **The display order does not change.** Message flows still do not affect `stepOrder` (pools in
  pool order, top to bottom). Until then, decision 2 required a writer to come before
  the reader in that order, so a writer in a pool drawn below the reader's pool never counted, also
  along a message flow. [The next update](#update-2026-11-14-pool-order) ends that for writers in
  another pool.

## Update 2026-11-14, pool order

Update 2026-11-14 (following decision 3, "reachability is a property of
the flows, not of the layout", and the update above, which made message flows the only way from
one pool to another): which pool is drawn on top is layout, so it no longer decides whether a
handover between two pools is found. Before, Lager → Einkauf along a message flow was a handover
only with the Lager pool drawn above; drawn below, the reader got C4V-PR-005 instead of
C4V-PR-003 or nothing.

- **A writer in another pool counts after the reader too.** For a step S and data `d`, the writer
  is still the closest earlier step (in step order) that writes `d` and reaches S (decision 2).
  When there is none, it is a step in another pool that writes `d` and reaches S, although it comes
  after S in step order. Such a path always uses a message flow. C4V-PR-005 follows: it is raised
  only when neither kind of writer exists.
- **Of several, the last in step order.** The step order is topological inside a pool, so among
  the writers of a pool below that reach S the last one is the closest along that pool's flow, as
  "closest earlier" is for the writers before S.
- **Inside one pool nothing changes.** A writer after S in S's own pool still never counts, even
  when it runs in an earlier pass of a loop (decision 3). The fallback for a node no start event
  reaches ("every step before it counts") still covers earlier steps only: a writer below needs a
  real path.
- **An earlier writer goes first.** A writer before S that reaches it is taken before one in a
  pool below, so no handover that was found before this update changes; only reads that had no
  writer can get one. When both exist the choice is approximate, like several writers after a join
  (decision 5).
- **The display order does not change** (decision 1): the journey still numbers the pools top to
  bottom, so a handover can lead from a step with a higher number to one with a lower number, and
  `Handover.fromIndex` can be greater than `toIndex`.
- **Where it lives.** `flowReaches(flow).acrossPools` and `precedingWriter` in `packages/model`;
  `packages/bpmn` and the `StepSequence` are unchanged.

## Update 2026-11-14, release review

Update 2026-11-14 (findings of the release review of 2026-11-14, each confirmed by an
independent check, following decision 2's
purpose, a handover between the systems a run of the process really passes, and spec §9, which
tells modellers to draw a hub as two interfaces): four points of the handover analysis change. The
codes, severities and params of C4V-PR-003 and C4V-PR-005 stay, and so does the shape of
`Handover`.

- **A step without a system is passed through** (amends decision 2). The writer of `d` is the
  closest earlier step **with a system** that writes `d` and reaches S; in another pool likewise.
  Before, a by-hand step that wrote `d` between two systems (print from the CRM, sign on paper,
  retype into the ERP) was the writer, had no system and so ended the handover: marking a task as
  "no IT (by hand)" removed the Medienbruch it documents. Now the CRM step hands over to the ERP
  step, and C4V-PR-003 is reported unless an automated interface carries the data. Data written
  only by hand has no writer, so the read is checked as C4V-PR-005 (silent when the reading system
  is the origin, a leading system or a consumer). No handover "from by hand" is added: it would
  flag ordinary data entry (a phone order typed into the ERP), and it would need a `Handover`
  without `fromSystem`. A step whose `system` does not resolve still counts as a writer.
- **Object and group count for each other when no step writes exactly `d`.** The search of
  decision 2 runs for exact writers first, unchanged, earlier steps and other pools. Only when it
  finds none, it runs again for a step that writes the master-data object of a read group or a
  group of a read object, never a sibling group. So every handover found before stays as it was;
  reads that had no writer can get one, and then give C4V-PR-003 where C4V-PR-005 was checked.
  `Handover.data` stays the key as read. Its interface must carry what was written or read: after
  a group was written and its object is read, that group or the object, not a sibling group. Such
  a handover is approximate, like decision 5.
- **A chain of interfaces carries a handover.** A handover W → S is resolved by one interface from
  W's system to S's that is not `protocol manual` and carries the data, as before, or, only when
  there is none, by a chain of such interfaces through intermediate systems: an EDI converter or
  integration platform modelled as source → hub and hub → target (spec §9). Each hop is automated
  and carries `d`, its object or a group; the hops are the consecutive ends of each interface
  (source, middleware, target; both ways when bidirectional). The shortest chain counts, found by
  a breadth-first search in interface key order, every system visited once. Its interfaces are
  the handover's `interfaces`, beside the direct manual ones, so the journey and
  `get_process_journey` show the hub. Without a chain nothing changes: the direct manual
  interfaces are named in `manualInterfaces`, and with a Medienbruch every interface listed is
  manual. The guided form that proposes an interface for a Medienbruch still proposes a direct
  one.
- **Link events are edges** (adds to decision 3). A throwing link event leads to the catching link
  events of the same link name in its process or sub-process, in `flowGraph` and, as if a flow
  led there, in `stepOrder`. The name is the link event definition's, else the event's own label.
  Before, the catching side was a fragment, reached by every step before it in step order, so a
  handover could name a writer of another branch. A link event without a name or without a
  counterpart, and a compensation handler (the association from a compensation boundary event is
  not read), stay fragments; spec §13 says so.
- **Where it lives.** `precedingWriter`, `relatedData` and `carryingInterfaces` in
  `packages/model` (`analysis/journey.ts`); `linkEdges` and `BpmnFlowNode.link` in
  `packages/bpmn`. The golden fixture does not move: its only by-hand step (`freigabe` in `p2p`)
  writes nothing, every handover it resolves has a direct interface (its EDI hops are steps'
  `via`), no step reads Stammdaten another step wrote at the other granularity, and `o2c` has no
  link events.
- **Not changed:** `processJoinApproximations` (the interview's open points) still compares exact
  keys and counts system-less writers.

## Update 2026-11-16

Update 2026-11-16 (option (a), reaching definitions): decision 5 is superseded. Every other rule of this ADR
stays: sequence-flow reachability (decisions 2 and 3), message flows across pools and the pool
border rule, a step without a system passed through, the chain of interfaces
through a hub, no handover between exclusive or parallel branches that no loop flow
connects, and the drawn `stepOrder` as the display order (decision 1).

- **Every reaching writer hands over.** For a step S and data `d` it reads, the writers are the
  reaching definitions of the read: every step with a system that writes `d` and from which a path
  of the flow edges leads to S on which no other step with a system writes `d`. Each gives its own
  handover, its own Medienbruch check and, when it is one, its own C4V-PR-003. After an XOR join
  that is one handover per branch whose last writer differs, a writer before the split included
  when a branch does not write `d` again (the probe: Start → `W0` (CRM) → split → `X` (ERP,
  rewrites) | an empty branch → join → `S` (ERP) now reports the Medienbruch `W0` → `S`). Parallel
  branches that both write `d` before their join each hand over: every branch runs, and either
  write can be the last.
- **Loops are exact, the drawn order decides nothing.** A writer reaches S over a loop flow
  whatever its place in step order, so a writer after S hands over to the next pass of S, and a
  writer before S that every path to S overwrites does not hand over. This replaces "a writer
  after S never counts" of decision 3 and "an earlier writer goes first" of
  [Update 2026-11-14, pool order](#update-2026-11-14-pool-order): a writer in another pool counts
  along a message flow like any other, and a writer between the message and S overwrites it. S
  itself is a writer of its own read when a loop leads back to it; that is no handover (one
  system). `Handover.fromIndex` can be greater than `toIndex` in both cases.
- **The fallbacks stay.** A step that no start event of its process reaches (a fragment, a
  drawing without flows) and a process without BPMN keep the written-order rule, one path: the
  closest step before it in step order that writes `d`; when none does, the writers that reach it
  along a real path (a message flow into a fragment). The other-granularity search of runs
  only when no step writes exactly `d`, as before.
- **C4V-PR-005 is unchanged:** "may" semantics, raised when no writer reaches S on any path. It
  now stays silent where a writer after S reaches it over a loop flow. Codes, severities and params
  of C4V-PR-003 and C4V-PR-005 stay, and so does the shape of `Handover` (one record per writer).
- **No edge passes a write inside a sub-process** (following decision 3, whose
  edges are what the flows say, because reaching definitions turn every shortcut edge into a path
  around a write). An expanded sub-process leads in to the nodes directly inside it that nothing
  leads to (its start events and other nodes without an incoming flow; every node directly inside
  when there are none), every node inside it leads to its boundary events, and only where it
  completes (the nodes directly inside that lead on by no flow, a sub-process inside through where
  that one completes) leads on to its flow targets; the sub-process itself no longer leads there.
  Before, edges into every node and out of every node let a writer before the sub-process reach a
  reader inside or after it past a rewrite inside. Which nodes reach which does not change
  for nodes on a path from an entry to a completion (a node directly inside a sub-process on a
  cycle with no entry, or that never reaches a completion, can become unreached).
- **What stays approximate** (spec §13 says so): an end of a message flow on a pool's border
  stands for every node of the pool, so every writer of the sending pool reaches every node of the
  receiving one directly; a message flow starting on an expanded sub-process's border stands for
  every node inside it, so every writer inside reaches the receiver directly, past a later rewrite
  inside; an event sub-process is reached by every node around it, so every writer
  around it reaches its readers; a writer of the object or a group at the other granularity;
 and the analysis evaluates no gateway conditions or token semantics, so a write on one
  parallel branch never reaches a read on its sibling.
- **The interview's evidence ends.** `processJoinApproximations` and the points it made
  (`multiple_branch_writers`, `parallel_branch_writers`, `loop_writers`) are no
  longer produced: each case is now exact. The `ProcessJoinApproximation` type, its reasons and
  the `approximate` flag of a `ProcessDraftSummary` stay, so sessions and proposals stored before
  still parse and show their points; a new draft has `approximate: false`.
- **Upgrade.** Findings can change after the upgrade: more C4V-PR-003 after joins and over loops,
  fewer C4V-PR-005 over loops, and none from a writer before a sub-process past a rewrite inside
  it. A proposal's diagnostics delta compiles both heads with the same engine, so the upgrade
  alone shows nothing as new or fixed there. A consent frozen before the upgrade for a draft with
  branch or loop writers asks to be confirmed again; an interrupted submission or an evidence
  backfill of such a draft refuses as not verified, as with any engine change to findings.
- **Where it lives.** `reachingWriters` (replacing `precedingWriter`) and
  `flowReaches(flow).lastWriters` and `inFlow` (replacing `acrossPools`) in `packages/model`
  (`analysis/journey.ts`); the sub-process edges in `flowGraph` (`packages/bpmn`). The golden
  fixture does not move: `o2c` is one linear chain without a sub-process, and `p2p` and
  `plan_to_produce` have no BPMN.
