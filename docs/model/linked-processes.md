# Linked processes

<p class="lead">How to say that a step is described in full by a process of its own, in .c4v and in the forms: when to link a step, when a role, a sub-process or a follow-up fits better, how deep to go, and what C4visual does not check across the link.</p>

Sometimes one step of a process stands for a whole procedure. The goods receipt has the goods
inspected, and Quality describes that inspection itself. Instead of describing it twice, the step
names the process that describes it. This is a **linked process**: it runs *inside* the step, and
then the first process continues.

The examples come from the demo company Muster Antriebstechnik, with the names of the German one. In the English one, the step
Ware prüfen lassen is called Have the goods inspected, and the process Wareneingangsprüfung is Incoming goods inspection.

## The goods receipt as an example

The warehouse receives the goods, has them inspected and puts them away. Quality owns the
inspection and describes it in its own process, `wareneingangspruefung`:

```c4v
// departments/logistik/logistik.c4v
department logistik {
  process wareneingang "Wareneingang buchen und einlagern" {
    category core

    step annehmen "Lieferung annehmen und gegen die Bestellung prüfen" {
      system wms
      reads bestellung
      writes wareneingang
      via erp_wms
      role wareneingang
    }
    step pruefung "Ware prüfen lassen" {
      system wms
      reads pruefbefund
      via qms_wms
      role wareneingang
      calls wareneingangspruefung
    }
    step einlagern "Ware einlagern" {
      system wms
      reads wareneingang
      via wms_akl
      role lager
    }
  }
}
```

- `calls` names one process by its id, of your own department or of another one. The other
  department's process is only read, never changed.
- **The step keeps its own system, data and role.** They say what the step hands over and what it
  gets back: here the warehouse needs the inspection result (`pruefbefund`) in its own system.
- Several steps may link to the same process. In the demo company two processes link to the goods
  receipt itself: the purchasing process of Einkauf and the subcontracting process of
  Arbeitsvorbereitung.
- A step links to one process at most. If it needs two, it is two steps.
- There is nothing to write in the linked process. Its page lists the steps that link to it under
  „Used by“.

![The goods receipt in Key user mode: the step Ware prüfen lassen marked with the process Wareneingangsprüfung, and in the step's details the linked process with its department, status, systems and data](../img/linked-step-en.png "The step Ware prüfen lassen and the process that describes it.")

## Which one fits

Ask first: does this process wait for the other work and then continue? If not, the other process
is a follow-up (the last row). If it does, one of the first three rows fits:

| Your case | Use | You write |
|---|---|---|
| Another department does the step, and the step already says all there is to say | That department's role on the step | `role logistik.wareneingang` |
| The step stands for a procedure that another department owns, that several processes need, or that would make the diagram hard to read | A linked process | `calls wareneingangspruefung` |
| The details belong to this process alone, and you only want to group them in the drawing | A sub-process in the same BPMN diagram | Nothing extra: its tasks stay steps of this process |
| The other process starts when this one is done, and this one does not wait for it | A follow-up process | `triggers materialbereitstellung` |

- **A role is often enough.** If someone in another department books one entry in one system, that
  is one step with their role, not a process.
- **A linked process is no follow-up.** Neither process becomes the predecessor or the follow-up of
  the other. [Value streams and hand-offs](value-streams.md#name-the-follow-up-processes) explains
  follow-ups.
- A process may do both: run inside a step, and start once more afterwards. Then write both lines.

## How deep to go

Give a step a process of its own when at least one of these is true:

- it has **another owner**, who keeps the description current;
- it is **used in more than one place**;
- it makes the **diagram hard to read**.

Stop where one role finishes the step in one go in one system.

What comes below that is a **work instruction**: which screen, which field, which button. It is no
process. From release 0.6.0 it can stand right at the step in C4visual, as a text with pictures. Or it
stays where you keep your documents today, and the step shows a link to it
([Documents](../reference/language-specification.md#documents-spec-16)). A department describes the steps
of its own processes: the instruction for a linked process stands at that process.

## Link a step

### In the forms

The key users of the process's department, Experts and admins set the link in the field „Described
in process“:

- in the process editor under „Link“, after the task's data;
- for a process without a diagram in the form that „Edit link“ opens in the step's details.

Open the list and search by process or department. It offers the other active processes, of every
department; a process cannot be part of its own step. „No process“ removes the link. The linked process must exist already; the form does not
create it. [Keep your department current](../use/keep-your-department-current.md#link-a-step-to-the-process-that-describes-it)
goes through it step by step.

### In the .c4v file

Write `calls <process>` inside the step (spec 1.5). It works with and without a BPMN file. A name
that does not exist is an error, and a second `calls` in the same step is ignored with a warning.

The [interview](../use/interview.md) neither asks about linked processes nor records them, and no AI
draft sets the link.

### In the diagram

In the process editor, a task you link is drawn as a BPMN call activity: a thick border and a small
plus sign. Name, size, arrows and the step's other links stay. „Generate diagram“ draws the linked
steps of a process without a diagram the same way.

Remove the link before you save, and the task gets its earlier type back. If the link was already
saved when you opened the editor, the task becomes a plain task: set its type again if you need it.

- A save that redraws a task changes the `.bpmn` file as well. In a file written by hand, comments and
  formatting are lost the first time; the ids stay.
- Technical details that the new type has no place for are removed from the file when you save, such
  as the script of a script task, or the implementation or form of a user task. C4visual does not
  read them, but a tool that runs the diagram may need them.
- Undo on the canvas takes back the drawing only. The link stays until you choose „No process“.
- Events, gateways, sub-processes and a task right after an event-based gateway keep their look. So
  does a drawn step whose link was written in the `.c4v` file.
- The drawing alone is no link: C4visual does not read the process a call activity names in the
  `.bpmn` file. Choose the process in the form, or write `calls`.

## What C4visual does not check

**Data is not followed into the linked process.** The link says where the step is described, no
more:

- C4visual does not check that the linked process delivers what your step reads.
- It finds no manual handover (Medienbruch) between a step of the one process and a step of the
  other.
- A step's own gaps stay visible. A link never hides a missing system or a manual handover.

So keep the step's own data complete, and agree on it with the other department: what do you hand
over, and what do you need back?

## What the link changes

- **Hand-off hints.** When a step of one process links to the other, the hint C4V-VS-004 between
  the two is answered, in both directions.
- **Place on the value stream.** The linked process normally needs no stage: it runs inside its
  caller's. The info C4V-VS-006 (a core process on no value stream) stays silent for it when the
  calling process has a stage. The process map still lists it under „Not placed“.
- **Direct links only.** If A links to B and B links to C, that says nothing about A and C.
- **The maturity score.** An answered hint no longer counts as open. A linked process without a stage
  is not counted as missing when the calling process has one. The other criteria do not change.

Two findings look at the links. Both are warnings and block no save:

| Code | Finding | What to do |
|---|---|---|
| C4V-PR-010 | A process links to itself, directly or through other processes | Remove one of the links. If the process starts again afterwards, use `triggers`. |
| C4V-PR-011 | A step links to an archived process | Link another process, remove the link or restore the archived one |

**Deleting** a linked process is refused while a step of another department links to it. **Archiving**
it is possible; the steps that link to it then get C4V-PR-011.

## Where it shows

- The process page marks the step in the diagram and names the linked process in the step's details;
  the linked process's page has „Used by“
  ([Read the company architecture](../use/read-the-architecture.md#when-a-step-has-a-process-of-its-own)).
- The presentation and the picture of the flow under „Export“ show the mark too. The picture of the
  system path and `c4visual export` draw systems, not steps, so they do not.
- AI clients read it over MCP with `get_process_journey` and `get_element`
  ([Editor, git, VS Code and MCP](expert-tools.md)).

## Where next

- [Value streams and hand-offs](value-streams.md): stages, follow-ups and hints.
- [The .c4v language](language.md#processes-and-bpmn): processes, steps and their data.
- [Language specification](../reference/language-specification.md#linked-processes-spec-15): every
  rule, and a [complete example](../reference/language-specification.md#20-example-linked-processes-spec-15).
