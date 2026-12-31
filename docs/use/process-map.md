# Read the process map

<p class="lead">How the company's processes line up along its value streams: which department works on which stage, who hands over to whom, and where the data flows suggest a hand-off nobody has written down. For management, department heads and everyone who discusses a flow across departments.</p>

A *value stream* is a flow through the whole company, such as an order from the first inquiry to
the payment, cut into *stages*. The **Process map** shows one value stream at a time: the stages
from left to right, the departments from top to bottom, and in each cell the processes a
department runs at that stage.

In the demo company Muster Antriebstechnik there are two: the Maschinenauftrag, the new business
from the inquiry to the invoice in eight stages, and the Aftermarket-Auftrag for spare parts,
replacement drives and service in six. The names of value streams, stages and processes are company
data and stay as the company wrote them.

The pictures and examples on this page come from the demo company in German. In the English one the
Maschinenauftrag is called Machine Order and the Aftermarket-Auftrag Aftermarket Order.

## Find the map

**Processes** in the navigation opens the page **Value streams**: the **Process map** above the
list of departments. The line under the title names the value stream and counts what the map
shows, such as *Maschinenauftrag · 8 stages · 23 processes · 19 of them approved · 14 departments ·
1 hint*; the approved ones are counted once a process on the map has that review status. The map
is as tall as it needs at its whole width, and the page scrolls past it.

- **Hide map** folds the map away and **Show map** brings it back; the browser remembers your
  choice. On a narrow screen the map starts hidden.
- **Value stream** in the map's top left corner switches between the value streams.
- **Area** shows the whole company with **All**, or one department with its sub-departments. The
  department list below the map follows the area.
- **Active** and **Archived** above the department list switch between the processes the
  departments run and the archived ones, which the map never shows
  ([Archive a process and restore it](keep-your-department-current.md#archive-a-process-and-restore-it)).
  The switch appears once the area has an archived process.

The value stream, the area, a chosen stage and a selected process are part of the address. Copy
it to send someone exactly the picture you are looking at.

::: info No value stream yet
Until IT declares a value stream, the map explains what it needs. Experts and admins can start
from a template there: [Value streams and hand-offs](../model/value-streams.md) shows how.

Does **Processes** show only a list, titled **All processes**? Then your company has switched value streams off
([A page is missing](troubleshooting.md#a-page-or-an-entry-in-the-menu-is-missing)).
:::

## Read the grid

![The process map of the Maschinenauftrag: eight stages from left to right, the departments of the Geschäftsführung from top to bottom, the processes in their cells](../img/process-map-en.png "The Maschinenauftrag: each process at its stage, in the row of its department.")

| Part | Shows |
|---|---|
| The stage arrows | The stages in the order the flow passes them |
| A row | One department; a sub-department stands indented below its parent's heading |
| A card | A process the department runs at that stage; a click selects it |
| **Management processes** | Steering processes on top, such as the monthly reports; they belong to no stage |
| **Support processes** | Supporting processes at the bottom, such as maintaining master data |
| **Not placed** | Core processes of the area that sit on no stage yet, marked **no stage** |

A process may appear on several value streams, on one stage each. Management and support
processes show on every value stream, since they serve all of them.

In **Key user** and **Expert** mode on `main`, a card with open comments carries a small speech
bubble with their number, so a review session sees where remarks are waiting
([Note remarks during a review](read-the-architecture.md#note-remarks-during-a-review)).

**Legend** at the right end of the filter row shows and hides the legend. The canvas works like
every diagram: *drag* to move it, **Zoom in**, **Zoom out** and **Fit all** at its bottom right,
and <kbd>Ctrl</kbd> with the mouse wheel to zoom. A map wider than the screen starts at a readable
size; drag it to see the last stages.

## Follow a process along the stream

*Click a process*: the map marks whom it hands over to and who hands over to it.

![Angebot konfigurieren und kalkulieren selected: its predecessor and its follow-up marked, every other process faded, a line leading down the map to its hint](../img/process-map-selected-en.png "A selected process with its predecessor and its follow-up.")

| Mark | Means |
|---|---|
| **← Predecessor** | A process that hands over to the selected one |
| **Follow-up →** | A process the selected one hands over to |
| **Hint** | A process that probably follows, but nobody has said so yet |

Lines lead from the selected process to its predecessors and follow-ups; every other process
fades. A hint's line shows while the pointer rests on the hint's card (or it has the keyboard
focus), so a process with many hints stays readable. The details
below the map name the stage and department, the **Predecessors** and **Follow-ups**, and each hint
in a sentence. **Open process** (or a double click on the card, or <kbd>Enter</kbd>) opens the
process page; **Clear selection** or a click on an empty spot ends the selection. A process
without predecessors **Starts the value stream**; one without follow-ups **Ends the value stream**.

*Click a stage arrow*: the stage's column stays highlighted and the rest fades, so a discussion
can stay on one stage. Click it again to see the whole stream.

## Understand the hints

A hint comes from the data flows: one process writes data, such as a supplier inquiry, that a
process at the same or a later stage reads, and the first process does not say whether it hands
over to the second. In the demo company the quotation calculation writes supplier inquiries
that Einkauf reads when it buys components, but no follow-up leads from the order into Einkauf.

A card with open hints carries their number, such as **1 hint**. A hint is a question for the
department that owns the first process: it either names the second process as its follow-up or
declines the hint for good. If one of the two processes runs inside a step of the other instead, the
department that owns this step links it to that process, also when it is not the one with the hint
([Linked processes](../model/linked-processes.md)). Each answer removes the hint.

- **Hints from data flows** shows and hides them.
- In **Management** mode the map shows no hints, only what the departments declared. Switch to
  **Key user** or **Expert** at the top to see them.

## See what helps next

Above the map stands the line **What helps next?** It says how many problems are known and names the first one, also while the map is hidden. A click opens the rest, and this browser remembers whether you left it open.

It names at most three real problems of the value stream at once: what happens, in which
process and step, what would help and who can solve it. Where data is carried over by hand, it also shows the way: system, data, system.

![What helps next: three problems of the Aftermarket-Auftrag. Two times data is carried over by hand, each with the way from system to system, and one process has no instruction. Below them the entries that are missing and the table of where the processes stand](../img/process-map-next-steps-en.png "Three problems, the most important first. A button leads to the very step. The table below them shows where every process stands.")

The order comes from fixed rules: first what was right and is no longer, then work by hand, then tools and data that nobody has looked after, then what does not exist yet.

1. *What was right and is no longer:* a step has changed since its instruction was approved, a reader has reported a mistake, a process needs rework.
2. *Data is carried over by hand:* a step needs data from another system, and no interface carries it. **Diagnostics** lists the same as C4V-PR-003 (Medienbruch).
3. *A department's own tool waits for its review*, or a step needs data in a system to which no interface brings it.
4. *A process has no instruction.*
5. *No process belongs to a stage.*

Within a rule, the earlier in the flow comes first, and what has the same cause is one problem. **… more problems** opens the others. C4visual says only what the version you look at knows: not how often something happens or what it costs.
If an interface exists and is only not entered, the problem goes as soon as it is.

Entries that are missing are no problem of the work. One line below says how many there are, such as processes without a responsible person, and **Show in the table** leads to them.

**Put aside** hides a problem for you, in this browser and for this value stream, and the next one takes its place. It comes back when something about it changes or something new is added, but not because one of several reports was answered; **Show again** brings back all of them at once.
**Management** mode, snapshots and proposals show the problems and the table without buttons to act.

The problems are no grade: there is no figure for a department or the company, and the maturity score below stays as it is.

**Where the processes stand**

The table shows for every process, in the order of the flow, which of six points it meets:

| Point | Met when |
|---|---|
| **Described** | It has a diagram or steps |
| **Responsible** | It says who answers for it ([Say who answers for a process](keep-your-department-current.md#say-who-answers-for-a-process)) |
| **Approved** | Its review status is **Approved** |
| **Has an instruction** | An instruction describes it, one of its steps, or a process that one of its steps calls |
| **Instruction approved** | The department that owns the instruction has approved its text |
| **Still right** | No step has changed since, and no reader's report is open. A report counts for every process, also where the rest is not judged |

A green tick says that a point is met, and **open** stands out. Where points cannot be judged by themselves, the reason stands in their place, once for all of them:

- **Instruction lies in another system**: whether it is approved and still right shows there, not in C4visual.
- **No instruction yet**: so there is none to approve or to check again. Its approval counts as open.
- **Instructions are not checked here**: the department is never told about missing instructions. An instruction it has all the same is not judged either.
- **Own status words**: the company has its own words for the review status, and nobody can say which of them stands for **Approved**.

A point is **not known** when the state could not be loaded or a text cannot be read. It does not count as open, and neither do the points with a reason, except the approval that is still to come.
**Entries complete** below the name of a process says that every point is met or has such a reason. The process can have a problem all the same.

## Read the maturity score

The badge at the start of the row above the map, such as **Maturity 8.6 / 10**, is the value
stream's maturity: how completely and consistently it is described, from 1.0 to 10.0. C4visual
computes it by fixed rules from the model, so the same version always gives the same score. A
value stream without stages or without a placed core process shows **Maturity: not assessable
yet**. [Value streams and hand-offs](../model/value-streams.md#the-maturity-score) explains
every rule.

The score stands at the top of the panel; below it follow its parts:

| Part | Shows |
|---|---|
| The score | The value stream's maturity from 1.0 to 10.0 |
| A dimension | **Coverage**, **Flow continuity**, **System support**, **Data**, **Steering** and **Consistency**, each with its bar, its percent and its weight; **Target fit** as a seventh when the value stream states a target |
| The counts | What the dimension counted, such as *Stages with a process: 8 of 8* |
| **What costs points** | The elements that lost points, each linked to its page with the reason, such as *no BPMN diagram* |

In **Management** mode the panel shows the score and the dimensions; **Key user** and **Expert**
also see what costs points.

In the demo company the Maschinenauftrag scores 8.6: complete in **Consistency**, high in
**Coverage**, **Flow continuity** and **Target fit**, low in **Steering**, since no process has a
lifecycle yet and two name nobody who answers for them.

**Target fit** counts the steps that run in a system the value stream's target expects. Its
weight is a share: beside it each dimension counts a little less (**Weight 17 %** instead of 20 %).
Under **What costs points** each step that misses the target names its system and what was
expected, such as *Projektplanung instead of ERP, CRM, …*. The target itself shows when you hold
the pointer over a stage's head: what the stage expects, what it avoids and its guidelines.
[Value streams and hand-offs](../model/value-streams.md#state-the-target) says how to state one.

**Compare with …** in the panel picks the current state, a snapshot or a scenario. The panel then
shows both scores and the change of each dimension, for example from the Ist 2026-Q3 to today and
to the Soll 2027. **Close** closes the panel.

## Read the AI review

The score says how complete a value stream is described; an AI review report says what is good
about its process design, what is weak and what to try. Experts and admins start one with
**Create AI review** in the panel, while an admin has the AI switched on; the button says why when
it cannot start (the AI is off, or its limit is used up). Writing a report takes up to two minutes.
Everyone who can read the value stream reads the reports.

![The maturity panel of the Maschinenauftrag with its AI review: the version it judged, the overall comment, one strength, one weakness and one idea with the processes they are about, and the maturity over time](../img/value-stream-review-en.png "An AI review of the Maschinenauftrag, under its maturity score.")

A report shows:

| Part | Shows |
|---|---|
| The comment | A short overall judgement of the value stream |
| **Strengths**, **Weaknesses**, **Ideas** | The points of the report, each with its dimension, how much it weighs and the elements it is about, linked to their pages |
| The version | The version of the model it judged and its date; **outdated** when the model has changed since |
| **Maturity over time** | The score of each report as a small line chart, once there are two; point at it, or focus it and use the arrow keys, for a report's date, version and score |
| **All reviews (n)** | All the value stream's reports with their date, version, score and author (a person, or **schedule**) |

The AI writes the text; the score beside it is always the one C4visual computed by its rules for
that version. A process can stand on several value streams: a point that suggests changing such
a process names the other value streams it affects too.

In **Key user** and **Expert** mode, while the AI assistant is on, a weakness or idea about a process
offers Experts and admins **Interview about this process**: it opens the invitation to a process interview with the process and its department filled in
([The department interview](interview.md)). When an interview about that process has started
since, the point says so.

In **Key user** and **Expert** mode an idea offers Experts and admins **Draft as proposal**: the AI drafts the changes for the idea
(only stages, follow-ups, declined hand-offs and the links of steps and lanes, except a step's
linked process; a step's links are removed only from a process with a BPMN diagram, where the drawn
task stays), C4visual checks them on the current model and shows them with their impact on every value stream a changed
process stands on: the score before and after, and the follow-ups and hand-off hints that appear
or disappear. A value stream other than the reviewed one is marked as also affected. **Create
proposal** turns the draft into an ordinary change proposal that Experts and admins review like
any other; the AI never applies a change itself. A draft that the AI could not make with the
allowed changes, or that the check refused, says why and offers no proposal. Afterwards the idea
links its proposal and shows its state.

An admin can let the value stream be reviewed every week: **Review automatically** in the panel,
**Off** or a weekday, such as **Weekly on Monday**. A new report is made only in a week in which the model on
`main` changed; the panel says when the next check runs and what the last one did. With email set
up, Experts and admins hear of a new weekly report by mail
([Weekly reviews](../operate/ai-assistant.md#weekly-reviews)).

## See a process's neighbours on its page

The process page shows the same neighbours under **Before / After**: its predecessors, the
process itself and its follow-ups, and below them its hints, **Hint · not declared**. **Show on
the process map** opens the map with the process selected, on its value stream.

Whoever may change the process, its department's key users, Experts and admins, sees buttons
there to answer a hint or to remove a follow-up;
[Value streams and hand-offs](../model/value-streams.md#answer-a-hint-in-the-form) describes them.

## Colour the map by status, lifecycle or department

**Colour by** in the filter row colours the process cards. **Standard**, the default, leaves them
white; the browser remembers your choice.

| Colour by | Colours a card by |
|---|---|
| **Review status** | How far its modelling has got: **Draft** blue, **In review** amber, **Approved** green, **Needs rework** red; a process without a status (**no status**) stays white |
| **Lifecycle** | Whether it runs: planned, active or phasing out |
| **Department** | The department that runs it, one colour per row |

![The process map of the Maschinenauftrag coloured by review status: approved processes green, those in review amber, drafts blue, with the legend of the statuses above the map](../img/process-map-status-en.png "The Maschinenauftrag coloured by review status.")

The **Legend** lists the values the map shows. A selected process, its predecessors, its
follow-ups and a hint's card keep their marks on top of the colour, so the colour never hides what
a selection shows. The presentation and the **Export** draw the same colours. An admin can change
the colours in a colour profile
([Customize C4visual](../operate/customization.md#colours)).

A review session can walk the map by status: open a process, agree on it, set its status on its
page ([Mark how far a process is agreed](keep-your-department-current.md#mark-how-far-a-process-is-agreed)),
and the map shows the progress.

## Discuss an area in full screen

For a workshop with a department, or a meeting about one stage:

1. Choose the **Value stream** and the **Area**, such as Sales (Vertrieb).
2. Click **Present** at the top of the page. The map fills the screen, and the **Presentation bar**
   at the top holds the area, **Hints from data flows**, **Colour by**, the zoom, **Legend** and
   **End presentation**.
3. Switch the area in the bar as the discussion moves on; click a process to show its neighbours,
   a stage to stay on it. In a presentation the mouse wheel zooms without a key.
4. **End presentation** or <kbd>Esc</kbd> ends it.

![The process map presented in full screen for the area Vertrieb, with the presentation bar at the top](../img/process-map-present-en.png "Presenting the Maschinenauftrag for the area Vertrieb.")

**Export** saves the map of the chosen value stream and area as SVG, PNG or PDF, for the minutes
or a slide.

## Where next

- [Read the company architecture](read-the-architecture.md): the landscape, a process's journey
  and every other view.
- [Value streams and hand-offs](../model/value-streams.md): how IT declares the value streams and
  how the departments place their processes and name their follow-ups.
- [Keep your department current](keep-your-department-current.md): correcting what you see as a
  key user.
