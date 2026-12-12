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

## The maturity score

Every value stream gets a maturity score from 1.0 to 10.0. C4visual computes it by fixed rules
from the model, so the same version gives the same score, and no AI sets it. It shows how
completely and consistently the value stream is described: whether every stage has processes,
whether the hand-offs are recorded, whether systems support the steps, whether the data is
described and steered, and whether the declarations agree. The process map shows it as a badge
beside the value stream picker ([Read the process map](../use/process-map.md#read-the-maturity-score)),
`c4visual assess` prints it ([CLI](../reference/cli.md#c4visual-assess)) and AI clients read it with
`get_value_stream_maturity`.

The score counts the value stream's *own processes*: its core processes (`category core` or none)
that stand on one of its stages. Archived processes are left out. A value stream without stages,
or without such a process, is *not assessable yet* and gets no score.

Each dimension counts its criteria as *met of total* and scores the mean of those that count
anything, from 0 to 100 %. A dimension where nothing counts (processes without steps, no data
read or written) scores 0. The score is 1 plus 9 times the weighted mean of the dimensions,
rounded to one decimal.

| Dimension | Weight | What counts |
|---|---|---|
| Coverage | 20 % | The stages with at least one process (C4V-VS-005); the core processes of the departments involved that stand on some value stream (C4V-VS-006); the processes with a BPMN diagram |
| Flow continuity | 20 % | The follow-ups recorded between the stream's processes and the hints declined with `notTriggers`, against the open hand-off hints (C4V-VS-004); the processes with a predecessor and a follow-up (the first stage with a process needs no predecessor, the last no follow-up); the follow-ups that are not archived (C4V-VS-009) |
| System support | 20 % | The steps with a system (steps marked `manual` do not count); the handovers between systems without a Medienbruch (C4V-PR-003); the systems and interfaces the steps use that are not `local` (shadow IT) |
| Data | 15 % | The transaction data written on the stream that another of its processes reads at the same or a later stage (data written only at the last stage does not count); the Stammdaten groups read with exactly one leading system; the fields of that data with a description (data without any field counts as one undescribed field) |
| Steering | 10 % | The transaction data written on the stream that a KPI aggregates (`from`, or through a `formula`); the processes with an owner (the property `business_owner`); the processes with a `lifecycle` |
| Consistency | 15 % | The value stream, its stages and its processes without a finding of C4V-VS-001, -002, -003, -007 or -008 |

The score is no finding: it adds no diagnostic and changes none. In the demo company the
Maschinenauftrag scores 8.2 and the Aftermarket-Auftrag 8.1; both lose most in Steering (no
process has an owner or a lifecycle yet) and in Data (most fields have no description).

**How to raise it:** the panel lists the elements that cost points, each with its reason.

- Place a process on every stage, and the departments' core processes on a value stream; draw a
  BPMN diagram for the processes.
- Answer each hand-off hint with `triggers` or `notTriggers`; name a follow-up for every process
  in the middle of the stream.
- Link every step that runs on a system to it; replace a Medienbruch by an interface; promote
  or map local systems and interfaces.
- Describe the fields of the data that flows along the stream; give each Stammdaten group
  exactly one leading system.
- Define KPIs over the stream's transaction data; set `business_owner` and `lifecycle` on the
  processes.

## The AI review report

The score says *how* complete a value stream is; it cannot say what is good about its process
design, what is weak and what to try. For that an Expert or admin can ask the AI for a review
report: „Create AI review“ („KI-Bewertung erstellen“) in the maturity panel of the process map.
It needs the AI switched on by an admin ([AI assistant](../operate/ai-assistant.md#value-stream-review)).

- **What it reads:** the value stream's model context on the current `main` and nothing else: its
  stages; its core processes with their steps, lanes, systems, the data they read and write,
  follow-ups, predecessors, declines, open hand-off hints and Medienbrüche; the systems,
  interfaces, data and KPIs those use; the findings about the stream and its processes; and the
  score with its dimensions. Never data records.
- **What it says:** a short overall comment, then *strengths*, *weaknesses* and *ideas*. Each
  point is filed under one of the six dimensions above, weighs low, medium or high, and names the
  elements it is about, linked to their pages. C4visual keeps a point only when every element it
  names is part of the value stream's context, so a point never refers to something the model
  does not have; a report without any such point is not kept.
- **Shared processes:** a process may stand on several value streams (one stage on each), and its
  `triggers`, `notTriggers` and step links are the same on all of them. The report knows which
  other value streams each process stands on; a point that suggests changing such a process says
  which other value streams the change affects too („betrifft auch“).
- **The score stays the rules':** the AI never sets it. The report shows the score of the version
  it judged beside it, and the list of earlier reports shows each one's score, so a change of the
  model shows as a change of the score.
- **Kept, not regenerated:** a report belongs to one version of `main`, language and model. Asking
  again for the same returns the kept report without an AI call; once `main` has moved, the
  report is marked „veraltet“ and a new one can be made. Reports are app data in C4visual's
  database, not architecture: they never enter git, and nothing in them changes the model.
- **From a point to an interview:** a weakness or idea about a process offers „Interview zu diesem
  Prozess“ to Experts and admins, a [process interview](../use/interview.md) with the process and
  its department filled in; the report then shows when such an interview was started after it.
- **From an idea to a draft proposal:** an idea offers „Als Vorschlag entwerfen“ to Experts and
  admins. The AI drafts the changes for it, limited to placing processes on stages, adding a
  stage, `triggers` and `notTriggers` and the links of steps and lanes; C4visual plans them on
  `main` with the usual check and shows the impact on every value stream a changed process stands
  on: the score before and after and the follow-ups and hints that appear or disappear, with
  „betrifft auch“ on the other streams. „Vorschlag erstellen“ makes an ordinary change proposal of
  it, which Experts and admins review; the report shows each idea's proposal and its state
  ([AI assistant](../operate/ai-assistant.md#from-an-idea-to-a-draft-proposal)).
- **Who reads it:** everyone who can read the value stream, in the panel and over MCP with
  `get_value_stream_report` (the latest report of a value stream, or one by its id).

## Where it shows

- The [process map](../use/process-map.md) on „Processes“, and „Before / After“ on every
  process page.
- The command line exports the map: `c4visual export process-map --stream maschinenauftrag
  --area vertrieb` ([CLI](../reference/cli.md)).
- AI clients read it over MCP with `get_process_map`; `get_element` and
  `get_process_journey` name a process's predecessors, follow-ups and hints
  ([Editor, git, VS Code and MCP](expert-tools.md)).
- The maturity score: the badge on the process map, `c4visual assess` and the MCP tool
  `get_value_stream_maturity`.
- The AI review report: the maturity panel of the process map and the MCP tool
  `get_value_stream_report`.

## Where next

- [Read the process map](../use/process-map.md): what the map shows its readers.
- [The .c4v language](language.md): processes, steps and the data they read and write.
- [Concepts](concepts.md): catalog and departments, and who may change what.
