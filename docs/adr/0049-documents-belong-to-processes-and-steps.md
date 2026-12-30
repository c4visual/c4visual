# ADR-0049: Documents belong to processes and steps

- **Status:** Accepted (the owner merges it before the language work, #554)
- **Date:** 2026-12-26
- **Builds on:** [ADR-0002](0002-own-dsl-with-langium.md) (minor versions only add),
  [ADR-0003](0003-catalog-departments-local-elements.md) (the catalog is IT's, a department owns its
  folder), [ADR-0006](0006-bpmn-files-and-bpmn-js.md) (links live in the DSL by BPMN element id),
  [ADR-0008](0008-roles-department-scope-oidc.md) (roles and department scope),
  [ADR-0025](0025-bpmn-modeler-saves.md) (a file that merges whole),
  [ADR-0040](0040-business-data-model.md) (soft keywords),
  [ADR-0044](0044-comments-on-processes-are-app-data.md) (app data anchored by key) and
  [ADR-0048](0048-a-step-calls-a-process.md) (a step calls a process)
- **Amends:** [ADR-0004](0004-app-managed-git-repository.md) and [ADR-0021](0021-one-write-path.md)
  (Markdown files as a third kind of workspace file; pictures and approvals in PostgreSQL) and
  [ADR-0048](0048-a-step-calls-a-process.md) (a work instruction can stand at its step). Their updates
  of 2026-12-26 say what changes. The later stories update
  [ADR-0022](0022-semantic-edit-operations.md) and [ADR-0025](0025-bpmn-modeler-saves.md) (#562) and
  [ADR-0023](0023-change-proposal-workflow.md) (#553)
- **Amended:** 2026-12-27 by [ADR-0050](0050-missing-instruction-warning-follows-the-department.md):
  C4V-DOC-006 appears only where the department has a work instruction of its own, or where the settings ask
  for it (section 8; see [Update 2026-12-27](#update-2026-12-27-who-gets-c4v-doc-006))
- **Updated:** 2026-12-27, a text is approved for a state of its step
  ([below](#update-2026-12-27-approved-for-this-state-of-the-step))
- **Updated:** 2026-12-27, with an API token over REST a text is only taken over
  ([below](#update-2026-12-27-an-api-token-gives-nobodys-word))
- **Updated:** 2026-12-30, the demo company brings four approvals that no person gave
  ([below](#update-2026-12-30-the-demo-company-brings-approvals-of-its-own))
- **Updated:** 2026-12-29, the one form in which the editor writes a text
  ([below](#update-2026-12-29-the-editor-writes-one-form))

## Context

A process says what happens and who does it. It does not say how to do a step in the system, or how to
test the step after a change. Those texts live in Word files on a network drive. Nobody finds them,
nobody knows which one is right, and when the ERP changes nobody knows which ones are wrong.

The forces:

- **Found at the step.** Whoever reads the process wants the instruction of this step, not a folder.
- **Ownership.** The department that does the work answers for the text, as for its processes. IT answers
  for texts about its systems.
- **Trust.** A reader must see whether the department stands behind a text or only received it.
- **Two truths at once.** While an ERP is replaced, the text for the old system stays valid until the
  go-live, and the text for the new one is written beside it.
- **Personal data.** Screenshots show names and addresses. Git never forgets.
- **Existing installs.** An upgrade must not break a workspace, stop a repository from loading or refuse
  a save that worked before.

## Decision

### 1. `document` declares a text and says what it belongs to

```c4v
document bestellung_anlegen "Bestellung im ERP anlegen" {
  kind work_instruction
  file "anleitungen/bestellung-anlegen.md"
  describes p2p step "bestellen"
}
```

- A document in a department block has the `kind` `work_instruction` (Arbeitsanweisung) or `test_case`
  (Testfall). One in the catalog has the kind `system_guide` (Systemanleitung, section 4).
- `kind` is required, and so is exactly one of `file` and `url`. `url`, a common attribute elsewhere,
  is here the address of a text that stays in another system, such as a controlled document system.
- **The `.c4v` file says what the document is and what it belongs to. The Markdown file holds only its
  text**, without front matter. So no fact stands in two places, and the compile never reads a text.
- The key is `document:<department>.<id>`, in the catalog `document:<id>`. It does not depend on the
  file, so it stays when the file moves. Links, QR codes and approvals use the key.
- A document without a `describes` line belongs to the department as a whole ("log in to the ERP",
  "search for a part").
- **New soft keywords** (ADR-0040 §1): `describes`, `document` and `file`, written as spec 1.6. `kind`,
  `url`, `step` and `interface` are words of spec 1.0. The reserved words stay at 57.
- A missing `kind` is C4V-SYN-001 at the document: the statement is incomplete. As with every syntax
  error, no form and no rename edits that file until the line is there (spec §2). The gate keeps such a
  file out of `main` and the scenarios.

### 2. `<process> step "<step id>"` is the address of a step

`describes <process>` names a whole process, `describes <process> step "<step id>"` one step of it.

- **Steps have no key of their own.** Their ids are unique within a process only, so the process and the
  step id name a step together, with and without BPMN. Every later statement that links to a step uses
  this form. Comments keep the wider anchor of [ADR-0044](0044-comments-on-processes-are-app-data.md)
  (any flow node of the drawing), since they are no statement of the language.
- **The step id is always written in quotes.** One way to write an address, for every BPMN id. An
  unfinished line never takes the next line's keyword as the id. A later minor version may allow the bare
  id; the reverse would break files.
- **A drawn task is a step**, also without a `step` in the `.c4v` file: a department draws first and
  links later. A task is what the BPMN coverage counts: a task of any kind, a call activity or a
  collapsed sub-process. An event, a gateway or an expanded sub-process counts only while a `step`
  declares it.
- **Only processes of the own department.** A step that another department describes in full is a linked
  process (`calls`, ADR-0048), and that process carries the document. This keeps a department's
  documents, their approval and the deletion of a process inside one department. A process of another
  department is C4V-REF-001 here: this position sees the own department's processes only. The line stays in
  the model as written, but relates nothing: process ids are global, so its text can be the key of a process
  that exists.
- Any number of `describes` lines. The same target written twice counts once, without a finding.
- **Moving a process to another department** is a change by hand; the app has no operation for it. Its
  documents and their files must move too, because `describes` and `file` stay inside one department. The
  gate refuses what is left behind. The documents get new keys, and a move by hand records no rename, so
  their earlier approvals are not found.

### 3. When a step or a process goes

- Removing a described step or process, in a form or in the process editor, removes its `describes` line
  **in the same save**. Nobody has to ask for it: unlike `triggers`, `notTriggers` or `calls`, the line
  always lies in the same department.
- **A step is gone when neither the `.c4v` file nor the drawing has it.** So removing only the links of a
  drawn task keeps the line. When the `bpmn` file a process names is missing or cannot be read, nobody
  knows its tasks: then no line is removed because of it, and none is reported. A process without `bpmn`
  has the steps of the `.c4v` file only.
- When the line was the document's last one, **the person decides** whether the document stays for the
  department or goes too. Nothing is preselected (#562). Losing an instruction and keeping an outdated
  one are both mistakes that a default would hide. A request without the answer is refused and names the
  documents. Two places cannot ask and give the answer themselves, "it stays", because nothing is lost that
  way: the interview, whose proposal names the document for the review, and „Prozess löschen“ in the text
  editor and VS Code.
- Archiving a process keeps the lines and gives C4V-DOC-003.

### 4. Documents about systems

- A document in the catalog has the kind `system_guide`: how something is set up, known errors and what
  helps. Its file lies below `catalog/`.
- `describes <system>` names a system or a module. **`describes interface <interface>`** names an
  interface. A system and an interface may share an id, because they have different namespaces, and a
  bare id could then mean either. `interface` is a reserved word, so the form is never ambiguous.
- Only catalog elements. A `local` system or interface is a wrong kind (C4V-REF-002) until an Expert
  takes it into the catalog. The catalog must not depend on a department's element; until then the text
  stands at a step or at the department.
- Without a `describes` line it belongs to the systems as a whole.
- IT owns it like the rest of the catalog: Experts write and approve it.

### 5. Markdown files are the third kind of workspace file

- `*.md` below `departments/<id>/` and `catalog/` is a workspace file and passes the one write path of
  ADR-0021 like `.c4v` and `.bpmn` files: same path rules, limits per change, gate, audit, mirror. The
  extension is written in lower case, and `<id>` is a department id. **Every other `.md` file** (a
  README in the root) keeps today's behaviour: ignored when read, never written by the app.
- `file` is relative to the declaring `.c4v` file, as `bpmn` is, and **stays inside its own area**: the
  department's folder, or `catalog/` for the catalog. A path that leaves it, does not end in `.md` or
  names no file is C4V-DOC-001. This is stricter than `bpmn`, whose file may lie elsewhere: who may
  propose, approve and delete a text follows from its folder.
- Several documents may name one file. It is deleted with the last of them.
- **The text is no compile input.** The compile gets the list of the files with their content ids. The
  content id is the git blob id of the stored text (UTF-8, no BOM, LF). A changed text shows as a changed
  document in every comparison, without 500 texts in every compile.
- **The editor writes one form of Markdown.** Its first save of a text that was written elsewhere brings the whole text into it; what
  readers see stays the same ([update 2026-12-29](#update-2026-12-29-the-editor-writes-one-form)). Nothing else reformats a text.
- One text holds at most 1 MiB, the size up to which a refresh shows a conflicting text today (ADR-0023).
- **A bad file never stops the model.** A Markdown file that is not UTF-8, is too large or has a name the
  server would refuse is marked as unreadable (C4V-DOC-005); the model and all other files load. Only a
  change that writes such a file is refused. This differs from `.c4v` and `.bpmn` on purpose. Repositories
  adopted or restored before spec 1.6 may hold such files, which were ignored until now.
- **Nor does it stop an upload.** An upload leaves out a Markdown file it cannot store and lists it with
  the reason, as it listed every Markdown file before; the rest is saved. When a document names that file,
  the gate refuses the upload as for any missing file.
- **A text is never merged line by line.** When both sides changed it, a person takes one of two whole
  texts, as for a `.bpmn` (ADR-0025), also where git could merge the lines. A correction for the old
  system would otherwise slip into the text approved for the new one, and nobody would have read the
  mix. The costs: two corrections in different paragraphs need a decision, and the counter-change of a
  merged proposal (ADR-0023) is refused once a later change touched the same text.
- **A merge made in a git client** and pushed counts as the text of the person who pushed it, because the
  server cannot see how it was made. When a scenario was updated from `main`, the app can still tell which
  documents had changed on both sides and which text was taken (#553).
- **The Markdown is a closed subset:** headings, paragraphs, bold and italic, lists, task lists, tables,
  quotes, code, links and pictures. Raw HTML is shown as text, never rendered.
- **A test case** is Markdown with fixed sections: starting state, test data and a table of steps with
  their expected results. The app offers them as a template and tells the author when the table is
  missing. No diagnostic reads a text.

### 6. Pictures live in PostgreSQL

- A picture is stored in PostgreSQL, once per content. Its address is the SHA-256 of its stored content,
  after details such as place and device were removed. The Markdown names it as
  `![<alternative text>](picture:<64 hexadecimal digits>)`. No other source is loaded.
- **Why not in git:** ADR-0004 keeps large binaries out of the repository, and every clone and the mirror
  would carry them. Above all, a picture that shows personal data must be deletable for good; git keeps
  every version.
- **The cost:** a restore from the repository alone brings the texts back without their pictures. The
  dump of the database holds them; the archive of #557 gives texts and pictures together.
- **Texts have the limit pictures avoid.** Git keeps every version, so a name written into a document
  cannot be deleted for good. The import and the editor say so before saving.

### 7. What approved means

- **The version on `main` is the published version.** Documents have no status in git. The app derives
  and shows it.
- A document reads **„Freigegeben von …“** (approved by) when a KeyUser of the owning department merged
  or confirmed its text, or when an Expert did so for a document about a system. A text an Expert merged
  or committed for a department reads **„Übernommen von …“** (taken over by): it is in, but the
  department has not said that it is right.
- **Whose word counts.** An admin counts as an Expert. An Expert or admin who also holds the KeyUser role
  for the owning department counts as its KeyUser. The roles are those C4visual knew at that moment,
  which for a company login are those of the last sign-in. A login session and a git push count, an API token over REST
  does not ([update](#update-2026-12-27-an-api-token-gives-nobodys-word)).
- In release 0.6.0 only Experts and admins merged, so most texts of a department read „Übernommen von …“. Since 0.6.1
  the KeyUsers of the department merge a proposal that changes nothing but its documents
  ([ADR-0051](0051-departments-approve-their-own-documents.md), #569).
- **What is recorded.** Whenever a text is new or changes on `main` or in a scenario, through any channel,
  the app records who merged, committed or confirmed it, whether that reads „Freigegeben“ or „Übernommen“,
  and the facts below. From here on, "approval" means this record, of either kind.
- **A document with `url`** has no text here, so it has no approval and no facts. The other system says
  whether it is valid.
- **An approval belongs to a text and to the facts of its step at that moment.** The facts:

  | Described | Facts |
  |---|---|
  | A step | Name; who performs it (role, actor or department, the step's own or its lane's); system or module; data read and written; interfaces; by hand or not; the called process |
  | A drawn task without a `step` | Name; who performs its lane |
  | A process | The list of its steps with these facts. A changed order alone is no fact |
  | A system, module or interface | Its name and, where it has one, its `lifecycle` |
  | Nothing | None |

  The drawing, the layout and comments in the code are no facts: moving a shape makes no instruction
  wrong.
- **Facts are stored from the first merge on**, although nothing compares them before 0.6.1. A text
  brought in now must be comparable later. Computing the facts afterwards would mean compiling old
  versions with a newer compiler, and git does not say which role a person had that day.
- They are stored **whenever the text changes and whenever the `describes` lines change**. A text that is
  attached to a step later keeps its approval; its comparison starts with the facts of that day.
- **An approval counts in a version only when that version contains its commit.** So one text can be
  approved for today's step on `main` and for the new step in a scenario. Of several that count,
  „Freigegeben“ goes before „Übernommen“; among equals the latest counts.
- **A text without a record** gets one from its commit: after a crash between commit and record, in an
  adopted or restored repository, and for the demo company beside real data
  ([ADR-0035](0035-read-only-demo-refs.md)). It always reads „Übernommen“, also for a system
  guide, because git does not say which role the person had. It carries a name only where the commit's
  author is a person of this install. Only a commit that `main`, a scenario, a snapshot or a demo ref
  contains gets one, never one that only a proposal holds.
- **Approvals and facts are app data** in PostgreSQL, like comments and proposals. Records are never
  rewritten, because a scenario may have the old key while `main` has the new one. When the app looks up an
  approval, it follows the recorded renames and moves, as the „Statusverlauf“ does
  ([ADR-0046](0046-keyusers-commit-process-review-status.md)).
- **The cost:** a restore from the repository alone brings the texts back without who approved them; they
  get records as above. The list of the renames the app recorded is lost too, so the history of a renamed
  document starts at its rename.
- **The record names a person and does not expire**, unlike the audit log, because a print must still say
  who approved it. The security overview and the guide for admins say so.
- The review status of a process (`review_status`, „Abgestimmt“) is something else: it says how far the
  modelling is, and it stays in the model.

### 8. Findings

| Code | Severity | Rule |
|---|---|---|
| C4V-DOC-001 | error | The `file` does not exist in the document's own area; or the document has neither `file` nor `url`, or both |
| C4V-DOC-002 | info | A Markdown file below `departments/<id>/` or `catalog/` that no document names |
| C4V-DOC-003 | warning | A document describes an archived process |
| C4V-DOC-004 | warning | A `describes` line names a step that neither the `.c4v` file nor the drawing has; silent while the `bpmn` file the process names is missing or cannot be read |
| C4V-DOC-005 | warning | A Markdown file there that cannot be read; then the only finding about the file |
| C4V-DOC-006 | warning | A process on a stage of a value stream has no work instruction, neither for itself nor for a step |

- C4V-DOC-004 is a warning, although a broken step link (C4V-PR-002) is an error: no analysis rests on
  it, and it must not block a change of the process.
- **C4V-DOC-006** is reported once per process that is not archived, whatever its category. An
  instruction linked with `url` counts, and so does one of a process that a step calls. A test case alone
  does not. By default only the processes of a department that has a work instruction of its own get it;
  `workInstructionWarnings` in `c4visual.json` says otherwise for the company or one department
  ([ADR-0050](0050-missing-instruction-warning-follows-the-department.md)).
- **The AI gets no C4V-DOC finding** in this version, neither in the review of a value stream
  ([ADR-0045](0045-value-stream-ai-review-report.md)) nor in the interview
  ([ADR-0017](0017-interview-assistant.md)). They say nothing about the design of a process, and an existing
  install sends no more to its provider than before (#556).

**New findings after an upgrade.** Spec 1.3 to 1.5 promised that an existing workspace keeps exactly its
findings. Spec 1.6 does not:

- **C4V-DOC-006** appeared in 0.6.0 also where no document existed yet, on every process of a value stream.
  From spec 1.7 an existing workspace without a work instruction does not get it, unless it asks for it
  ([ADR-0050](0050-missing-instruction-warning-follows-the-department.md)). It stays limited to the value
  streams, the processes a company has already called important.
- **C4V-DOC-002 and C4V-DOC-005** appear where Markdown files already lie below a department's folder or
  `catalog/`. No channel of the app could write one, so on a server only an adopted or restored repository
  has them. A folder checked with the CLI or VS Code may hold them as well.
- **This keeps the compatibility promise** (ADR-0002): a minor version may add diagnostics, every file
  keeps its meaning, and none of the three is an error. So they block no save, proposal, merge or push. A script
  that runs `c4visual validate` or `build` with `--max-warnings` can fail after the upgrade; the release
  notes say so first (#567).

### 9. Five questions for everything that attaches to a step

More will attach to a step later. Each ADR that adds something answers five questions. For documents:

| Question | Documents |
|---|---|
| Where does it attach? | At a process, or at a step by the address of section 2; about systems at a system, module or interface |
| Which department or role answers for it? | The department that owns the process; IT in the catalog |
| What makes it valid? | The version on `main`, with an approval for its text and the facts of its step; for a document with `url`, the other system |
| When does it end? | With its declaration. No expiry date; from 0.6.1 it says by itself that its step has changed |
| How is a mistake reported? | In 0.6.0 as a comment on the process or step on `main` (ADR-0044); for a system guide or a document of the whole department there is no way yet. From 0.6.1 on at the document, step or system itself, without a name ([ADR-0052](0052-readers-report-mistakes-without-a-name.md)) |

## Not in this version

- Documents of one department at a step of another one, other than through a linked process.
- Management of translations: a text in another language is a document of its own on the same step.
- The mark that a step has changed since the approval (0.6.1).
- Read confirmations, training records, expiry dates, document numbers, Word layout, electronic
  signatures. **C4visual does not replace a controlled document system.** A document kept there is linked
  with `url`.

## Update 2026-12-27 (who gets C4V-DOC-006)

Update 2026-12-27 ([ADR-0050](0050-missing-instruction-warning-follows-the-department.md), spec 1.7, #604):
section 8 decided that C4V-DOC-006 appears on every process of a value stream without a work instruction,
also where no document exists yet. ADR-0050 reverses this.

- **Now:** a department gets the warning once it has a work instruction of its own. The company, or an entry
  for one department, can say *always* or *never* instead.
- **Before:** "The gap is the finding: shown only after the first document, it would stay hidden in the
  companies that need it most."
- **Why:** a warning about something a department does not do teaches people to skip warnings.
- Which process lacks an instruction, the severity, the message and the other C4V-DOC findings stay. The page
  of such a process still says that it has no work instruction.

## Update 2026-12-27 (approved for this state of the step)

Update 2026-12-27 (release 0.6.1, #571): the facts stored since 0.6.0 are compared, so a text says by itself that its
step has changed. This extends section 7 and corrects one of its rules.

- **The mark** „Schritt seit der Freigabe geändert“ (or „… der Übernahme …“, „System …“ for the catalog) stands on a text
  whose facts are different now. It is derived from the stored facts, the open version and the recorded renames, is no
  finding and blocks nothing. A step that is gone is a change. One the document merely gave up is none, so giving a line up while
  its step is still there is recorded too.
- **„Gilt weiterhin“** is a confirmation: person, time, text, the present facts and the head commit of the version it was
  given on. Confirmations are app data like approvals and stand beside them; no approval is rewritten. It counts as the
  department's word from its KeyUser and as IT's from an Expert for the catalog. For a department without a KeyUser
  (ADR-0051 §4) an Expert's confirmation reads „Übernommen“.
- **Which one counts:** of the approvals and confirmations whose commit a version contains, one that was given for the
  present facts goes first. Only among those, or when none fits, does „Freigegeben“ go before „Übernommen“, then the latest. Before,
  that order applied to all of them, so a text approved for the old step hid the word given for the new one.
- **Why not a new version instead of a click:** the text did not change, and git would hold a commit that says nothing.
- **Why not in git:** it is a person's word like the approval, with the same cost: a restore from the repository alone loses it, and marks
  can come back.
- A new release may learn new kinds of facts. A stored record that does not know a kind must not be compared for it,
  or every text would be marked after the upgrade.

## Update 2026-12-27 (an API token gives nobody's word)

Update 2026-12-27 (release 0.6.1, #627): section 7 did not say what a commit or a merge over REST with an API token records when
the token's owner is a KeyUser of the department, or an Expert for a document of the catalog. The app recorded „Freigegeben“, with nothing
that names the token.

- **Now:** it records „Übernommen von …“ with the owner's name. Only a login session gives the department's word, or IT's, as for „Gilt
  weiterhin“ and for a KeyUser's merge ([ADR-0051](0051-departments-approve-their-own-documents.md) §2).
- **Why:** behind a token stands a script or an AI as often as a person, and „Freigegeben“ says that somebody read the text.
- **A git push stays as it is** (sections 5 and 7): it also comes with a token, but a person pushes what they wrote or merged, and
  the page marks it as „per git“.
- MCP never commits or merges, so it records nothing. Should it ever reach a branch, the text is taken over.
- **What is stored stays**, also a text recorded as „Freigegeben“ through a token before. The KeyUser turns a text that was taken over
  into an approved one with one click („Gilt weiterhin“).
- One function says whose word approves, for the record, for „Gilt weiterhin“ and for what a proposal tells its reader before the merge
  (`approval.approves`).

## Update 2026-12-29 (the editor writes one form)

So since 0.6.1 (#568), and until now only in a note of the web app; settled with the owner on 2026-12-29. A `.c4v` file keeps its
author's formatting in every edit. A text does not, once it is saved in the app's editor, which holds the text as a tree and
writes that tree back in one form. The first save of a hand-formatted text can therefore
change lines nobody touched. A text that would not say the same in that form, or that cannot be drawn, is edited as Markdown and
saved as it is. Before, this ADR said nothing about the form.

## Update 2026-12-30 (the demo company brings approvals of its own)

Update 2026-12-30 (release 0.6.4, #853). Section 7 says that only a person's word approves a text. **The demo company is the one
exception, decided by the owner on this day.** Whoever loads it is an admin and no KeyUser, so every instruction of a department
read „Übernommen“, and nobody who looked at the demo saw what an approved one looks like.

- **What:** „Beispielunternehmen laden“ onto an empty repository also stores four confirmations for texts of the demo company, listed in
  `examples/demo-company-layer/approvals.json`. The other texts stay taken over, so both can be seen.
- **In whose name:** the department's, marked: „Freigegeben von Einkauf (Beispielunternehmen)“. No person, no account and no right comes
  with it. Where a list or an AI client names no person, the mark stands there too.
- **Where it ends:** only this load writes them. A repository that holds anything refuses the load, so no text of a company can get
  such an approval; neither does the demo beside real data. An upgrade writes none, so a demo company loaded before stays as it is.
- **The audit log** has the load, with the admin who asked for it, and no entry that somebody confirmed a text, because nobody did.
- **Whose word counts otherwise does not change,** nor who may approve
  ([ADR-0051](0051-departments-approve-their-own-documents.md)). A person who confirms or changes such a text is recorded as everywhere.

## Consequences

- An instruction is found at its step, in the version of the process it belongs to: a scenario carries
  the new texts until the go-live.
- Every workspace written for spec 1.0 to 1.5 compiles with the same meaning. Section 8 names the
  findings that are new.
- An upload that holds Markdown files below a department's folder or `catalog/` commits them from now on,
  where it only listed them as ignored. So a KeyUser's upload with such a file in `catalog/` or in another
  department, which was accepted without it before, is now refused. The release notes say so (#567).
- A server before 0.6.0, an older CLI and an older VS Code extension report `document` as a syntax error.
- The push mirror carries the texts to the company's git host.
- The database becomes larger and more important: a backup without it loses pictures and approvals.
- The stories #553 to #566 build on this record.

## Alternatives considered

- **Only links to a document system:** nothing to build, but the texts stay where nobody maintains them, a
  scenario cannot carry its own version, and nothing notices that a step has changed. `url` keeps this way
  open for documents that must stay there.
- **Files as app data in PostgreSQL:** deletable, and no Markdown in git. But a text would have no
  version per scenario, no proposal, no comparison and no way into the one write path. All of that would
  have to be built a second time.
- **The text inside the `.c4v` file** (a `"""` block): one file, but unreadable with tables and pictures,
  and every correction of a sentence would touch the file that holds the process.
- **Front matter in the Markdown file** instead of a declaration: two places for one fact, and the
  compile would have to read every text.
- **The document is declared inside its step** (`step … { document … }`): a drawn task without a
  `step` could have none, and a text for two steps would be declared twice.
- **Pictures in git, or in Git LFS:** section 6. LFS needs a second store, and the texts would still
  name pictures that a deletion for good has to reach in every clone.
- **A status in git** (`status approved` in the `.c4v` file): anyone who edits the file could approve,
  the status would survive a change of the text, and it could not tell „Freigegeben“ from „Übernommen“.
- **C4V-DOC-006 only from the first document on**, as the hints of value streams wait for the first value
  stream. Rejected here at first, because a company with value streams has already said which processes are
  important. [ADR-0050](0050-missing-instruction-warning-follows-the-department.md) takes it up again, per
  department.
- **A code of its own for a missing `kind`:** the forms could then repair such a file. But only text
  written by hand can lack it, the gate refuses it, and the person who wrote it sees the finding at once.
