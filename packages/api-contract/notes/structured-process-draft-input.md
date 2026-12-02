# Structured process draft input

`ProcessDescriptionSchema` strictly decodes the model's readonly `ProcessDescription`: one
`pool`, lane refs, discriminated none-start/none-end/task/XOR split/join/parallel split/join/loop
join/loop split nodes (the last four carry a `.describe()` for the interview agent),
sequence flows
and closed-reason open points. Unlike opaque compiled model payloads, this authored draft input
requires a strict field schema, then the shared pure `model.validateProcessDescription` checks
IDs, references, graph structure/depth and reciprocal joins. Its output type equality is tested
against the model. It imports no BPMN/compiler package. Unknown nested fields, raw XML, process
trigger, extra pools, other event/gateway kinds, subprocesses and condition expressions are
rejected. Branches use named flow refs; optional `pairedJoin` is for separately terminal choices
only, while every actual join is paired. Tasks' optional `links` hold DSL system/data and `via`
interface references plus an explicit `manual` boolean; these never change a plain task to a
BPMN manual-task subtype or add data objects/extensions. Existing `LinkStep` combinations stay
valid, with no inference from a missing system. Model-context resolution and permissions live elsewhere.
`MANUAL_STEP_DESCRIPTION` is the `.describe()` of `manual` here and in `linkStep`: the
interview agent's tool schemas carry it, so the model marks a step manual only when no IT system
is involved, not for re-typing between systems (a Medienbruch, C4V-PR-003).
`LANE_PERFORMER_DESCRIPTION` is the `.describe()` of a lane's `performer`: its custom
references have no JSON Schema of their own, so without it the model saw `anyOf: [{}, {}]`. It
names the department lane as the unknown-performer fallback, with an open point.
The model documents bounds, XML-character checks and unsupported-statement open-point reasons.
Tests cover graph rejection paths, exact useful boundaries, XML controls/lone surrogates and
valid sequential, nested, terminal and many-sequential-diamond cases. No route or provider call
is introduced by this schema.
