# Keep your department current

<p class="lead">For key users: how to keep your department's processes, roles, tools and master data current in C4visual, without code and without help from IT. Every change goes to IT as a proposal, except a process's review status and the documents your department approves itself.</p>

How to read the views is in [Read the company architecture](read-the-architecture.md). This page
starts where you change something.

## Open My area

Choose **My area** on the left. The page shows your department:

- at the top its roles, people and sites;
- below them **To do**: [what waits for your department](#work-through-what-waits);
- on the left **My processes**, **Our instructions**, **Who uses what**, **Our data** and **KPIs and reports**;
- on the right **To review** and **My proposals**.

A form you open appears at the top of the right-hand column, beside your department's data;
**Cancel** closes it. In a narrow window the right-hand column moves below the rest, and the page
scrolls to the form.

Before you change anything, check three things at the top:

1. The **View mode** is **Key user**. You start in it; in **Management** mode the app hides every
   entry for changing things, also for you.
2. If you belong to several departments, the **Department** is the one you maintain. Every form
   on the page applies to that one department.
3. The version at the top left is `main` (today's state) or a scenario. A proposal made in a
   scenario goes to that scenario, not to `main`. A snapshot is read-only: choose `main` again.

**To review** collects your department's findings by what they are about, such as a Medienbruch (a manual handover
between systems) in one of your processes, or a tool of your own that IT does not know yet. There and in
**Diagnostics**, **Record data flow** at a manual handover opens the form with the systems and data filled in, and **Review successor** opens a
suggested follow-up process, which you confirm or decline.

You do not know what a finding means? Click its name: it says what it means, why it matters and how to fix it. The findings in the preview of a
form work the same way ([Work through the findings](read-the-architecture.md#work-through-the-findings)).

## Work through what waits

**To do** at the top of **My area** lists what your department has to settle. The number beside **My area** in the navigation counts it, for all
your departments together.

| Under | You find | What you do |
|---|---|---|
| **To approve** | Proposals that change nothing but your documents | **Review and approve** ([Approve an instruction](#approve-an-instruction)). With **Conflict** an Expert has to resolve that first; then you can approve |
| **Requested changes** | Such proposals with an open question | Answer, if your name stands there. Otherwise you see who has to |
| **Reports from readers** | Places where somebody found a mistake | **View** and settle them ([Work through the reports of readers](#work-through-the-reports-of-readers)) |
| **Step changed, check the text** | Approved instructions whose step is another one now | **Check the text** ([Confirm that an instruction still holds](#confirm-that-an-instruction-still-holds)) |
| **Changed together with the step** | Instructions an Expert changed together with their step | **Read**, and choose **Still valid** if it is right |

An entry goes as soon as it is settled. The line below names the documents an Expert took over that nobody of your department has confirmed yet, for
example after a Word import. You can confirm them, but nobody waits for it, so the number leaves them out. Look first at a link in this line that names a
changed step: there the text may no longer fit.

The list belongs to the version you have open. If something waits in a scenario or on `main` as well, a line at the end says so and leads there.

Are you the only key user of your department, and want somebody else to read a text first? Save it as a proposal. The Experts then find it in their list, and you
can still approve it yourself.

If your admin has set up email, you hear by mail when a document needs your approval. On Mondays you also get a short summary if
something new came to the list, with numbers only. You turn both off in the account menu under **Notifications** with **Review requests**.

## How a change becomes a proposal

Every change you make becomes a change proposal. Today's state stays as it is until an
Expert merges your proposal. There are two exceptions. A process's review status you save
directly ([Mark how far a process is agreed](#mark-how-far-a-process-is-agreed)). And a proposal that changes nothing but
documents of your department may be approved by a key user of the department instead of an Expert.

1. While you fill in a form, the **Preview** below it keeps up. Under **Changes** it names what
   changes, and under **Findings** which findings are **new**, which one **remains** and which are
   **resolved**.
2. A change that would add a new error cannot be sent: the preview names the error, and the button
   reads **Fix the error first**. **No new errors** means all is well.
3. Under **Proposal**, the **Proposal title** is built from your changes. Change it if you like,
   and add a **Message to IT (optional)**.
4. **Send proposal**. The app shows **Proposal sent** with the proposal's number, plus **Another
   change** and **Open proposal**. The proposal now heads **My proposals**.

My area keeps showing today's state until IT merges the proposal. Your change is not there yet;
that is correct.

::: info One form at a time
If you open another form while the first still holds input, the app asks **Discard changes?**:
**Keep editing** keeps it, **Discard** deletes it. A proposal from a form always changes one
department only.
:::

## Record a tool that is missing

Your department works with an Excel list, a program of its own or a customer's portal that the
architecture does not show yet.

1. Click **Propose change** at the top of the page. Under **What would you like to add?**, **We use
   a tool that is missing** is already chosen.
2. **Name**: what your department calls the tool, for example Preisliste Ersatzteile.
3. **Type**: **Excel list**, **Software** or **Partner portal**.
4. **Who uses it?**: the role of your department that works with it.
5. The preview shows the new tool and who uses it. **Send proposal**.

The tool appears as **local (shadow IT)** until IT reviews it: IT promotes it to the catalog or
maps it to a system that already exists. That is how new tools are meant to start.

### Many tools at once: from a spreadsheet

If your department keeps its tools in a list already, bring the whole list in at once.

1. **Import from spreadsheet** sits at the top of **Landscape** and **Diagnostics**, and in the
   command palette (<kbd>Ctrl K</kbd>). It opens **Import local tools from a spreadsheet**.
2. If you look after several departments, choose the **Department** first.
3. **Choose file**: a workbook (`.xlsx`, `.xls` or `.ods`) or a `.csv` file whose first row names the columns.
   - A sheet with `Name`, `ID`, `Category`, `Description` and `External` lists your tools, one row
     each. German headers such as `Kategorie` and `Beschreibung` work too.
   - A sheet with `Name`, `Source`, `Target` and, if you like, `ID`, `Bidirectional`, `Protocol`,
     `Format`, `Trigger`, `Data` and `Description` lists the data flows between them. A flow needs
     its source and target: a tool of the same file or a system of the architecture, by name or ID.
   - `Name` is required. For a CSV file choose the **Content**: **Systems** or **Interfaces**.
4. **Check**. The preview shows every row: **New** for a tool that becomes a local tool of your
   department, **Unchanged** for one your department has already, **Skipped** with the reason.
   Other columns, such as `Vendor`, are listed and not read; a master data sheet is not read.
5. **Save as proposal**.

| The import … | |
|---|---|
| Changes only your departments | The rows become tools of the department you chose, never of the catalog or another department. |
| Only adds | A tool your department has already is not changed, even if a cell differs: the row is skipped and names the column. Change it in its form or ask IT. |
| Is always a proposal | IT reviews every import before it takes effect. |

## Record a data flow

Data gets from one system to another differently from what the architecture shows, or a
Medienbruch is listed under **To review**.

1. For a Medienbruch under **To review**, click **Record data flow**: the form **Data flows
   differently** opens with **From**, **To** and **Data** filled in. Otherwise open **Propose
   change** and choose **Data flows differently**.
2. **From** and **To**: the two systems. **Data**: which data flows, for example Angebot.
3. **How does the data get there?**

   | Choice | When |
   |---|---|
   | **automatically** | Through an interface, without anyone doing anything |
   | **as a file** | The systems exchange a file without anyone handling it, such as an export the other system picks up on its own |
   | **by hand** | Someone types the data in again, copies it, or exports and imports a file. If a person has to pass the file on, choose this. |

4. **Name** is suggested from the data and the systems; change it if needed. **Send proposal**.

With **automatically** and **as a file** the Medienbruch is **resolved** afterwards. With **by
hand** it remains: the handover is then documented, and IT sees it as a candidate for automation.

## Correct a description

1. Open **Propose change** and choose **Correct a description**.
2. **What are you describing?**: your department, a role, a process, a tool of your own, a KPI or
   a report. Only your department's elements are offered; IT describes the catalog's systems.
3. **Description** shows the current text. Change it; an empty field removes the description.
4. **Send proposal**.

## Change roles and the systems they use

**Who uses what** shows your department's roles, how many people each has and which systems each
role uses.

1. Click **Edit** on **Who uses what**. The form opens at the top of the right-hand column.
2. Change the number under **People** for a role. Only roles and head counts are recorded, never
   people's names.
3. **Add system** opens a list (**Search systems**); choose a system. You remove a system at its
   entry in the role.
4. **Add role** creates a role. **Remove role** marks one as **will be removed**; **Undo** brings
   it back. If the role still works in a process, the app shows **Role still in use**: keep the
   role or change the process first.
5. A line at the bottom names the changes and the check's result, such as **No new errors**.
   **Send proposal**.

Who owns a system is shown read-only: IT records that in the catalog.

## Change which master data you maintain

**Our data** lists under **Master data** the data groups your department enters and keeps current,
such as Materialstamm · Vertriebsdaten, with the leading system, the status and their fields.
Under **Transaction data** follows what your process steps write.

1. Click **Change maintenance** on **Our data**.
2. Clear a checkbox: your department no longer maintains that group. If nobody maintains it
   afterwards, the app shows **then: no department**.
3. **Add group** opens the other groups (**Search group**); choose one, and your department
   maintains it from now on as well.
4. **Send proposal**.

Only IT changes a group's leading system and its attributes. **To the data ownership matrix** opens
the overview of every department.

## Create a new process

1. Click **New process** in **My processes**.
2. Enter a **Name** and a **Short description**.
3. **How do you describe the flow?**
   - **Draw a diagram**: the proposal is created with an empty diagram, and **Continue to the
     diagram** opens the process editor on it ([below](#edit-a-process-in-the-process-editor)).
   - **List the steps**: enter the steps one after the other (**Add step**) and **Send proposal**.
     You link systems and data afterwards in the process's journey.

For a department without a process yet, **Processes** offers **New process** beside every
department you may edit; it opens the same form.

## Edit a process in the process editor

In the process editor you draw the flow as a BPMN diagram and link each task to the system it runs
in and to the data it reads and writes.

1. Open the process under **Processes** or **My processes** and click **Edit BPMN**. In a task's
   step details, **Edit link** opens the editor with that task selected. A process with neither a
   diagram nor steps offers **Create diagram**.
2. *Draw*: choose **Create task** in the toolbar and place the task, for example on the arrow
   between two steps. A double-click names it.
3. *Link*: click a task. On the right under **Link**:
   - **System**: the system the task runs in. **no IT (by hand)** means it runs without one; a task
     by hand between two systems (print, sign, type in again) keeps the Medienbruch between them
     visible. If the tool is missing, **New tool…** creates it as your department's tool (**Add
     and link**).
   - **Reads** and **Writes**: with **Add data**, the data the task needs and produces.
   - **Described in process**: the process that describes the task in full, if there is one
     ([below](#link-a-step-to-the-process-that-describes-it)).
   - The role comes from the lane the task sits in. Click a lane: under **Who works here?** you
     choose the role.
4. Every change applies at once. The bar **Unsaved changes** at the top counts along and shows the
   findings. If it says, for example, **1 not linked**, the arrows beside it jump to the next task
   without a system.
5. **Save** opens **Save as proposal** with the **Changes to the diagram**, the **Links** and, if
   you deleted tasks, the **Links that will be removed**. Enter a **Proposal title** and, if
   needed, a **Description (optional)**, then **Send proposal**. The app then shows the process as
   it is in your proposal; the top left shows the proposal's number instead of `main`.

Did you delete a task that has an instruction? The dialog names the documents that lose their assignment. When a
document belongs to nothing else, decide whether to **Keep it for the department** or **Delete it**. A document you keep gets another step with
**Change details** on its page.

If you leave with unsaved changes, the app asks **Discard changes?**, and so does **Discard** in the
bar. **Back to the journey** returns to the process.

::: warning If your session ends while you draw
When the app says **Session ended**, choose **Keep editing**, then **Sign in in a new tab**. Signed
in there, come back to this tab and save: your changes are still on the page. If you sign in on the
page itself instead, they are lost.
:::

A process without a diagram, only a list of steps, is linked in its journey: click a step, choose
**Edit link** in its details, then system, role and data, and **Send proposal**. **Described in
process** is there as well.

Do you want a diagram of it? **Generate diagram** at the top of the process page opens the process editor, and **Generate diagram** there draws
one from the steps. Every step needs a role first. Check the drawing, then save it like any other change.

### Link a step to the process that describes it

Sometimes a step stands for a whole procedure: the goods receipt has the goods inspected, and Quality
describes the inspection in a process of its own. Do not describe it a second time. Link your step to
that process.

1. Click the task in the process editor, or the step and **Edit link** in a process without a diagram.
2. Under **Described in process**, open **Choose a process**. The list holds the other active
   processes, of every department. Search by the name of the process or the department, and choose it.
3. Keep the step's **System**, data and **Role**. They say what your step hands over and what it gets
   back. C4visual checks them as before, but it does not check them against the linked process.
4. Save as always. In the process editor the save names the linked process at the step.

**No process** in the same list removes the link. The process must exist already: the form does not
create it. If it is missing, ask the department it belongs to, or create it first when it is your own.

- *The diagram changes too.* The process editor draws a linked task as a BPMN call activity, with a
  thick border and a small plus sign, and counts **1 type changed** beside the link. Undo on the
  drawing takes back only the drawing: the link stays until you choose **No process**. Do that
  before you save, and the task gets its earlier type back. If the link was already saved when you
  opened the editor, the task becomes a plain task: set its type again if you need it.
- *Two warnings are possible.* The process leads back to itself through its links, or a step still
  names a process that is **Archived**. You can save all the same; choose another process, or remove
  the link.
- *The other department has nothing to do.* It sees your step under **Used by** on the page of its
  process.

Not every step needs this. Someone from another department doing one step needs only their role on
it, and a process that starts after yours is a follow-up. [Linked
processes](../model/linked-processes.md#which-one-fits) helps you choose.

## Write or correct an instruction

You write a work instruction or a test case right in C4visual, as in a word processor, with pictures from the clipboard.
What makes a text helpful is on one page: [Write an instruction that helps](write-instructions.md).

1. Choose **Write a document**: under **Instructions** in the navigation, on a process's page beside the diagram, or at
   the warning in **My area**. The process and the step are then filled in.
2. Enter a name under **Name** and choose the **Kind**. **Belongs to** holds the process and the step. **Add another
   place** takes a second one.
3. Start with headings, **Work instruction**, **Test case** or **Known error**, or just start writing. A dash or a
   number with a full stop at the start of a line begins a list.
4. Paste a screenshot with Ctrl+V, drag a file into the text or choose **Insert picture**. Say in a few words what the
   picture shows. Take pictures without names and customer data. A picture is a PNG, JPEG or WebP of up to 10 MB, unless your admin set another limit.
5. **Save …**, then **Save and approve**: the text applies at once, with your name as the approval. **Save as proposal**
   shows it to somebody else first.

*Correct a text:* open the document and choose **Edit**. **Change details** renames it or moves it to another step,
**Delete document** stands below the text. When somebody asks for changes to your proposal (a Rückfrage), **Change proposal** leads
back to your text, and the correction goes into the same proposal.

*A draft instead of an empty page:* where your admin has switched it on, **Draft with AI** writes a first text from your files, and **Revise with AI**
adapts one to a changed step ([Have the AI draft instructions and test cases](ai-drafts.md)).

If approving does not work, for example because `main` has just changed, your text is not lost: it waits as a proposal, and
the dialog says why. An Expert saves a text directly; it then reads **Taken over by … on …** until your department confirms it.

What you have not saved yet stays in this browser as a draft, until you sign out: that deletes it. When somebody else changed the text in the meantime,
C4visual shows both versions, and you decide which one counts.

::: tip A test case needs a table
Steps on the left, the expected result on the right. When it is missing, the editor says so. You can save all the same.
:::

## Approve an instruction

When somebody else proposes a text for your department, an Expert or a colleague, you decide whether it is right.

1. In **My area**, choose **Review and approve** under **To do**. Or open **Review** in the navigation: proposals that change nothing but documents carry **documents only**; **Documents
   only** under **Content** shows just these.
2. Open the proposal. **Changed documents** shows the text to read: what is new is underlined, what is gone is struck
   through, and a new picture stands beside the old one. **Whole text** shows all of it.
3. Is it right? **Approve**. The new version applies at once. Is a sentence unclear, choose **Request changes** and write
   your question. **Decline** closes the proposal and asks for the reason.

You do not see **Approve** when the proposal also changes something else, such as a step of the process. A line under the
title says who decides then.

### What an approval says

With **Approve** or **Save and approve** you say: *this text is right for the step as it is today.* From then on your name
and the date stand above the text, for everybody who reads it, and on every printout. An approval has no expiry date.

- *You may approve your own text.* C4visual keeps who wrote it and who approved it, and says so when that was one person.
- *Would a mistake be expensive or dangerous?* Then let a second person read the text. Choose **Save as proposal**: it asks the other
  key users of your department, or the Experts when there is no other one.
- *An Expert can accept a text as well.* It then reads **Taken over by … on …**: the text applies, but your department has
  not said yet that it is right. **Still valid** above the text says so.

## Confirm that an instruction still holds

When a step gets another system, another role or other data, its instructions say so by themselves: **Step changed since the
approval** (or **Step changed since the text was taken over**). Nothing is blocked, and the text stays in force. But somebody of your department should look at it.

1. Under **Instructions** choose your **Department** and then **Step changed**. The list shows the texts to check;
   **Test cases** beside it has its own.
2. Open one. The box above the text says what changed: **System: before … now …**, since when, and with which proposal.
3. *The text is still right?* Choose **Still valid**. Your name then stands above the text, and the box is gone.
   *It is not?* Choose **Edit** and correct it. The new text is approved for the step as it is now.

*When is **Still valid** right?* When you have read the text against the step and every sentence and every picture still
fits, for example because another role does the step now and the text names none. When the step runs in another system, the buttons and
pictures are rarely the same: then correct the text.

The same button stands above a text that an Expert took over. With it you approve the text for your department, also when no step changed.

If the text or the step changed while you were reading, C4visual does not take the click and shows you the new state.
A new version of a system's software changes no step, so it marks nothing: that you have to know yourself. If your
department has no key user, an Expert confirms, and the text stays **Taken over**.

## Work through the reports of readers

Readers say with **Wrong or missing?** where an instruction is wrong or lacking, without their name. Reports about your department's documents,
processes and steps come to you. They stand at their place: below the document, or beside the diagram at the foot of **Instructions**. If a
document no longer exists, its reports stand at the end of the page **Instructions**.

1. Read the report. It says on which day and in which version it was written, but not by whom, and you cannot ask back.
2. **Correct the document**, **Write a document** or **Edit process** leads straight to the change. While you write a
   document, the report stays in view.
3. **Done** settles it, **Dismiss** says that nothing needs to change. Once a text you wrote from a report is merged, C4visual asks whether
   the report is settled. It never closes one by itself. After a change of the process, choose **Done** yourself.

Behind the three dots, **Pass on …** sends a report to another department or to the Experts. **Delete for good …** removes it at once, for example
because a name stands in it. A closed report is deleted after 90 days.

When a scenario goes live or a proposal is merged, its open reports move along. Reports about systems, modules and interfaces go to the
Experts, and so do those of a department without a key user.

## Bring in Word files

Do your instructions lie on a drive as Word files? C4visual makes documents of up to 50 at once, with their
pictures. Nothing needs to be typed again. For a whole project, old `.doc` files or a new system read
[Bring your work instructions in](work-instructions.md) first.

1. Under **Instructions** in the navigation choose **Bring in Word files**. **The documents go to** names the version,
   `main` or a scenario; change it before you choose files.
2. **Choose files** and select them all, each up to 20 MB unless your admin set another limit. C4visual reads one after the other. A file it cannot read says why, for example
   because it is an old `.doc` file; the others go on.
3. Say what each becomes: the **Name**, the **Kind** and the department with its process and step. If the document is about
   the whole department, leave **No process**. To set several at once, mark them and use the bar above the table.
   Experts can also choose a **System** for a guide to it.
4. **Preview** shows the text as it will appear. **Missing in the text** lists what a Word file holds and a document does
   not, such as text boxes or footnotes.
5. Check the texts and pictures for names, customer data and passwords. C4visual takes a user name and a password out of the address of a link, and **Missing in the text** says so; an address that is written as plain text stays as it is. Texts stay in the version history for good.
6. **Propose 12 documents**. Each process and each department gets one proposal. You or another key user of the
   department [approve them](#approve-an-instruction), or an Expert accepts them. Then the documents stand at their process.
   Guides to systems are approved by an Expert.

If the department already has a document of the same name, the row says so: **Replace the text of the existing
document** or **Add it as another document**. If it is still waiting in an open proposal, the row links to it.

What could not be proposed stays in the table with its reason. Correct it and send it again. When you leave the page
the files in the table are discarded.

::: tip Correct a text afterwards
Easiest on the document's page with **Edit** ([Write or correct an instruction](#write-or-correct-an-instruction)).
Bringing in the Word file again replaces the text.
:::

## Link an instruction that lies in another system

Your instructions may stay where they are, for example in your document management. C4visual then shows them at the
right process and opens them there. Once your department has its first work instruction, **My area** tells you under
**To review** which of its processes on a value stream have none yet. Your admin can change that
([Warnings about missing work instructions](../operate/customization.md#warnings-about-missing-work-instructions)).

1. Choose **Link an existing document**: under **Instructions** in the navigation, on the page of a process beside the
   diagram, or at the warning in **My area**.
2. Enter the **Name** and the **Address in the other system**. Copy the address from your browser.
3. Choose the **Kind**, the **Process** and, if the document is about one step, the **Step**.
4. **Send proposal**. Once it is approved, by a key user of the department or an Expert, the document stands at the process, and a warning
   about it is gone.

## Delete a process

A process your department no longer wants, a test, a mistake or a duplicate, is deleted from its
page:

1. Open the process under **Processes** or **My processes** and choose **More actions** (⋯) › **Delete
   process**.
2. The dialog names the process and lists **What still names the process**: other processes that
   name it as a follow-up, declined the hand-off to it or link one of their steps to it.
   - Your own department's are taken along while **Also remove these references in <department>**
     is ticked. Without them the process cannot be deleted: the references would point nowhere. A
     step that was linked to it stays and only loses the link.
   - Another department's are listed with that department. It removes them itself; while they
     stand, the delete is refused, and the dialog says why.
3. **What ends with the process** shows what goes with it: its diagram, the capabilities it
   supports, its place on the value stream and the assignment of its documents. When a document belongs to
   nothing else, decide whether to **Keep it for the department** or **Delete it**; C4visual does not choose for you.
4. Check the **Change** and the **Proposal title**, then **Send proposal**. An Expert deletes the
   process when the proposal is merged; the review lists the diagram as a deleted file.

Experts and admins may also **Save** the delete at once. The process stays in the version history and in every
snapshot made before.

## Archive a process and restore it

A process your department no longer runs, but whose steps and history you want to keep, is
archived instead of deleted:

1. Open the process and choose **More actions** (⋯) › **Archive process**.
2. **What this means** says what happens: the process keeps its steps, its diagram and its
   history, but leaves the process list, the process map and the hand-offs. Processes that still
   name it as a follow-up are listed; they get a warning afterwards, and their department removes
   the follow-up or names another one. Processes with a step linked to it are listed too; they also
   get a warning, and their department links the step to another process or removes the link. A system
   that only this process names then counts as not used, and IT gets a hint about it.
3. Check the **Change** and the **Proposal title**, then **Send proposal**. Experts and admins may
   also **Save** at once.

An archived process keeps its page, marked **Archived**, and stays in the search. On
**Processes**, **Archived** below the process map lists your archived processes; **Restore** under
one, or **More actions** (⋯) › **Restore process** on its page, brings it back the same way. In the files an
archived process carries `lifecycle "end_of_life"` ([The .c4v language](../model/language.md#processes-and-bpmn)).

## Mark how far a process is agreed

Every process has a review status: how far its modelling has got, not whether it runs.

| Status | Means |
|---|---|
| **Draft** | Written down, not discussed yet; a process the interview creates starts here |
| **In review** | Being discussed with the department and IT |
| **Approved** | Agreed; the description matches how the department works |
| **Needs rework** | Discussed, and something has to change |

A process without one shows **no status**; it never counts as approved.

1. Open the process. The status chip sits in the header beside the process's other marks.
2. Click it (or reach it with <kbd>Tab</kbd> and press <kbd>Enter</kbd>) and choose a status, or
   **Remove the status**.
3. The status is saved at once, without a proposal, if you are a key user of the process's
   department, an Expert or an admin. A short line confirms it; **Undo** sets it back within
   10 seconds. Choosing **Approved** on `main` while the process still has open comments first asks
   whether to approve it anyway (**Approve anyway** or **Cancel**).

You set the status on `main` or on a scenario, in **Key user** or **Expert** mode. On a snapshot,
on a proposal and in **Management** mode the chip only shows the status.

This is the one change a key user saves without a proposal: it touches one value of one process
of your own department, and it is logged. **Status history** on the process page lists every
change with its date, the person and the old and new status, for everyone who can read the
process. An archived process gets no status. The process list shows each process's status and
filters by it, and the process map can colour its cards by it
([Read the process map](process-map.md#colour-the-map-by-status-lifecycle-or-department)).
In the files the status is `review_status` ([The .c4v language](../model/language.md#processes-and-bpmn)).

## Say who answers for a process

A process page says below the name who is responsible for it: a role or function such as *Head of Purchasing*. Whoever has a question or
wants something changed knows whom to turn to, and the [maturity score](process-map.md#read-the-maturity-score) counts it.

1. Open the process and choose **State it** or **Change** beside **Responsible:**.
2. Enter the role or function. The field suggests those that other processes name already, so that one role does not get two names.
   Do not enter a person's name: people change, and a name stays in the history for good.
3. As a key user you send it as a proposal; Experts and admins may also **Save** at once. An empty field removes it.

Key users do this for the processes of their own department, in **Key user** mode on `main` or on a scenario.
Which processes still lack it, the table **Where the processes stand** on the process map shows ([See what helps next](process-map.md#see-what-helps-next)).
In the files it is the property `business_owner` ([The .c4v language](../model/language.md#processes-and-bpmn)).

## Upload files

If you write your department's files yourself (`.c4v`, `.bpmn` and the `.md` texts of documents), you
can upload them. Most key users do not need this: the forms cover the usual changes.

1. **Upload** sits at the top of **Landscape**, **Diagnostics** and **Review**; in the command
   palette it is **Upload files**.
2. **Choose files**: single `.c4v`, `.bpmn` and `.md` files or a zip archive of the workspace. For
   single files, enter your department's folder under **Folder in the workspace**, for example
   `departments/vertrieb`, or a folder below it. A zip archive brings its own paths.
3. **Check** shows the **Files**, the **Changes to the model** and the **Diagnostics**.
4. Enter a **Proposal title** and, if needed, a **Description (optional)**, then **Send
   proposal**. **Other files** goes back to the choice.

| An upload … | |
|---|---|
| Stays in your departments | You upload only files under `departments/<your department>/`. A file elsewhere, such as under `catalog/`, makes the server refuse the whole upload. |
| Is text only | Every file must be a UTF-8 text file. Files outside the workspace are listed under **Ignored (outside the workspace)** and not taken over. |
| Leaves out a document it cannot store | The `.md` text of a document that is not UTF-8, is larger than 1 MiB or has a name that cannot be stored is left out and named with the reason. That goes for a name, too, that differs from another file only in upper and lower case. The other files are taken over all the same; when there are none, the upload is refused with the list. |
| Has a size limit | At most 20 MB and 2000 files, unless your administrator set other limits |
| Adds no new errors | Otherwise it cannot be sent: correct the files and check again. |

## Follow your proposals

**My proposals** shows your latest proposals, each with a status:

| Status | Means |
|---|---|
| **In review by IT** | IT has not decided yet |
| *Waits for approval by Sales* | It changes only documents, and the key users of that department can approve it |
| **Changes requested** | IT or a key user of the department has a question for you ([Answer a Rückfrage](#answer-a-rückfrage)) |
| **Accepted** | The change applies now; every view shows it |
| **Declined** | IT or a key user of the department closed it; the reason is on the proposal |
| **Withdrawn** | You closed it yourself |

Click a proposal: its page shows **What changes**, the **Check result**, the **Conversation** and
the **History**. **All in review** opens **Review** with every proposal you may read; **Mine** under
**Selection** shows only your own.

What you can do with your own open proposals:

- **Update**: when `main` has changed since you sent the proposal, a note offers it. It brings the
  new state into your proposal, and IT reviews it on that state. If both sides changed the same
  place, it shows **Conflict**: IT resolves that, you need not do anything.
- **Change proposal** opens My area as it is in your proposal. What you change there goes into the
  same proposal with **Add to proposal** instead of creating a new one; **New process**, the process
  editor and the upload work on it the same way.
- **Edit title** changes the title and the description, for example after a typo. What the proposal
  changes stays the same.
- **Withdraw** closes the proposal without merging it. This cannot be undone; for a new version,
  send a new proposal.

You can change, update, rename and withdraw only your own proposals. A proposal from a department
interview is amended only by IT; there you reply in the conversation.

## Answer a Rückfrage

When an Expert, or a key user of the department, has a question about your proposal, they mark their comment as a Rückfrage, a
request for changes.

1. In **My proposals** the proposal then carries **Changes requested** and, below it, who asked. An
   open Rückfrage stays in the list even when you have sent newer proposals since. If your IT has set
   up email, you also get a mail; you turn these mails off in the account menu (your initials, top
   right) under **Notifications**.
2. Open the proposal. Under the title it says who asked, with two buttons:
   - **Reply** opens the reply field under the **Conversation**. Write and click **Send**.
   - **Change proposal**, when the Rückfrage asks for a correction.
3. Your reply, a change or an update settles the Rückfrage: the proposal waits
   for its review again.

You can comment in the **Conversation** at any time: write the text, choose **The whole proposal**
or a changed element under **Refers to**, then **Comment**. **Edit** and **Delete** change or
remove your own comments. A closed proposal takes no more comments.

## Propose a KPI or a report

**KPIs and reports** in **My area** lists your department's KPIs and reports; each name opens its
page, and **Go to the KPIs** opens the KPI list for your department. Every KPI and report belongs to
one department; a KPI the whole company reads sits with Controlling or the management.

1. Click **Propose a KPI** or **Propose a report** on **KPIs and reports**, or choose that form
   under **Propose change**.
2. For a KPI, **Name** is the only field you must fill in. Add the **Definition** (what the number
   measures and how it is calculated), the **Unit**, the **Direction**, the **Target** and, one
   entry per line, **Other names**, **Caveats** and **Example questions**.
3. For a report: **Name**, the **Tool** it is built in (an IT system or a tool of your own, such as
   an Excel list), **KPIs** (**Add a KPI**: KPIs of any department), **Recipients** (**Add a
   recipient**: roles, external actors, departments) and the **Rhythm**, such as monthly, 3rd
   working day.
4. The preview shows what changes and the findings, such as a KPI without a definition. **Send
   proposal**.

::: tip What makes a KPI useful from the first day
- *One agreed definition*, the way management reads the number: what counts, what does not (credit
  notes, intercompany sales) and over which period. A KPI without a definition is a finding.
- *The other names.* If people also say Umsatz for your Nettoumsatz, enter Umsatz under **Other
  names**: the search finds the KPI by it, and a second KPI of that name in another department
  shows as a finding, so the two can agree on one.
- *A report on a tool of your own is fine.* A report built in an Excel list is recorded as such;
  that is a fact, not a fault.
:::

To correct the definition of an existing KPI or the description of a report, use [Correct a
description](#correct-a-description). For anything else, such as a KPI's target, write to IT in the
**Conversation** of a proposal.

For many KPIs at once, download the KPI handbook with **Download the KPI handbook (.xlsx)** at the
top of **KPIs**, fill in one row per KPI and give the file to IT. An Expert imports it.

## Propose and describe fields

**Our data** lists the master data groups your department maintains and the transaction data its
process steps write, each with its fields. For this data you propose new fields and describe
existing ones. IT keeps the type, the key, the references and the leading system; the form only
shows them.

1. Click **Propose a field** or **Describe a field** on **Our data** or under **Fields** on the
   data's page, or choose **Propose / describe a field** under **Propose change**.
2. Under **Data**, choose the group or the transaction data.
3. For a new field, **Name** is the only field you must fill in. Add the **Meaning**, the
   **Values** (one per line, such as `MB = Mechanical engineering`, or the code alone), **Other
   names** and **Caveats**.
4. For an existing field, choose **Describe an existing field** and the **Field**. Its meaning,
   values, other names and caveats are already in the form; change what is wrong. A value you empty
   is removed. Only what you change is proposed. A list the form cannot show unchanged (a code
   with an `=` in it, for example) is shown read-only; IT changes it in the editor.
5. **Send proposal**.

Add a field where a KPI, a report or an interface needs it, not for every column of a system. If a
group still shows only its attributes, an Expert turns them into fields first; you then describe
them.

## What IT takes care of

Some things key users deliberately do not change themselves; IT does:

- the catalog's systems, interfaces and master data, the leading system of a data group, a field's
  type, key and references, and who owns a system;
- the fields of data your department neither maintains nor writes;
- how a KPI is computed from data (the field it adds up, its date, its breakdown, filter or
  formula). Describe it in the **Definition**; an Expert links the KPI to the data, and its page then
  shows **Where does the number come from?**;
- importing the KPI handbook and field lists from a spreadsheet;
- whether a tool of your own goes into the catalog or is mapped to an existing system;
- conflicts between a proposal and the new state of `main`;
- merging and declining proposals.

If you miss one of these, write it as a **Message to IT (optional)** on a proposal or as a comment in
the **Conversation**.

## Where next

- [The department interview](interview.md): describe your department in a conversation instead of
  forms.
- [KPIs and where the numbers come from](kpis.md): how your KPIs appear once IT has linked them.
- [Review and decide](review-and-decide.md): what IT does with your proposal.
