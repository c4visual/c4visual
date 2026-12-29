# Review and decide (Experts)

<p class="lead">For Experts and admins: read a proposal's changes in the model, ask back, update it and merge or decline it; promote or map the departments' local tools; handle the proposals that come from an interview.</p>

Every change a key user makes, except a process's review status, and every change an Expert saves as
a proposal, waits on the page **Review** until an Expert merges or declines it. `main` stays unchanged until then. A
proposal that changes nothing but documents of one department may also be decided by a key user of that
department ([Who approved a text](../operate/documents.md#who-approved-a-text-is-visible-to-everyone)).

## Before you start

| | |
|---|---|
| *Your role* | Merging, declining, requesting changes, resolving conflicts and promoting or mapping local elements need the role Expert or admin. Key users may merge, decline and request changes only when a proposal changes nothing but documents of their own department. Everyone else reads the proposals and comments on them; key users also reply to a Rückfrage, change their own proposals and withdraw them. |
| *Expert mode* | Choose **Expert** under **View mode** at the top. Only this mode shows element keys, the files, a proposal's branch and commits and the panel **Merge**. An admin starts in **Management** mode, which offers no review action besides comments; an open proposal then reminds you: **To merge or decline, switch to Expert mode at the top.** |
| *Where proposals come from* | The column **Origin** says it: **Form** (a key user's guided form), **Process editor**, **Upload**, **Editor**, **Review** (a promote or map sent as a proposal), **MCP**, **Git** (a pushed `proposal/*` branch), **Interview**, **Scenario**, **Spreadsheet import**, **Word import** and **AI draft** (a draft from an idea of a value stream's AI review). |

## Find what waits for you

1. Open **Review** in the navigation; its badge counts what is new for you, without the proposals a department approves itself. The page has the tabs
   **Proposals**, **Local elements** and, for Experts and admins, **To do** (below, not in **Management** mode) and, while the AI assistant is on,
   **Interviews** (with the assistant off it stays as long as an invitation is still open, so you
   can revoke it). If your admin has set up email, a new proposal and an author's reply to your Rückfrage also reach you by mail;
   you turn these off in the account menu under **Notifications**. A proposal that a department approves goes to its key users instead; you get one mail if it
   runs into a conflict, or if somebody adds more than documents to it.
2. The list shows the open proposals of all departments, the most recently updated first, with
   **No.**, **Proposal**, **By**, **Departments**, **Origin**, **Target**, **Updated** and
   **Comments**; ● marks what you have not read yet. *Open · 5* and *Closed · 8* count the proposals
   under the other filters.
3. Narrow the list with **Status**, **Department**, **Content**, **Origin**, **Target** and **Selection**
   (**All**, **Mine**); **Reset filters** clears them.

**To do** lists what no department answers for: proposals and changed texts about systems and of departments without a key user, reports of readers about
systems and interfaces, document proposals whose conflict only you can resolve, and proposals for which the department has no second key user to look at them. It works like the list a department has in **My area**
([Work through what waits](keep-your-department-current.md#work-through-what-waits)).

It also lists the [knowledge sources](../model/knowledge-sources.md#keep-it-in-order) that need somebody. They belong to no version, so every
version shows them, and the weekly mail leaves them out:

- **Knowledge sources without a system**: neither `main` nor a scenario has the system or module any more. **Move** the source to another one, or
  **Delete** it. Deleting cannot be undone.
- **Knowledge sources: update**: an update failed, did not come to its end or is overdue, a new state waits for a decision, or the last update is
  longer ago than the source allows. **View** leads to the system.

A knowledge source follows its system when you rename, promote or map the system in the app. It does not follow a rename pushed
with git, and deleting a system does not delete its sources: both then stand here.

The status chips:

| Chip | Means |
|---|---|
| **In review** | Waits for you |
| **Changes requested** | Waits for the author |
| **Accepted**, **Declined**, **Withdrawn** | Closed and final |
| **Stale** | The target (`main` or a scenario) has moved since the proposal branched. It does not block a merge. |
| **Conflict** | The merge would conflict: [update the proposal](#update-a-proposal-and-resolve-conflicts) first |

## Read a proposal

The header names the proposal's number, title, target (*into main*) and author, with **Decline**,
**Request changes** and **Merge**. Below it:

| Panel | Shows |
|---|---|
| **Description** | The author's words. Titles, descriptions and comments are company data and never translated. |
| **Changed documents** | The text of each new or changed document, to read: new passages underlined, removed ones struck through, a changed picture beside the old one. A changed name, kind, address or step stands above it. **Whole text** shows the unchanged parts too. |
| **Changes to the model** | Each element under **New**, **Changed** or **Removed**, one line per changed field (old → new, added and removed items). A renamed ID shows as **Renamed**, one change; the references that only follow the new ID are not listed. A changed order of a property's values follows as a block of its own. |
| **Changes to the flow** | For a changed BPMN diagram, the proposed drawing (read-only) and its added, moved, renamed and relinked steps. A step newly linked to the process that describes it names that process; the process editor also draws it as a call activity, so its type changes with it ([Linked processes](../model/linked-processes.md)). |
| **Files** | The changed files, each **new**, **changed** or **deleted**. **Show changes** opens a read-only text comparison, comments and formatting included, between two fixed commits; **Open in editor** opens the file. |
| **Diagnostics** | The findings the merge would bring (**new**) and remove (**fixed**). A proposal with a new error cannot be merged. Click a finding's name to read what it means and how to fix it. |
| **Merge** | The merge check, such as *Checked against main, commit 3f2a91c*, **No conflicts**, **No new errors** |
| **Conversation**, **History** | The comments, and who created, changed, updated, merged or declined the proposal, with every commit |

**Open in the views** shows the landscape, journeys and matrices in the proposal's state; the version at the top left then reads `#12 · title` instead of `main`. **Affected documents** lists the
instructions, test cases and guides the proposal touches, and which are ready
([Which instructions are affected](scenarios.md#which-instructions-are-affected)).

## Comment and ask back

1. Under **Conversation** write the comment. **Refers to** chooses **The whole proposal** or one of
   the changed elements; the comment button on a row of **Changes to the model** preselects that
   element. **Comment** posts it.
2. To send the proposal back to its author, tick **Mark as changes requested** before **Comment**,
   or use **Request changes** in the header, which opens the same box with the tick set. The status
   becomes **Changes requested**, and the author sees your name on the proposal until they reply,
   add a commit or update it; any of these puts it back to **In review**.
3. Comments are plain text, up to 4000 characters. Everyone edits and deletes their own; admins
   delete any, also on a closed proposal. A closed proposal takes no new comments.

Viewers and management comment too: the conversation is the place to ask a department head before
you decide.

## Merge or decline

### Merge

When the panel shows **No conflicts** and **No new errors**, **Merge** in the header asks once,
*Merge proposal #12 into main?*, and names the target. While a Rückfrage is not answered yet, it
says so. **Merge** in that dialog writes one merge commit on the target; the proposal's own commits
keep their authors in the history. The status becomes **Accepted**, the views show the change at
once, and the audit log records it. No second approval is needed: the merging Expert is the
review.

When the proposal changes the text of a department's document, the dialog says so: the text then reads **Taken over by … on …**
until the department confirms it. If you would rather have the department decide, leave the proposal open; the line under the
title names it. Where your merge is the approval, for a guide to a system or because you are also a key user of the
department, the button reads **Approve**.

**Merge** is disabled while something stands in the way, and the reason stands beside it:

| Reason | What to do |
|---|---|
| **Waiting for the check** | Wait a moment; the merge check is running. |
| *Update first: conflict with main* | [Update the proposal](#update-a-proposal-and-resolve-conflicts) and resolve the conflict. |
| *Fix first: 1 new error on main* | The error is listed under **Diagnostics**. [Change the proposal](#change-a-proposal-yourself) or ask the author with a Rückfrage. |

A merge checks that neither the proposal nor the target moved while you were reading. If one did,
nothing is merged and the page says **The proposal has changed.** or **main has changed.** Read the
new state and merge again.

### Merge the proposals of a Word import together

Someone who brings in many Word files makes many proposals at once. If email is set up, you get one mail about those that no department approves itself, and its link opens
the list with only this import; the key users get one about theirs. **See the proposals** on the import page does the same.

1. Open one or two proposals and look at the texts and pictures.
2. Switch to **Expert** mode and mark the proposals in the list, or all with the box in the head of the table.
3. **Accept 8 proposals** asks once and names the target.

C4visual checks and accepts one after the other, each with its own merge commit and audit entry. One that is in
conflict or would bring an error stays open; the list says which and why. Only proposals that hold nothing but
documents have a box. If someone added another change to one, accept it on its own page.

### Take a merge back

**Accepted** is final: the app never rewrites history. To take a merge back, open the accepted
proposal in **Expert** mode and choose **Propose counter-change**. Its dialog shows what would
change now: the merge's changes reversed on the target's current state, so later changes stay.
**Create proposal** makes a new proposal `Counter-change of #12`, which you review and merge like
any other. The app makes it only when it can do so cleanly:

| The dialog says | Why, and what to do |
|---|---|
| **Not possible automatically.** with files | A later change touched the same lines (or the same `.bpmn` or document text). Make the opposite change by hand, in the **Editor** or as a new proposal. |
| **One text is not taken back:** with a file | The merge replaced or removed the text of a document that the app cannot store: it is not a UTF-8 text, is larger than 1 MB, or has a file name that is not allowed. It stays as it is on the target, and everything else is taken back. When nothing else is left, **Create proposal** stays disabled. If you need the earlier text, save it as UTF-8 and upload it. |
| **Nothing to take back** | The target no longer holds anything of the merge, for example after an earlier counter-change. |
| *Open counter-change #13* | One counter-change at a time: finish or close the open one first. |
| A list of new errors | A later change uses what the merge added. Change that first, or take the merge back by hand. |
| *… no longer exists.* | The target is gone (an archived scenario) or the merge commit is missing (a partial restore). Make the opposite change by hand. |

### Decline

**Decline** asks for a **Reason**, which the author sees on the proposal. Declining is final: the
proposal stays readable. Only the author withdraws a proposal; nobody withdraws an interview
proposal, Experts decline it.

### Edit the title

**Edit title** changes the title (up to 120 characters on one line) and the description of an open
proposal, for example when a pushed branch gave it its branch name. The author and every Expert or
admin can do this; on an interview proposal only Experts and admins. What the proposal changes
stays the same, and a merge takes the title as its commit subject. The audit log records who
changed which text, never the texts themselves.

## Update a proposal and resolve conflicts

**Update** brings the target's newer commits into the proposal: one merge commit on the proposal,
so the reviewed commits, the comments and the history stay as they are. The button sits in the
panel **Merge** whenever the proposal is stale.

- *Without a conflict* it runs at once, and the check runs again. Key users update their own
  proposals the same way, except interview proposals. When the result would have an error that
  neither side has on its own, nothing changes and the page says, for example, **The update would
  bring 1 new error.**, with the error. [Change the proposal](#change-a-proposal-yourself) so that it
  fits the target's new state, then update again. In **Expert** mode **Edit the files side by side**
  opens the update dialog with the files the errors point to, where you fix the merged result
  directly.
- *With a conflict* the panel shows, for example, **Conflict in 1 file** and lists each file as
  **changed on both sides** or **deleted on one side**. Only Experts and admins resolve conflicts;
  the author sees **This proposal needs an update.** and waits.

To resolve:

1. **Update** opens the dialog **Update proposal #12** with the files changed on both sides.
2. Choose a version for each: **Proposal's version** keeps the proposal's file, **Version from
   main** takes the target's, **Edit side by side** opens both next to each other to combine them by
   hand.
3. Side by side, keep what both sides added and remove every conflict marker (the lines with
   `<<<<<<<`, `|||||||` or `>>>>>>>`). A text that still holds markers is never saved; the dialog
   counts the files that still do.
4. A BPMN diagram is not merged as text: **Diagrams are not merged: choose a version.** Take one
   side, then redraw the other side's change in the process editor on the proposal. A binary file, a
   symbolic link or a file over 1 MiB is not merged either; the side you take is kept as it is.
5. The text of a document (a `.md` file, such as a work instruction) is never merged, even when the
   two changes stand in different paragraphs: you take one of the two whole texts. Nothing is
   selected for you. What you still need from the text you did not take, write into the document
   afterwards.
6. When an error sits in a file without a conflict (the proposal references a system that `main`
   removed, say), the dialog lists that file with **Merged result** and **Edit side by side**: fix
   the error in the merged version, and the check runs again. Such an edit never adds, deletes or
   moves a file. If it lies outside the author's department, a key user can no longer update or add
   to the proposal themselves.
7. **Update** checks the result against the target; a new error prevents it, and the dialog names
   it. Afterwards **Merge** is enabled.

When the dialog reports **The conflicts have changed.**, someone else updated meanwhile: **Reload
the conflicts** and decide again. **Already up to date.** means there is nothing to bring in.

Once you have chosen or edited something in the dialog, **Cancel**, Esc and a click beside the
dialog ask **Discard your choices?** first; **Keep editing** stays in the dialog. Esc inside the
comparison only closes its search or suggestion list, never the dialog. When the edited versions
are larger than the server accepts, the dialog names the limit; trying again changes nothing.
When the proposal or the target changes while you work in the dialog, your work stays and the
dialog says **The state has changed.**: **Keep my choices** carries it over to the new state,
**Discard and reload** starts there from the beginning.

::: tip Two proposals on the same file
Two proposals that add to the same place of one department file conflict as soon as the first is
merged. That is expected: merge the first, update the second, keep both additions.
:::

## Change a proposal yourself

Experts and admins may add commits to any open proposal, also one from a key user or an interview.
This is how you fix a small mistake instead of sending a Rückfrage, and how you amend an interview
proposal.

1. In the version list at the top left (**Choose a ref**), pick the proposal under **Proposals**,
   or use **Open in editor** under **Files**.
2. Change it as on `main`: in the **Editor**, the process editor (**Edit BPMN**) or with **Upload**.
   Each save writes one commit to the proposal, not to `main`, after the same **No new errors**
   check.
3. Back on the review page the commit appears under **History**, and the diff and check follow it.
   An open Rückfrage stays open: only the author's reply, commit or update ends it.

### Proposals from a scenario

**Propose for main** in the version list turns a whole scenario into one proposal for `main`; its
header says *from scenario/soll-2027*. The proposal is a copy of the scenario at that moment: fixes
after a Rückfrage go onto the proposal, later work in the scenario does not reach it, and the
scenario stays after the merge. See [Propose a scenario for main](scenarios.md#propose-a-scenario-for-main).

### Proposals from a spreadsheet import

**Save as proposal** in an Expert's import dialog turns a spreadsheet into one proposal with the
origin **Spreadsheet import**, titled after the file, such as *Import from systeme.xlsx*. It holds
every row the Expert included and the import could plan, up to 500 changes: new catalog systems,
interfaces and master data, changed fields and properties, added list items, consumers and
maintaining departments. It never deletes, clears, renames an ID, changes a leading system or an
interface's endpoints, or maps a local element. Review it like any proposal and fix single rows as
above; a corrected file is a new import. See [Import from spreadsheets](../model/import.md).

## Promote or map local elements

Departments describe tools, interfaces and data the catalog does not know yet as *local* elements
(shadow IT). They stay review items until an Expert promotes them to the catalog or maps them to a
catalog element that exists.

1. Open the tab **Local elements**. It groups them by department, each with its kind (**Local
   system**, **Local interface**, **Local master data**, **Local transaction data**), **Used by**,
   **References** and **Findings**. *looks like …* names a catalog element with a similar name:
   often the one the department meant.
2. The tab works on the version you have open. On `main` and on scenarios both actions write one
   commit there; on a proposal they add a commit to it. On a snapshot they are disabled.

### Promote

**Promote to catalog** turns the local element into a catalog element.

1. **Target file** preselects the catalog file for its kind; **New catalog file …** takes a new
   path under `catalog/`.
2. **Id in the catalog** suggests the ID without the department, and another one if it is taken.
   Comments and references follow the new ID.
3. A catalog element may not refer to local elements. When it does, **Local elements it refers to**
   lists them, and *Promote as well* takes them along.
4. **Diagnostics** shows what the promote changes. **Promote** commits it; **Send as proposal**
   with a **Proposal title** sends it into review instead. Both are disabled while the result would
   have a new error. A local element declared more than once cannot be promoted; remove the other
   copies first.

### Map

**Map to existing element** replaces the local element with a catalog element that exists.

1. **Target** offers the catalog elements of the same kind; one with a similar name is suggested.
2. *References that are rewritten* lists every place that now points at the catalog element; the
   local declaration goes. Its fields go to the catalog element's field of the same ID, and ones it
   lacks move into it.
3. **Map** commits it; **Send as proposal** sends it into review. The dialog refuses, with the
   reason, when the target is of another kind, when other elements refer to parts of the local
   element, when an element of the same name in the department would hide the new reference, or
   when the local element is declared more than once.

A proposal that brings new local elements can be cleaned up before it is merged: open it in the
version list, promote or map on its tab **Local elements**, then merge it.

## Review interview proposals

With the interview assistant switched on by an admin, a department head describes their department
in a chat, and the result arrives as one proposal for that department, authored by the assistant on
behalf of the person. What the person sees is in [The department interview](interview.md), which you
can hand to them.

### Invite

The tab **Interviews** lists **Invitations and interviews**.

1. **Invite** opens **Invite to an interview**. Name the person by a known account or by the
   email address of their company sign-in, choose the **Department** and, for an interview about
   one process, the **Process (optional)**. Optionally set a **Focus** and a short note: the
   assistant asks about those areas first. **Invite** creates the invitation and shows how long it
   is valid; with email set up, the person gets an invitation email. Every step and focus is in the
   [interview guide](interview.md#invite-to-an-interview-experts).
2. The status follows the interview: **Invited**, **Active**, **Paused**, **Submitted**,
   **Expired**, **Not continued**, **Revoked**. An invitation by email address waits under
   **Awaiting first sign-in** until the person first signs in. **Revoke** ends an invitation that
   is no longer wanted.
3. Interviews always refer to `main`. A key user may also start one for their own department. Two
   people interviewed about the same department send two proposals.

### Review

An interview proposal has the origin **Interview** and the chip **from the interview**. Its
description names the department, the date and the focus. Review it like any other, plus the panel
**From the interview**:

| Part | Shows |
|---|---|
| **Stored changes** | What the person confirmed before sending, in plain words |
| **Open points** | What the interview left unclear. Settle these before merging. |
| **Free text — review carefully** | Text the assistant wrote directly into the department's `.c4v` file where no guided edit fits. It passed the **No new errors** check, but read it line by line. |
| **Interview transcript (read only)** | The chat itself, for Experts and admins until the install deletes it (by default 90 days after the proposal is merged or declined), and for the interviewed person while the proposal is open |

After the conversation is deleted, the panel says so and still shows the other parts. The summary of the changes and the open points stay with the proposal without a time limit.

The interviewed person reads and replies only; they cannot change the files or withdraw the
proposal. So you do the rest:

1. Answer a question, or ask one with **Request changes**; the person replies in the conversation.
2. Amend the files yourself ([Change a proposal yourself](#change-a-proposal-yourself)): fix the
   free text in the **Editor**, refine a generated diagram with **Edit BPMN**, promote or map the
   local tools the interview found.
3. **Update** and resolve conflicts as for any proposal; a second interview of the same department
   usually conflicts with the first after it is merged.
4. **Merge**, or **Decline** with a reason. Either ends the person's access to the proposal.

## Look after the guides to systems

A department looks after its own instructions. The guides to systems are yours, with their known errors and settings.

1. *Write one:* open the page of the system and choose **Write a document**. When you save it directly, that counts as the approval: the
   guide reads **Approved by … on …**. You can also bring in a Word file and choose the **System**. That makes a proposal, and accepting it is
   the approval.
2. *Check one:* when a system gets another name or reaches another phase of its lifecycle, its guides read **System changed since the
   approval**. If the text is still right, choose **Still valid**. If not, **Edit** it.
3. *Answer the readers:* reports about systems, modules and interfaces come to you, and so do those of a department without a key user.
   They stand on the page they are about and under **To do** in **Review**. How to settle one is in
   [Work through the reports of readers](keep-your-department-current.md#work-through-the-reports-of-readers).

## Work through the comments on processes

Reviews of a process with its key users leave comments on the process page
([Note remarks during a review](read-the-architecture.md#note-remarks-during-a-review)). They
change nothing in the model; **Comments** on **Architecture** gathers them for Experts and admins.

1. Open **Architecture** › **Comments** (on `main`; the command palette finds it too). One row per
   comment: the process, the step, **Kind**, **State**, the comment, who wrote it and when, the
   department, the stages, **Process changed since** (or that the process was removed or
   archived) and the number of replies. **Open** opens the comment's process.
2. **Filters** narrows the rows by value stream, stage, department, process, kind, state, author,
   the days written and **Only processes changed since**. The filters are part of the address.
3. **Per process** and **Per stage** count the shown comments and how many of them are open.
4. **Export** saves exactly the shown rows as CSV or a workbook. A comment that starts like a
   formula is written with a leading apostrophe, so a spreadsheet never runs it.

Turn a comment into a change with a proposal of your own, then set its state to **done** on the
process page; **rejected** says it will not be done. MCP clients read the same list with
`list_process_comments` ([MCP tools](../model/expert-tools.md)).

## Who may do what

| Action | Viewer | Key user | Expert, admin |
|---|:-:|:-:|:-:|
| Read proposals, comment, edit and delete own comments | ✓ | ✓ | ✓ |
| Add commits, update without conflicts | | Own proposals (not from an interview), own department | ✓ |
| Withdraw | | Own proposals (not from an interview) | Own proposals (not from an interview) |
| Edit title and description | | Own proposals (not from an interview) | ✓ |
| Request changes, decline, merge | | Only documents of own department | ✓ |
| Resolve conflicts | | | ✓ |
| Promote and map local elements | | | ✓ |
| Invite to an interview | | | ✓ |
| Delete anyone's comment | | | Admin |
| Comment on processes and steps, reply | ✓ | ✓ | ✓ |
| Set a process comment's state | | Processes of own department | ✓ |
| Set a process's review status, without a proposal | | Processes of own department | ✓ |
| Open the overview **Comments** (everyone may read the comments themselves) | | | ✓ |
| Report with **Wrong or missing?** without a name | ✓ | ✓ | ✓ |
| Read, settle, pass on and delete those reports | | Own department | ✓ |

The server enforces these rules, whatever the view mode shows. An API token with the scopes read and
propose never merges, declines or resolves, also for an Expert.

## Where next

- [Scenarios: Ist and Soll](scenarios.md): plan a to-be state and propose it for `main`.
- [Editor, git, VS Code and MCP](../model/expert-tools.md): the Expert's other tools.
- [Import from spreadsheets](../model/import.md): bring system lists and matrices in.
