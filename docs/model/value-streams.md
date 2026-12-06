# Value streams and hand-offs

<p class="lead">How to line up the company's processes along its value streams: declare a value stream and its stages, place each process on a stage, name the processes that follow it, and answer the hints C4visual derives from the data flows, in .c4v and in the forms.</p>

A **value stream** is a flow through the whole company, such as Order-to-Cash, cut into ordered
**stages**. Three statements in a department's processes put the processes on it:

| Statement | In | Says |
|---|---|---|
| `stage <stream>.<stage>` | A process | The process runs at this stage of the value stream |
| `triggers <process>, …` | A process | These processes start when this one hands over: its **follow-ups** |
| `notTriggers <process>, …` | A process | This process does not hand over to these, whatever the data flows suggest |

From these C4visual derives the [process map](../use/process-map.md), the process page's
„Before / After“ and the hand-off hints. Nothing in the map is drawn by hand. The examples below
come from the demo company Muster Antriebstechnik; the
[language specification](../reference/language-specification.md#value-streams-spec-13) states
every rule.

## Declare a value stream

Value streams belong to the catalog, by convention in `catalog/value-streams.c4v`. Experts and
admins maintain them, as every catalog file.

```c4v
// catalog/value-streams.c4v
valueStream maschinenauftrag "Maschinenauftrag" {
  stage anfrage "Anfrage"
  stage angebot "Angebot"
  stage auftrag "Auftrag"
  stage konstruktion "Konstruktion"
  stage beschaffung "Beschaffung"
  stage fertigung "Fertigung"
  stage versand "Versand"
  stage faktura "Faktura"
}

valueStream aftermarket "Aftermarket-Auftrag" {
  stage meldung "Meldung"
  stage angebot "Angebot"
  stage auftrag "Auftrag"
  stage einsatz "Einsatz"
  stage versand "Versand"
  stage faktura "Faktura"
}
```

- **The written order is the stage order.** To move a stage, move its line.
- A stage's key is its value stream and its id: `maschinenauftrag.angebot`. Two streams may both
  have a stage `angebot`.
- A value stream and a stage may carry a `description`, as every element.
- A company may declare any number of value streams; none is built in. The process map shows the
  first one by default.
- A value stream is never `local` and never declared in a department folder.

Keep the stages coarse: a stage is a phase of the flow that several departments work in, such
as the quotation, not a single task. Six to ten stages read well on one screen.

## Start from the template

Without a value stream, the process map offers Experts and admins „Use Order-to-Cash as a
template“. The dialog shows the eight stages, from Inquiry to Payment, and saves them as
`catalog/value-streams.c4v`, directly or as a proposal. Rename, add, remove or reorder the stages
afterwards in the editor, and add further value streams beside it.

Two more ways to start:

- The dialog that starts a company of your own from an empty install has the checkbox „Start
  with the value stream Order-to-Cash“, which adds the same template.
- In the DSL editor, the building block „Value stream“ inserts a value stream with its first
  stage to fill in.

## Place a process on a stage

A department places its own processes, inside the process:

```c4v
// departments/angebotswesen/angebotswesen.c4v
department angebotswesen {
  process angebot_kalkulieren "Angebot konfigurieren und kalkulieren" {
    category core
    stage maschinenauftrag.angebot
    triggers angebot_freigeben
  }
}
```

- `stage` takes the full path, `maschinenauftrag.angebot`; a bare `angebot` is an error that
  suggests the path.
- A process sits on **one stage per value stream**, and may sit on several value streams. In the
  demo company, shipping and invoicing sit on both.
- Stages are for **core processes** (`category core`, or no category). Processes with the
  category `management` or `support` show in their own bands on top of and below the map, on
  every value stream, whether or not they name a stage.
- A core process on no stage shows under „Not placed“ until someone places it.

## Name the follow-up processes

`triggers` names the processes that start when this one hands over, in the own department or in
another one, by their id. The other department's process is only read, never changed:

```c4v
// departments/auftragsabwicklung/auftragsabwicklung.c4v
department auftragsabwicklung {
  process auftragsklaerung "Auftragsklärung und Terminierung" {
    category core
    stage maschinenauftrag.auftrag
    triggers variantenkonstruktion, fertigung_planen
  }
}
```

The order clarification of the Auftragszentrum hands over to Konstruktion, for a variant, and to
Arbeitsvorbereitung, which plans the production.

There is no statement for predecessors: C4visual derives them from the other processes'
`triggers`. So each department writes down only its own hand-offs, and the whole chain across
departments follows. A follow-up need not sit on the next stage: a hand-off within the same stage,
or one that skips a stage, is fine.

## Answer the hints from the data flows

C4visual looks for hand-offs nobody has written down. It reports a **hint** (C4V-VS-004, an info)
at a process A for a process B when all of these hold:

1. a step of A writes transaction data that a step of B reads;
2. A and B sit on a common value stream, and B's stage is not before A's;
3. neither is a management or support process;
4. neither reaches the other along `triggers`, directly or through other processes;
5. A does not decline B with `notTriggers`.

The department of A answers in A's process, in one of two ways:

- **B follows A:** add B to `triggers`. The hint becomes a follow-up.
- **B does not follow A:** add B to `notTriggers`. The hint is gone for good, and the reason is
  recorded in git like every other statement.

```c4v
process reklamation "Kundenreklamation bearbeiten (8D)" {
  category core
  stage aftermarket.meldung
  triggers austauschauftrag
  notTriggers wartung
}
```

In the demo company the 8D complaint declines the maintenance at the customer's site: both read
the service order, but a complaint does not start a maintenance. Its hint for the service
assignment stays open on purpose, to show what a hint looks like.

Master data makes no hint, and a process with many readers reports at most 64.

## Answer a hint in the form

The process page's „Before / After“ shows the process's predecessors and follow-ups and below
them its hints. Whoever may change the process, the key users of its department, Experts and
admins, finds buttons there:

| Button | Where | Writes |
|---|---|---|
| „Add as follow-up“ | On a hint | The process into `triggers` |
| „Not a follow-up“ | On a hint | The process into `notTriggers` |
| × | On a declared follow-up | Removes it from `triggers` |

Each button opens a dialog that names the change and the findings it would leave. It saves like
every guided form: key users as a proposal for review, Experts and admins directly
or as a proposal ([Keep your department current](../use/keep-your-department-current.md)). The
form changes only the process it is on; it never touches another department's process.

Placing a process on a stage has no form yet: write the `stage` line in the editor, in VS Code or
over git ([Editor, git, VS Code and MCP](expert-tools.md)).

## What C4visual checks

The checks about placement and hints start once the workspace declares its first value stream. A
workspace without one gets no new finding.

| Code | Severity | Finding |
|---|---|---|
| C4V-VS-001 | warning | Two stages of one value stream have the same name |
| C4V-VS-002 | warning | A process sits on two stages of one value stream; the first written counts |
| C4V-VS-003 | warning | A process names itself in `triggers` or `notTriggers` |
| C4V-VS-004 | info | A hand-off hint, as above |
| C4V-VS-005 | info | A stage no process sits on |
| C4V-VS-006 | info | A core process on no value stream |
| C4V-VS-007 | warning | A process names the same process in `triggers` and `notTriggers`; `triggers` counts |
| C4V-VS-008 | warning | A value stream without stages |
| C4V-VS-009 | warning | A process names an archived process in `triggers`; the hand-off ends there |

An archived process (`lifecycle "end_of_life"`, [The .c4v language](language.md#processes-and-bpmn))
sits on no stage, is no follow-up, predecessor or hint, and gets none of these findings.

[Diagnostics](../reference/diagnostics.md) gives each message in full.

## Where it shows

- The [process map](../use/process-map.md) on „Processes“, and „Before / After“ on every
  process page.
- The command line exports the map: `c4visual export process-map --stream maschinenauftrag
  --area vertrieb` ([CLI](../reference/cli.md)).
- AI clients read it over MCP with `get_process_map`; `get_element` and
  `get_process_journey` name a process's predecessors, follow-ups and hints
  ([Editor, git, VS Code and MCP](expert-tools.md)).

## Where next

- [Read the process map](../use/process-map.md): what the map shows its readers.
- [The .c4v language](language.md): processes, steps and the data they read and write.
- [Concepts](concepts.md): catalog and departments, and who may change what.
