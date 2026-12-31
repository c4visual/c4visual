# Scenarios: Ist and Soll

<p class="lead">For Experts and admins: plan a to-be state (Soll) in a scenario, freeze a state in a snapshot, compare them, keep a scenario in step with main and bring it to main as a change proposal. Everyone can read scenarios and snapshots.</p>

How a reader finds and reads them is in
[Read the company architecture](read-the-architecture.md#look-at-the-plan-or-an-earlier-state).

## What they are

| Version | What it is | Changes? |
|---|---|---|
| `main` | Today's state, the Ist: the company architecture as it stands | Yes, with every save on `main` and every merged proposal |
| `scenario/<name>` | A to-be state that starts from `main` or a snapshot, such as `scenario/erp-abloesung-2028` for an ERP migration. `main` stays as it is while you work in it. | Yes, with every save on the scenario. It reaches `main` only through a proposal. |
| `snapshot/<name>` | A frozen state with its date, author and an optional note, such as `snapshot/ist-2026-q3` at the end of a quarter | Never: a snapshot cannot be changed, moved or deleted |

Each of them is a complete model. Every view, figure and finding works on the version you have open,
and every address carries the version, so a link to a scenario's landscape stays a link to that
scenario.

## Before you start

| | |
|---|---|
| *Your role* | Creating scenarios and snapshots, archiving a scenario, updating it from `main` and proposing it for `main` need the role Expert or admin. Viewers and key users read and compare every scenario and snapshot, and key users propose changes in a scenario as they do on `main`; their proposal then targets the scenario. |
| *Expert mode* | Choose **Expert** under **View mode**. The version list's actions show in every mode, but **Update from main** only in **Expert** mode, and only this mode shows element keys and the compared commits. |
| *The version list* | The button at the top left names the version you have open, such as `main` · **As-is** or `scenario/soll-2027` · **To-be**. It opens **Choose a ref** with the groups **As-is**, **Scenarios**, **Snapshots** and **Proposals** (and **Demo**, when the demo company is loaded alongside); an entry opens the same page at that version. |

## Create a scenario

1. Open the version list and choose **Create scenario** at the bottom.
2. Type a **Name**, such as *ERP-Ablösung 2028*. The line below shows the name it becomes:
   *Final name: scenario/erp-abloesung-2028*. Umlauts are transliterated, and every other run of
   characters becomes one hyphen. **This name exists already.** means the scenario is there: pick
   another name.
3. Choose the **Starting point**: `main` (the default) or **Snapshot** and a snapshot. A scenario
   from a snapshot starts from that earlier state, for example to plan again from the state of the
   last quarter.
4. **Create**. The scenario opens, with the same content as its starting point.

A snapshot's row in the version list offers the same with **Create scenario from it**. To start from
another scenario's current state, take a snapshot of that scenario first and start from the
snapshot. With git access you can also push a new branch `scenario/<name>` that descends from
`main` ([Git, VS Code and the mirror](../operate/git-and-mirror.md#what-git-sees-and-refuses)).

## Work in a scenario

A scenario is edited like `main`. With the scenario open, every save goes to the scenario, never to
`main`:

- *Direct saves*: the **Editor**, the guided forms, the process editor and **Upload** write one
  commit to the scenario after the usual **No new errors** check.
- *Proposals*: **Save as proposal**, and every proposal a key user makes while the scenario is open,
  targets the scenario. The review list shows the scenario as its **Target**, and the merge goes
  into the scenario ([Merge or decline](review-and-decide.md#merge-or-decline)).
- *Local elements* are promoted or mapped on the scenario as on `main`
  ([Promote or map local elements](review-and-decide.md#promote-or-map-local-elements)).

Two things differ from `main`:

- *`main` moves on.* Colleagues keep saving on `main`. Under the page header the scenario then says,
  for example, *main has changed since the branch point (3 commits).* The scenario keeps its own
  state until you bring `main` in ([below](#update-a-scenario-from-main)).
- *Nothing reaches `main` by itself.* The scenario's changes come to `main` only through a proposal
  and its review ([below](#propose-a-scenario-for-main)).

## Create a snapshot

A snapshot records a state for good, such as the end of a quarter or the state before a migration
starts.

1. Open the version you want to freeze: `main` or a scenario. A snapshot or a proposal cannot be
   frozen again.
2. Open the version list and choose **Create snapshot**.
3. Type a **Name**, such as *Ist 2026 Q3*; the line below shows *snapshot/ist-2026-q3*. Add a **Note
   (optional)** that says why you took it.
4. Read the notice **A snapshot cannot be changed or deleted.** It keeps the version as it is now,
   with today's date and your name.
5. **Create**. The snapshot opens; its row in the version list shows the date, your name and the
   note.

A snapshot is read-only everywhere. The editor and the process editor say so and offer **Switch to
main**; git refuses pushes to it. To change something from a snapshot's state, create a scenario from
it.

## Compare

### What a scenario changes

On every page of a scenario, the top bar shows a chip such as *Scenario · 5 changes vs. main*. It
counts from the branch point, the last commit the scenario shares with `main`, to the scenario's
current state. So it shows only what the scenario changes, also after `main` has moved on.

1. On the landscape, switch on **Show changes**. New elements are tinted, changed ones carry a
   neutral chip, removed ones show as dashed outlines; the colours are never those of the findings.
   A process journey and an object's master data map have the same switch; the matrices and the
   capability map show no changes.
2. In a journey the switch marks the **System path** and the **Flow** together: each new or changed
   task carries a chip (**new**, **renamed**, **type changed**, **moved**, **relinked**) and a dark
   outline, the lines under the diagram name the removed tasks and changed flows, and the legend says
   what is compared. On a read-only state, or for a process without a BPMN diagram, the flow shows a
   short note instead of marks.
3. Click the chip: the list **Changes** opens beside the landscape with **New**, **Changed** and
   **Removed** and one line per changed field. In **Expert** mode it names the element keys and the
   compared commits. A changed order of a property's values is listed under **Value scales**.
   Below the list, *Changes to the flow* shows each changed drawing read-only, with zoom and fit;
   **Open flow: …** opens its journey with the comparison kept. **Close list** closes it.

What counts:

- A drawing change counts its process once: an added, removed or rerouted task or flow. Layout or
  formatting alone counts zero. A drawing that cannot be read or compared counts once, with a
  notice; no marks are invented.
- A renamed element counts as one change when it was renamed in the app (F2 in the editor, or a
  form). A rename pushed with git shows as a removal and an addition, and so does one whose audit
  record has expired.

### Any two versions

**Compare with** at the top of the list picks what the open version is compared with:

| Choice | Compares |
|---|---|
| **main · branch point (default)** | The scenario's own changes, as above; the line below names the date |
| **main · current state** | Directly with `main` as it is now, so `main`'s newer changes show as well |
| A snapshot or another scenario | Directly with that version, such as *snapshot/ist-2026-q3 → main* |

**Compare** on a snapshot's row compares the open version with that snapshot, and on the snapshot
itself `main` with it: the landscape opens with **Show changes** on and the list open. This is how
you show what changed since the end of the last quarter.

![Compare on the snapshot of Q3: the landscape with Show changes on and the list of changes with the new interface](../img/compare-snapshot-en.png "Today's state compared with the end of Q3.")

The pictures on this page show the German demo company.

The comparison stays in the address, so it follows you to the other pages, and a copied link opens
the same comparison. Two versions without a shared history cannot be compared from a branch point;
the list then asks for a direct comparison.

### Which instructions are affected

When a system, a step or an interface changes, **Affected documents** shows which work instructions, test cases and
system guides that concerns, and which are ready. The list opens in three places:

- in the list of changes on the landscape,
- on the page of an open proposal,
- in **My area** while a scenario is open. Your department is then already chosen.

![The page Affected documents of the demo company's scenario: the instruction and the test case for creating a purchase order are not revised, because the step runs in a new ERP](../img/affected-documents-en.png "What the scenario of the demo company affects.")

Each row names the document, the reason and the state. What is still to be done comes first:

| State | Meaning |
|---|---|
| **Missing** | The process stands on a value stream and has no work instruction, and it is new, its steps have changed, or the instruction is missing only since this change. |
| **Not revised** | The step is not what it was at the approval, and the text is still the old one. A text that is missing or cannot be read stands here too. |
| **Step changed since** | The text was edited or confirmed, and after that the step changed once more. For a system guide it reads **System changed since**. |
| **Waiting for approval** | An open proposal changes the document. |
| **Taken over** | The text is there, but the department has not approved it yet. |
| **Kept elsewhere** | The document is a link into another system. C4visual cannot judge it. |
| **Ready** | Approved, and the step is still what it was at the approval. |

A document that is gone stands at the end without a state. When somebody has meanwhile changed the same text on `main`,
the row says so, and **Compare the texts** puts both versions beside each other.

Below stand the changed processes: whether there are test cases, whether all of them are ready, and the status of the
process. **Export** saves the list as Excel or CSV. The list is a help. It holds up no proposal.

## Update a scenario from main

**Update from main** brings `main`'s newer commits into the scenario, so that it plans on today's
state. It writes one merge commit on the scenario and never rewrites it: the scenario's commits, its
comparisons and the snapshots taken from it stay as they are.

The button sits at the end of the notice *main has changed since the branch point (3 commits).*, for
Experts and admins in **Expert** mode. Others read **An Expert has to update the scenario.**
instead; **Management** mode shows the notice only. The notice is there only while `main` has
commits the scenario does not have.

- *Without a conflict* the update runs at once. The notice goes away, and the chip still counts only
  the scenario's own changes.
- *With a conflict* the dialog *Update scenario soll-2027 from main* opens. It lists the files under
  **changed on both sides** (merged), **changed only in the scenario** (kept) and **changed only in
  main** (taken over).

To resolve a conflict:

1. For each file changed on both sides choose **Scenario's version**, **Version from main** or
   **Edit side by side** (the default, except for diagrams and documents), where you combine the
   two by hand.
2. Side by side, keep what both sides added and remove every conflict marker (the lines with
   `<<<<<<<`, `|||||||` or `>>>>>>>`). A text that still holds markers is never saved.
3. A BPMN diagram is not merged as text: **Diagrams are not merged: choose a version.** Take one
   side, then redraw the other side's change in the process editor. A binary file, a symbolic link
   or a file over 1 MiB is not merged either.
4. The text of a document (a `.md` file, such as a work instruction) is never merged, even when the
   two changes stand in different paragraphs: you take one of the two whole texts. The scenario's own
   text is already selected, because it was written for the state the scenario plans; choose
   **Version from main** for the other one. What you still need from the text you did not take, write
   into the document afterwards.
5. Check the line *Result checked against main*: **No new errors**, or the errors the result would
   bring. An error blocks the update only when it is new against both the scenario and `main`.
6. **Update** writes the merge commit. **Cancel** leaves the scenario as it was.

When the update is refused, the notice says why:

| Notice | What to do |
|---|---|
| **Already up to date.** | Nothing: the scenario already contains `main`. |
| **There is a conflict with main now.** | Someone saved on `main` meanwhile: update again and resolve the conflicts. |
| **The scenario or main has changed meanwhile.** | Read the notice again and update again. |
| **The conflicts have changed.** | **Reload the conflicts** and decide again. |
| *The update would bring 1 new error.* | The error arises only from the combination; the notice lists it. **Edit the files side by side** opens the dialog with the files the errors point to, also files without a conflict: fix the merged result there. Or fix it in the scenario or on `main` first, then update. |
| **No shared history with main.** | The scenario cannot be updated from `main`. |

Proposals that target the scenario become **Stale** after the update; update them on the review page
([Update a proposal](review-and-decide.md#update-a-proposal-and-resolve-conflicts)).

### Update from another scenario

*Update from …* on a scenario's row in the version list brings another scenario's changes in, for
example when a plant scenario needs the ERP scenario's new systems before either reaches `main`.
Experts and admins see it in every mode. The dialog asks for the **Source**: `main` or another
scenario. **Update** then works as the update from `main`, with *Version from scenario/…* in place
of **Version from main**; an error blocks only when it is new against both scenarios. The source
scenario does not change.

## Propose a scenario for main

**Propose for main** turns the scenario into one change proposal for `main`, which an Expert
reviews and merges like any other.

1. Open the version list. The scenario's row offers **Propose for main** beside **Archive**.
2. The dialog asks for a **Title**, prefilled as *Scenario soll-2027*, and a **Description** for
   the reviewer.
3. Read the line below them, such as *12 changes from scenario/soll-2027, commit 8c1d2e4. The
   scenario stays.* The count is the chip's.
4. While proposals target the scenario, a note says so: they are not included. Merge or decline them
   first if their changes belong in the proposal.
5. **Create proposal**. The review page of the new proposal opens.

**Create proposal** is disabled, with the reason beside it, when the scenario has a proposal for
`main` open already (one per scenario keeps the review in one place) or when it changes nothing
against its branch point. If the scenario changes after the dialog opened, nothing is created; the
dialog reloads the count and commit, and you create again.

### In the review

The proposal has the **Origin** **Scenario**, and its header says *from scenario/soll-2027*. Review
it as in [Review and decide](review-and-decide.md): the diff counts from the scenario's branch
point, so it shows the scenario's changes, not `main`'s newer ones. Nothing is checked at creation;
the review shows the findings against `main`, and the merge refuses new errors.

### A copy, not a link

After **Create proposal** the proposal and the scenario go separate ways:

- Fixes after a Rückfrage go onto the proposal
  ([Change a proposal yourself](review-and-decide.md#change-a-proposal-yourself)); they do not reach
  the scenario.
- Later work in the scenario stays there, until you bring the proposal up to date or propose again
  once this proposal is merged or declined.

Under the scenario's notice, every reader sees that a proposal for `main` is open, with **Open
proposal**.

**Bring proposal up to date**: when the scenario has changes the proposal lacks, Experts and admins
in **Expert** mode read **The scenario has changes the proposal does not contain yet.** with this
button. It moves the proposal to the scenario's latest state, as if the scenario's new commits had
been added to it. It works only while the proposal has no commits of its own; otherwise the note
says it cannot be brought up to date, and you add the later work by hand or propose again later.

## After the merge

The merge writes one merge commit on `main`, and the views of `main` show the scenario's changes at
once. The scenario stays as it was:

1. Under its notice, a note now says it was merged into `main`, with the proposal's number. Experts
   and admins also find **Archive** there.
2. `main` now has commits the scenario lacks (the merge, the fixes made on the proposal, whatever
   `main` gained since), so the notice shows again. **Update from main** brings them in; afterwards
   the chip counts only what the scenario changed after the proposal was created.
3. Then decide: *done*, archive it right from the note; or *next stage*, keep working and propose the
   next part when it is ready.

A declined or withdrawn proposal leaves the scenario untouched: change it and propose it again.

## Archive a scenario

Archive a scenario when it is finished or no longer wanted.

1. Choose **Archive** on the scenario's row in the version list, or in the note after its merge.
2. The dialog **Archive scenario?** says that the scenario can be opened read-only or restored later
   under its original name, when that name is free. **Archive** confirms.
3. While proposals target the scenario, the dialog lists them, and **Archive** is disabled. Merge,
   decline or withdraw them first.

A proposal *from* the scenario for `main` does not block the archive. Archiving deletes nothing: the
scenario's commits and the snapshots taken from it stay, and its name is free again. A knowledge source of a system that only this scenario has stays too, but it then
stands under **To do** as one without a system ([Review and decide](review-and-decide.md#find-what-waits-for-you)). An archived
scenario also leaves the push mirror and git clones
([push mirror](../operate/git-and-mirror.md#push-mirror)).

### Open or restore an archived scenario

Experts and admins find *Archived · n*, folded, inside the version list's **Scenarios** group. Each
entry names the original name and the archive date; an old archive without one says **Archive date
unknown**. Archiving the same state twice keeps two entries.

- Choose an entry to open it read-only, on the same page. A link to it opens it for anyone who may
  read the model.
- **Restore** creates `scenario/<name>` again at that state and opens it; the archive entry stays.
  If the name is taken, restoring is refused: archive the active scenario first if you mean to
  replace it. A restore never overwrites a scenario and never takes another name.

Viewers and key users do not see the archive. A link to a scenario that no longer exists says so and
offers **Switch to main**.

## Who may do what

| Action | Viewer | Key user | Expert, admin |
|---|:-:|:-:|:-:|
| Open scenarios and snapshots, show changes, compare | ✓ | ✓ | ✓ |
| Propose changes in a scenario | | Own department | ✓ |
| Save directly in a scenario | | Only a process's review status, and documents with **Save and approve**, own department | ✓ |
| Create a scenario or snapshot, archive or restore a scenario | | | ✓ |
| Update from `main` | | | ✓ (in **Expert** mode) |
| Update from another scenario | | | ✓ |
| Propose for `main`, review and merge that proposal | | | ✓ |

The server enforces these rules, whatever the view mode shows. MCP clients and the AI assistant never
create or archive a scenario, update it or propose it for `main`; an MCP change proposal may still
target a scenario like any other proposal.

## Where next

- [Review and decide](review-and-decide.md): reviewing the proposal a scenario becomes.
- [Read the company architecture](read-the-architecture.md#look-at-the-plan-or-an-earlier-state):
  how everyone else sees scenarios and snapshots.
