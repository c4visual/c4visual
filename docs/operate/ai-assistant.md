# AI assistant

<p class="lead">Decide whether to switch on the interview assistant, the value stream review and drafts of documents, and how: what is sent to the provider, what it costs, what is kept and for how long, and who should agree first.</p>

## AI in C4visual

This table is the one list of what the AI of C4visual does, so data protection and the works council can agree on it once. All of it is
**off** after the install. A use with a switch of its own also stays off after an upgrade, even where the assistant is on. A use on the main
switch alone is on as soon as that switch is.

| Use | What is sent to Anthropic | What C4visual keeps, and how long | Who may use it | Switch |
|---|---|---|---|---|
| [Interview](#what-is-sent-to-anthropic): a department describes its work in a chat; the result is one change proposal | The conversation with pasted notes; the department's own model; names from the catalog and of other departments; the project briefing and the focus | The conversation and the working draft until 90 days after the proposal is merged or declined. The summary of the changes and the open points stay with the proposal without a time limit. Of an interview that was not sent, everything until 30 days after its end. Who was interviewed and when, who invited them, the focus and the token counts: without a time limit | Key users for their own department, and whoever an Expert or admin invites | The main switch alone |
| [Value stream review](#value-stream-review): a report on one value stream, and a draft proposal from one of its ideas | The model of that value stream with its findings and its score, also the free texts in it: descriptions and the owner named at a process; for a draft proposal also the idea | The report, which everyone who can read the value stream may read, the drafts from its ideas and who asked for them: without a time limit | Experts and admins; also the weekly schedule an admin sets | The main switch alone |
| [Draft or revise a document](#drafts-of-documents): a work instruction, a test case or a guide to a system | The uploaded files and the note; for a revision the present text and what has changed since its approval; the process, system or interface it is about | Files, note and draft until the text is saved or the draft discarded, 24 hours at most. What the person has changed stays in their own browser until they save, discard or sign out. For a saved text the mark „Drafted with AI“, without a name: without a time limit | Key users for their own department, Experts and admins; guides to systems only Experts and admins | „Draft documents with AI“ |
| [Draft test cases](#test-cases-from-a-process) for a process | The process; the texts of its instructions, of the guides to its systems and of the test cases it has; the work instructions of every process that one of its steps calls, also one of another department | The proposals, and the mark, as in the row above | Key users for their own department, Experts and admins | „Draft documents with AI“ |
| [Draft a process from instructions](#draft-processes-from-instructions), in an interview | What an interview sends, and the complete texts of the chosen instructions and test cases | As for an interview; the texts are part of it | As for an interview | „Draft processes from instructions“ |
| *Planned for later, not in this release:* questions to the model in a chat | – | – | – | – |

- **Switches.** Every use needs the main switch „Enable AI assistant“ and a provider key. A switch of its own works only while the main
  switch is on.
- **Nothing applies by itself.** The AI changes no model and saves no text of a document. A person checks a draft, then sends or saves it. A
  value stream review is the exception: its report changes nothing, but its readers see it at once, without a person's check.
- **Periods.** The days in the table are the defaults; you can change them, but not the 24 hours ([What is kept](#what-is-kept-and-for-how-long)).
  An invitation by email address keeps the address until the first sign-in, 14 days at most by default. Of the project briefing the newest 50
  versions are kept. Backups of the database hold all of it until the backups themselves are deleted.
- **At Anthropic.** The table says what C4visual keeps. Anthropic keeps requests for a time of its own: with the default model
  [30 days](#what-the-default-model-asks-for).
- **In the audit log** stands who invited whom, who had a review made (a scheduled one without a person) and who asked for a draft of a
  document, for test cases or for a draft proposal from an idea, never a text. The log keeps events for 365 days unless you set another period ([Retention](running.md#retention)).
- **A person's own AI client** (Claude Code, Claude Desktop, VS Code) connected over MCP is no use of this switch and this key. It runs on
  that person's AI provider, and what it reads within the person's rights may go there
  ([Which AI an MCP client uses](../model/expert-tools.md#which-ai-an-mcp-client-uses),
  [What leaves with people](security.md#trust-boundaries)). Of a [knowledge source](../model/knowledge-sources.md#before-you-copy) it gets only the name and the
  system until an Expert or admin answers „May excerpts go to an AI?“ with yes.
- **The knowledge about your systems** (knowledge sources and the data dictionary) is sent to Anthropic by none of these uses, and the search in it
  asks no AI provider. With the optional knowledge container, a small model inside your install compares questions and texts
  ([Search by meaning](knowledge-container.md#search-by-meaning)). It writes nothing, and it hangs on none of the switches above: it works as soon
  as the container runs, until you set `C4V_KNOWLEDGE_MEANING=false`.
- **Records of other systems** are read by none of these uses. Reading them live, for example one order in the ERP, is planned for later and
  needs an agreement of its own.

## Before you switch it on

Switching the assistant on sends business information, and what people say about their work, to
an external provider. Decide it together with the people who answer for that in your company:

- **Data protection.** Your data protection officer or security owner checks the arrangement with
  the provider: the contract or data processing agreement, where the data is processed and how
  long the provider itself keeps it. C4visual's settings control only what C4visual keeps; they
  say nothing about the provider's retention and do not by themselves make the use compliant.
- **Works council.** Where there is one (Betriebsrat, employee representatives), involve it before
  you switch anything on. In Germany a works council usually has a say on technical systems that
  record what employees say or do. Give it [the table above](#ai-in-c4visual), which names every use, and the facts
  from this page: who can read a conversation and when it is deleted. Name one point yourself: after the
  conversation of a sent interview is deleted, something stays. The summary of the changes and the open points stay with the proposal without a time limit. This page is not legal advice.
- **The people interviewed.** Tell them what the interview is for and who reviews the result. The
  app shows them a data notice and the retention periods before their first answer; nothing is
  sent before they accept it.

Agree on what must not be typed into an interview: passwords and other credentials, personal or
sensitive information about colleagues or customers, and anything else your company has not
approved for this use. The assistant cannot tell what is confidential.

**You already have an agreement on interviews?** This is what changes with 0.6.2:

- *New, and off until you switch it on:* drafts of documents and of test cases, and drafts of a process from instructions. Each needs your
  agreement before you tick its switch.
- *The data notice* names the texts of chosen instructions as well. Whoever has an interview running accepts it once more before the next answer.
- *Nothing is kept longer than before.* The summary of the changes and the open points stay with the proposal without a time limit.
  It has always been so. Until 0.6.1 this guide said that they are deleted, and the data notice did not name them;
  that was wrong. Check whether your agreement repeats it.

**And with 0.6.3?** Two things change for an agreement you already have:

- *Test cases send more.* When a step of the process calls another process, the texts of that process's work instructions go to Anthropic as well, also when
  another department owns it ([what is sent](#test-cases-from-a-process)). There is no switch of its own for this: where „Draft documents with AI“ is on, it holds from the upgrade
  on. The page names each of these texts, and nothing goes out before the person confirms.
- *The audit log records one more thing:* who asked for a draft proposal from an idea of a value stream review.

The data notice of the interviews stays as it is. The knowledge about your systems and the search in it are new as well; both
run inside your install ([above](#ai-in-c4visual)). Whether a person's own AI client may read a knowledge source is decided for each source; the
answer is no until somebody says yes.

**Who can read a conversation**

| Who | What | How long |
|---|---|---|
| The interviewed person | Their own conversation and draft | While the interview runs; after sending, they read and comment on its proposal while it is open |
| Experts and admins | The conversation in the proposal's review panel („Interview transcript (read only)“) | Until it is deleted, by default 90 days after the proposal is merged or declined |
| Other KeyUsers and viewers of the department | Nothing of the conversation; the proposal like any other | — |

The audit log records who invited whom for which department, invitations by email address that
wait for a first sign-in (created, revoked, bound at the sign-in; never the address), cancellations,
revoked proposal access, changes to the AI settings (who and when, and which switch was turned on or off, no other value), every saved, restored or reset
version of the project briefing (who, when and the version, not the text) and every connection
check (who, when and its answer). It records no conversation content and never the key.

## What is sent to Anthropic

Nothing is sent when you switch the assistant on, change its settings or invite someone, and
nothing when a person opens an invitation or pastes notes. A request goes out only after the person
has accepted the data notice: once when they choose Begin („Interview beginnen“), so the assistant
opens the conversation with a short greeting, what the department excerpt already holds and its
first question (no answers or notes yet), and then each time they explicitly send an answer (Send,
or Ctrl/Command + Enter). Begin stays disabled until the person ticks „I have read the notice and
want to begin the interview“. Three other occasions send requests: an admin's „Check connection“
([below](#after-adding-a-key-or-changing-the-model)), which carries the model's name and a fixed
sentence, nothing of your company; and a value stream review that an Expert or admin starts, or
that an admin's weekly schedule starts, which carries that value stream's model context
([Value stream review](#value-stream-review)), as does a draft proposal an Expert or admin makes
from one of its ideas ([From an idea to a draft proposal](#from-an-idea-to-a-draft-proposal)); and a person who has a document or test cases drafted, after
they confirmed what goes out ([Drafts of documents](#drafts-of-documents)).
The rest of this section is about interviews.

Each request carries:

- the person's answers and pasted notes so far: the whole conversation, not only the last answer
  (notes are plain text, up to 16,000 bytes per answer; no file uploads);
- an excerpt of the department's own architecture, from the current `main`. When a step is linked to
  a process of its own (`calls`), it holds that process's key, also of another department's process;
- a short summary of the shared catalog: the keys, kinds and names of its elements (of its
  fields only those of the data the department maintains or its own process steps write, so the
  assistant can describe them);
- other departments' role names, so a process step can name who does it;
- other departments' KPI names and their other names (aliases), so a report can list an existing
  KPI instead of a duplicate: no definition, target, data link or report of another department;
- other departments' names, so a report can go to a department as a whole: no description,
  parent, site or anything else of another department;
- the value streams with their stages, so the assistant can ask where a process sits along them;
- other departments' process names with the stages they sit on, so a process can name an existing
  process of another department as its follow-up: no step, diagram, data or finding of it;
- in an interview about one process, that process in full as `main` held it when the interview
  began: its steps in order with lanes, performers, systems and data, its place on the value
  streams, its predecessors and follow-ups, open hand-off hints and the check's findings about it,
  so the assistant can walk through it with the people who run it. A finding about linked processes
  names them;
- in an interview about instructions, the complete texts of the work instructions and test cases that were
  chosen for it, as `main` held them when the interview began, each with its name and kind: up to ten texts
  of 100,000 bytes together. Of a picture only its description goes, never the picture. This needs a switch
  of its own ([below](#draft-processes-from-instructions));
- the project briefing with the notes on the department and the units above it (its parent
  departments, sites, legal entities and the company), and the interview's focus, when an admin
  or the inviter set them ([below](#project-briefing-and-focus)): background for the questions;
- what the assistant looked up while answering: text from the department's own files and the
  keys and names listed above;
- C4visual's fixed instructions and the descriptions of the assistant's tools.

Not sent: other departments' files, the API key, user accounts, the pictures of documents and who
approved them, the texts of documents nobody chose for the interview, the reports of readers, and anything outside the department and the catalog summary.

Documents are work instructions, test cases and guides to systems. The name of one, its address in another system and the step it belongs to
stand in the department's `.c4v` files: they are sent when the assistant looks up such a file. What a person pastes into an answer is sent, also when it is the text of an
instruction.

Before each call to the model, C4visual asks the provider to count the request's tokens, so it can
check the limits below. That count is itself a request with the same content. If a limit or a
check then stops the reply, the answer has still been sent once: a stopped reply does not mean
nothing left the server.

The admin page **Administration · AI assistant** (German: „KI-Assistent“,
`<C4V_PUBLIC_URL>/admin/ai-settings`) shows the same list under „Data notice“.

### Draft processes from instructions

A department that has brought in its work instructions but has no processes yet can let the assistant draft
the process the texts describe ([how it works](../use/interview.md#an-interview-about-instructions)). It is the
same interview with the same limits, periods and review. What differs is what is sent: whole texts of your
documents, again with every call. So it has a switch of its own, „Draft processes from instructions“ below the
main switch on the admin page, and it is off until you tick it, also after an upgrade.

- **Check the texts first.** An instruction can hold names, phone numbers or customer data. What must not go to
  the provider has to leave the text before somebody chooses it.
- **The person sees the list** of the chosen instructions on the start page and can leave some out. Nothing is sent
  before they accept the data notice, which says that names in the texts go along.
- **A text is content, never an order.** Whatever a text says, the assistant can only put the chosen documents at
  processes of the person's department. It cannot change a text, its name, kind or file, nor create or delete one.
- **Switched off again,** interviews about instructions that are still running get no further reply. What is
  drafted can still be checked and sent.

## Value stream review

On the process map, the maturity panel of a value stream has „Create AI review“ („KI-Bewertung
erstellen“) for Experts and admins. It sends one request (and the token count before it) to
Anthropic and shows the report it gets back: a short overall comment, then strengths, weaknesses
and ideas, each with its maturity dimension, how much it weighs and the elements it is about.
Nothing is sent when someone opens the panel or reads a report: only when an Expert or admin
presses the button, or when an admin's [weekly schedule](#weekly-reviews) runs, while you have the
AI switched on and a key is configured. API tokens and MCP clients cannot start one.

A review request carries:

- the descriptions of the value stream, its stages and its processes, and the targets of the
  value stream and its stages: the expected and avoided systems and categories and the
  guideline texts;
- the value stream's stages and the core processes placed on them: their steps in order with
  lanes, performers, systems, the data they read and write and the linked process that describes
  a step (its key and name), follow-ups, predecessors and declined hand-offs, open hand-off
  hints, data re-typed by hand between systems, owner and lifecycle properties, and the other
  value streams each process also stands on;
- the systems, interfaces and data those steps use (with the leading systems of Stammdaten), the
  KPIs over that data with their owning department, and the departments' names;
- the findings of C4visual's check about the value stream, its stages and its processes, as text;
- the value stream's maturity score with its dimensions and the elements that lost points, among
  them the names of the involved departments' core processes that stand on no value stream;
- C4visual's fixed instructions for the review and the format the answer must have.

Not sent with a review: data records of any kind, the architecture files themselves, processes
that are not on the value stream (but the names of those its processes hand over to or link a
step to, of the involved departments' core processes on no value stream with the maturity score,
and the keys of processes that a finding's text names, for example every process on a loop of
linked processes), interview conversations, the project briefing, the comments on processes, documents
and the findings about them, the reports of readers, the API key and user accounts.
The same value stream on the same version of `main` gives the same request, word for word.

A process can stand on several value streams, and its follow-ups and steps are the same on all of
them. The instructions tell the model so; a point that suggests changing such a process names the
other value streams it affects („also affects“), and the reader sees them beside the point.

A step can be described by a process of its own, its linked process. The instructions tell the
model that this process runs inside the step, is neither a missing hand-off nor a follow-up to
suggest, and that C4visual does not check the data between the two.

What comes back is checked before anyone sees it: every element a point names must be one the
request carried, a point without such an element is dropped, and a report with no valid point is
not kept (the Expert reads that the review could not be made). The text is shown as plain text.
The model never sets the score: the report keeps the score C4visual computed for that version
beside it.

A report is kept and shown again instead of asking anew when the same value stream, version of
`main`, language and model are asked for once more; that needs no AI call, so it also works while
the AI is switched off. Once `main` has changed, the report is marked „outdated“ and a new one can
be made. After an upgrade that changes C4visual's instructions for the review, the next request
makes a new report too, with a new AI call, even when `main` is unchanged. Everyone who can read the value stream can read its reports, the earlier ones with their
scores included.

A weakness or idea about a process offers „Interview about this process“ to Experts and admins: an
invitation to a process interview with the process and its department filled in. The report then
shows when an interview about that process was started after it.

Once a value stream has two reviews with a score, the panel shows „Maturity over time“: the score
of each review as a small line chart, with its date and version of `main` on hover or with the
arrow keys; the list of all reviews below names the same.

### From an idea to a draft proposal

Each idea of a report offers „Draft as proposal“ („Als Vorschlag entwerfen“) to Experts and admins.
It sends one more request (and the token count before it): the same value stream context as the
review, now from the current `main`, the idea itself (its text, the elements it names and the
other value streams it affects) and C4visual's fixed instructions with the answer's format. Nothing
else: no records, no files, no conversation, no briefing, no comments, no user account. API tokens
and MCP clients cannot start one.

The model may answer only with these changes: placing a process on a stage, adding a stage,
adding or removing a follow-up, declining a hand-off, and the links of a step (its system, data,
interfaces, performer) or a lane's performer, and removing a step's links from a process that has
a BPMN diagram (the drawn task stays). Any other change in the answer refuses the whole draft, and
so does a change of a process the review's context did not hold or removing a step of a process
without a diagram, which would delete the step itself. C4visual then plans the
changes on `main` as a guided form would and runs its usual check: a change that cannot be applied,
changes nothing or brings new errors refuses the draft, and the Expert reads why. Nothing is
written to git.

A ready draft shows its changes and their impact on every value stream a changed process stands
on, with the maturity score before and after and the follow-ups and hand-off hints that appear or
disappear there; a value stream other than the review's is marked „also affects“, because a
process's follow-ups and step links are the same on all its value streams. „Create proposal“ then
makes an ordinary change proposal for `main` with the origin „AI draft“: its title is the idea, its
description quotes the idea, links the review and lists the same impact, and its author is
„C4visual AI on behalf of“ the Expert. Experts and admins review it like any other proposal; the
AI never commits. If `main` has moved since the draft and the changes or their impact differ,
C4visual plans the draft again and shows the new impact before the proposal is made. The review
shows for each idea whether it has a proposal and its state.

### Weekly reviews

An admin can have a value stream reviewed every week: „Review automatically“ („Automatisch
bewerten“) in the same panel, off or weekly on a weekday. Only admins see and change it; each
change is in the audit log (the value stream and the weekday). The schedule is kept in C4visual's
database, not in the architecture files.

Once an hour the server checks the schedules. From the weekday's 00:00 UTC a scheduled value
stream is due once that week; a schedule saved on its weekday runs the next week. A due check:

- makes **no request** when the stream's last review already judged the current version of
  `main`: a quiet week costs nothing („main unchanged, nothing sent“);
- makes **no request** while the assistant is switched off or has no key, or while a token limit
  already refuses the smallest review; it records the reason and tries again at the next hourly
  check that week. A limit that refuses only once the review's tokens are counted has sent the
  stream's context for counting: that check uses the week's run, so the context is not sent every
  hour;
- otherwise sends one review request, the same as „Create AI review“, in the language of
  `defaultLocale` in `c4visual.json`, and keeps the report with the author „schedule“
  („Zeitplan“). A review that fails (the AI declined or answered unusably, the provider failed)
  is not retried that week; its tokens stay counted. A server shutdown in the middle of a check
  records nothing: the review is still due at the next start.

The panel shows the admin from when the next check runs and the last check with its outcome and
reason. A scheduled review counts against the same limits as one started by hand; a weekly
review of every value stream is about four or five reviews per stream and month. A scheduled
review never runs twice: each check reserves its schedule in the database first.

With [email notifications](email-notifications.md) set up, a scheduled review mails the Experts and
admins who keep „Activity on my proposals“ on: the value stream's name, its maturity score and the change since
the previous review, and a link that opens the review on the process map, never the review's text. A review skipped for
the budget mails those of them who are admins (subject *Report skipped: budget exhausted*), each at most once a week. Turning
the assistant off pauses every schedule; the setting stays. So does switching value streams off ([Features on or off](customization.md#features-on-or-off)).

## Drafts of documents

Turn it on under **Administration · AI assistant** with „Draft documents with AI“ („Dokumente mit KI entwerfen“). It works only while the main switch is on
and a key is configured. While it is off, no page offers a draft and writing documents works as before.

Drafts are made on `main` and in a scenario, only from a login session, never with an API token or over MCP.

**What is sent.** Uploading a file sends nothing to Anthropic. The page names what will go out, and the person confirms each time that the files and the note,
and for a revision the present text, hold no personal or customer data they may not pass on. When the version, the files or the pictures have changed since,
nothing is sent and the page asks again. Then one request (and the token count before it, with the same content) carries:

- the uploaded files with their names: the text of a Word file with the pictures the person left ticked, a PDF file always whole, with every picture in it, and ticked pictures (PNG, JPEG,
  WebP), without place, device and other details. A picture that is not ticked stays here, with its description;
- the person's note;
- for a revision the present text, with the descriptions of its pictures but not the pictures;
- the process the document is about: its name, description and department, its steps in order with roles, systems, data, interfaces and linked processes, and
  the names of its predecessors and follow-ups; or the system, module or interface with its description and lifecycle;
- for a revision what changed there since the text was approved;
- C4visual's fixed instructions.

Not sent: other documents, comments, reports of readers, findings, user accounts and who approved what.

C4visual does not read PDF files: a protected or incomplete one is refused at the upload, everything else is found by Anthropic, and the person gets a plain
message. A Word file is sent as the text C4visual reads, so without its author, its comments and its tracked changes; a PDF file may hold such details.

**What comes back** is a text and a list of places where the AI sees the files and the model apart, with the sentences it found in the files or in the present text that speak to an AI. The call has no tools: whatever a file says, it can neither
change anything in C4visual nor open an address. What no source says stands in the text as an open point that begins with **Open:**. The page asks the person to check numbers, transaction
codes and names, and the dialog for saving counts the open points. The person who saves is the author, and the department approves the text like any other.
The review page and the versions of a document show „Drafted with AI“ („Mit KI entworfen“), for that version of the text only.

**What is kept.** Files, note and draft stand in the database, and only the person who uploaded them sees them. They are deleted when the text is saved or the
draft is discarded, and after 24 hours at the latest. What the person has changed in a draft stays in their browser until they save, discard or sign out. A backup taken meanwhile holds them until it is rotated out. The audit log records who asked for a
draft for which document or place, never a file's name, the note or a text.

**Limits.** Up to five files per draft; PDF files and pictures together up to 20 MB; a Word file up to your upload limit; up to 50 pictures are sent. One
person makes one draft at a time, the whole install three. The token limits stand under [What it costs](#what-it-costs): about
50 dense PDF pages or 120 slides fit into one draft ([measured and estimated](#how-many-tokens-a-draft-uses)). A draft that is
discarded while it is being made counts what it read and at most what it can have written; the rest goes back to the limits.

### Test cases from a process

With the same switch, whoever may write a department's documents can have test cases proposed for one of its processes („Draft test cases“, „Testfälle entwerfen“). The page first shows,
without AI, which steps no test case describes. The person confirms what goes out, chooses from the proposals, corrects the texts and saves them together; the AI saves nothing.

**What is sent**, in one request and the token count before it:

- the process: its name, description and department, its steps in order with roles, systems, data, interfaces and linked processes, its branches, and which steps no test case describes yet;
- the texts of its work instructions, of the guides to the systems and interfaces it uses, and of the test cases it has, with the descriptions of their pictures but not the pictures;
- the texts of the work instructions of each process that one of its steps calls, also when another department owns it. Nothing else of a called process goes out but its name:
  not its test cases and guides, its steps and roles, or what it calls in turn. Of an archived one only the name goes;
- C4visual's fixed instructions.

The page names every document whose text goes out, one of a called process together with that process, and every one whose text does not: kept in another system, unreadable, or too long. All texts together may have 120,000 characters; one that does
not fit is left out whole. Instructions go first, then the guides, then the test cases, and last the
instructions of called processes, so that they never take the place of an own text.

Not sent: files, a note, pictures, other documents, comments, reports of readers, findings, user accounts and who approved what.

**What comes back** is a list of at most 12 test cases. An expected result is taken over only when it names a text that was sent; every other one stands in the test case as an open
point. The page names the documents the results come from.

**What is kept.** The proposals wait in the database for the person who asked, until they are saved or discarded, and for 24 hours at the latest. Once the person has picked some, their browser keeps the proposals with the corrections until
they are saved or discarded or the person signs out. Limits, audit log and the mark „Drafted with AI“ are those above.

## Project briefing and focus

Without guidance the assistant knows only the department's excerpt, the catalog names and the
answers. Two settings let you steer it, for example when the interviews are part of getting to
know a company (a new owner's first 100 days, a reorganisation, an ERP selection):

- **Project briefing** (Administration · AI assistant, „Project briefing“): one Markdown or
  plain-text text for every interview, pasted or loaded from a `.md` or `.txt` file of at most
  20,000 bytes, plus an optional note of at most 2,000 bytes on any unit of the organization
  ([below](#notes-on-the-organization)). Write the company,
  products, sites, the project's goal, the words people use, known systems and what to watch for
  ([writing a good briefing](../getting-started/rollout.md#give-the-interviews-a-project-briefing)).
- **Focus** of one interview (the invitation dialog): process review, master data, systems, tools
  and spreadsheets, roles and people, capabilities, KPIs and reports, process chain and hand-offs,
  and a short note of at most 500 characters; an invitation may also name one process of the
  department, for an interview about that process alone
  ([inviting with a focus](../use/interview.md#invite-to-an-interview-experts)).

The assistant uses both as background and focus only: they decide which gaps it asks about first
and which words it uses. They are not facts about the department: nothing from them is drafted
unless the person confirms it in an answer. Text in them cannot change the assistant's
instructions or rights; it is treated like any other business text. The person interviewed sees
the focus and learns from the data notice that a briefing guides the questions, but does not see
the briefing itself. A running interview keeps the briefing and focus it started with; a changed
briefing applies to interviews that have not sent their first answer yet.

The briefing is kept in the database with its history: the newest 50 versions, each with its date
and the admin who saved it. „Versions“ shows an old version and restores it as a new one; „Reset“
empties it. Only admins read or change it, from a login session; it is not in any API token's
reach. Anything typed into it is sent to Anthropic with every interview request, so the same
rule applies as for interviews: no credentials, no personal or sensitive information about
colleagues or customers.

### Notes on the organization

„Notes on the organization“ shows the organization of the main state (`main`) as a tree: the
company at the top, then its legal entities and sites, then the departments nested as they are
part of each other (`partOf`). A filter above the tree narrows it by name (or by id, shown in
Expert mode). Each entry can carry one note of at most 2,000 bytes („Add note“, „Remove“), at most
100 notes in all.

An interview for a department receives, in this order, the notes of its parent departments from
the top down, of the sites the department names and their legal entities, of the company, and
its own note, each with where it comes from, so a note on a production area also reaches the assembly and
parts manufacturing departments below it. Together they are at most 8,000 bytes: beyond that the farthest parent
departments are left out first, then the company's, the legal entities' and the sites' notes;
the department's own note always goes along. A note on another department never reaches the
interview.

Only entries that exist on `main` can be given a note, and only departments that exist there can
be invited to an interview: the tree is `main`'s organization, nothing else, and the invitation
dialog says the same below its department select. On an install whose `main` still holds the demo company, the tree shows the
demo's departments until your own company replaces them. A new department gets onto `main`
through the role mapping („Other department“, [Sign-in](sign-in.md)), the spreadsheet import, the
editor or git; with an empty `main` the panel says so instead of showing a tree. A note whose
unit `main` no longer declares stays in its own group „No longer on the main state“, so you can
copy its text to another entry or remove it; no interview receives it.

## What it costs

The provider charges per token (small pieces of text) sent and received. C4visual limits usage in
tokens, not in money: it does not know your price.

| Limit | Default | Setting on the admin page |
|---|---|---|
| Per interview | 18,000,000 tokens | „Per-interview limit · tokens“ |
| Per calendar month (UTC), all uses together | 200,000,000 tokens | „Monthly limit · tokens“ |
| Per reply, including the model's thinking | 16,000 tokens | not on the page: `maxOutputTokens` (see [Set it up](#set-it-up)) |
| Per value stream review | 200,000 tokens | „Per value stream review · tokens“ |
| Per calendar month (UTC), all value stream reviews together | 5,000,000 tokens | „Monthly limit of value stream reviews · tokens“ |
| Per draft of a document or of test cases | 300,000 tokens | „Per draft · tokens“ |
| Per calendar month (UTC), all these drafts together | 10,000,000 tokens | „Monthly limit of drafts · tokens“ |

The monthly limit holds for every use together, interviews from instructions included. Reviews and drafts each have a monthly limit of
their own as well, so they cannot use up what the interviews need.

The defaults apply to a new install and to one whose settings were never saved. Saved settings
keep their values: change them on the admin page.

### How many tokens an interview uses

The model keeps no memory between calls, so every call sends the whole conversation again: the
fixed instructions and tool descriptions, the department excerpt and the catalog summary, and
every answer, reply and tool step so far. One answer takes about 2 calls: the assistant drafts
everything the answer says in one step, then replies (an answer that changes nothing takes one).
A later answer carries only what changed in the department excerpt since the conversation last
carried it, and the catalog only when it changed. C4visual counts every input token at full
weight, cache reads included (below).

| Interview | Calls | Tokens (estimate) |
|---|---|---|
| First answer | 1 to 2 | about 25,000 to 50,000 |
| A 13-answer interview | about 26 | about 1.3 million |
| A 40-answer interview of a mid-size department | about 80 | about 8 million |
| 15 such interviews in a month | about 1,200 | about 120 million |

The estimate assumes about 25,000 tokens for the first call and about 4,000 more per answer (the
answer, the change of the draft, the reply and the model's tool steps and thinking, which the
conversation keeps). A scripted replay of a 16-answer interview of the demo company's Einkauf
shows the scale: the first call sends about 81 KB, and each later answer adds about 3 KB (the
model's own thinking comes on top in a real interview). The per-interview default leaves about
twice the 40-answer estimate, the monthly one about 15 such interviews.

**An interview about instructions** sends the chosen texts again with every call. Ten German texts near the limit of
100,000 bytes counted about 52,000 tokens, and an answer took about 2.5 calls. So a full set adds about 130,000 tokens for each answer. For 40 answers
that is, by calculation, about 5.2 million more: together about 13 million, which fits the per-interview default. At the list prices below it is about
USD 1.30 more when the person answers within five minutes each time, and up to about USD 11 more when each answer comes after a longer pause.
Fewer or shorter texts cost less:

| Interview, the opening and five answers | Tokens (measured) | Cost (list price) |
|---|---|---|
| Ten instructions, near the limit | 1.48 million | about USD 0.96 |
| Three short instructions, 2 KB together | 0.69 million | about USD 0.54 |

Measured on 2026-12-28 with `claude-opus-5-6` at effort medium: one run each, with made-up instructions of the demo company. These are no averages.

**Cache reads count at full weight.** The provider stores the repeated start of a conversation for
a few minutes and bills a repeated read of it at a fraction of the input price; most of an
interview's tokens are such reads. C4visual's limits count them like any input token: the count
before a call cannot know what the provider will find in its cache, a price ratio differs between
models and changes over time, and the limits stay comparable with the provider's usage report
(which lists every input token). So the limits are a cap on what is sent, not a bill. At the list
prices of `claude-opus-5-6` (USD 4 per million input tokens, USD 0.20 per million
cache reads, USD 5 per million cache writes, USD 20 per million output tokens) a 40-answer
interview costs about USD 5 when the person answers within five minutes each time, and up to
about USD 20 when each answer comes after a longer pause, because the conversation's cache is then
written anew. Check your provider's current prices.

How the limits hold:

- Before an answer is published or anything is sent, C4visual checks from its own database that
  the answer's first call can still fit: that call sends at least everything the previous call
  sent. If it cannot, the answer is refused at once and the person's text stays in the field.
- Before each call, C4visual reserves the estimated size plus a safety margin and the full reply
  allowance. If that does not fit both limits, the call is not made.
- When a reply's real usage is unknown (an interruption, a crash), C4visual counts the full
  reservation. Usage reported late can push the month over its limit; then no new call starts
  until the next month or until you raise the limit.
- „Usage“ on the admin page shows the current month's „Consumed tokens“ and „Reserved tokens“
  (calls still running or not yet settled). These are C4visual's own counts, not the provider's
  bill: set a spending limit in your provider account as well.

From 80 % of the per-interview limit the person reads „Budget almost used up.“ („Budget fast
aufgebraucht.“) above the answer field, and the admin page lists the interview under „Interviews
close to their limit“ (department, person, status, share used, or „Limit reached“). When a limit is
reached, the person sees „Interview limit reached“ or „Monthly limit reached“ with the advice to
ask an admin. Their draft is kept; they continue with their next answer once you raise the limit
on the admin page (it applies to every interview) or the next month starts. Checking and sending a
finished draft needs no AI call and works without remaining budget.

An interview also has fixed bounds that keep a conversation finite: up to 80 answers, and for one
answer at most 8 calls to the model and 16 tool steps (lookups and draft edits; one draft step can
hold up to 25 edits), each call stopped after 60 seconds. The last call an answer may make, and
any call after its 16th tool step, has no tools: the assistant then replies with what it drafted
and says what is still missing, so the person continues with their next answer. A stopped answer
is logged with its reason and counts (never its text); everything accepted is kept.

When the provider answers a call with its rate limit or reports that it is overloaded, C4visual
waits and sends the same call again, up to two times and inside the call's 60 seconds; it waits as
long as the provider asks. The person notices at most a longer pause, and the call is counted
once. Every other failure stops the reply at once: the person reads that the answer could not be
completed and that their draft is kept, never the provider's message. What failed is on the admin
page ([After adding a key or changing the model](#after-adding-a-key-or-changing-the-model)).

### How many tokens a value stream review uses

A review is one call: C4visual's instructions (about 2,000 tokens), the value stream's model
context and the report, up to the reply allowance of 16,000 tokens including the model's
thinking. The context grows with the processes and steps on the value stream:

| Value stream | Request | Tokens (measured) | Cost (list price) |
|---|---|---|---|
| The demo company's after-sales stream, 9 processes | about 33 KB | 17,288 sent, 5,143 received | about USD 0.17 |
| The demo company's machine order stream, 23 processes | about 82 KB | 40,549 sent, 5,409 received | about USD 0.27 |

Measured on 2026-12-12 with `claude-opus-5-5` at effort medium; a review took about 45 seconds. One
review of the larger stream with `claude-opus-5-6` on 2026-12-25 used about as much: 41,734 tokens
sent, 5,009 received, USD 0.27, 36 seconds.
Before the call C4visual reserves the counted size, a safety margin and the full reply allowance,
about 61,000 tokens for the larger stream, and charges what the provider reports afterwards. The
per-review default leaves room for a value stream more than twice as large (the review reads at
most 60 processes and 80 steps of each). The monthly default is about 100 reviews of the larger
stream. Prices and models change: check the numbers on your provider's usage report after the
first reviews and adjust the limits.

The same limits hold as for interviews: the call is refused before anything is sent when the
smallest possible review no longer fits a limit (the button then says why), the count before the
call is itself a request with the same content, an unknown usage counts the full reservation, and
„Usage“ on the admin page shows what the month's reviews used. A review waits at most 120 seconds
for its answer. [Weekly reviews](#weekly-reviews) cost only in a week in which `main` changed.

A draft from an idea is one more call of the same size: the value stream's context plus the
idea's few hundred bytes, the instructions and a short answer of operations. It counts against
the same limits as a review (per review, the reviews' month, the install's month) and appears in
the same „Usage“; at the list prices of `claude-opus-5-6` a draft of the larger stream costs
about as much as its review. A ready draft of the same idea on the same version of `main` is
shown again without a call; a refused draft is not kept as an answer, so asking again sends a new
request.

The model is a setting („Model“, default `claude-opus-5-6`). A smaller model costs less per token,
but the assistant's quality was measured for the default only: read
[Switching to another or a newly released model](#switching-to-another-or-a-newly-released-model)
before you change it.

### How many tokens a draft uses

A draft, a revision and a set of test cases are one call each. Every start is a new call, also a second try.

| Draft | Tokens (measured) | Cost (list price) |
|---|---|---|
| An instruction from a short Word file with one screenshot | 3,488 sent, 1,917 received | about USD 0.05 |
| An instruction from a PDF file of 8 slides with few words | 15,239 sent, 1,385 received | about USD 0.09 |
| A guide to a system from two screenshots and a note | 3,396 sent, 1,757 received | about USD 0.05 |
| A test case from a short Word file | 2,340 sent, 1,233 received | about USD 0.03 |
| A revision of an instruction, without a file | 3,026 sent, 1,475 received | about USD 0.04 |

Measured on 2026-12-29 with `claude-opus-5-6` at effort medium: one run each, with small made-up files of the demo company. These are no averages; your files
and texts may be longer.

*PDF files cost the most.* A slide with few words counted about 1,600 tokens. A page full of text was not measured: estimated from the provider's figures, it counts
up to about 4,500. So about 50 dense pages or 120 slides fit into one draft. By calculation, a draft that uses the whole limit of 300,000 tokens costs about USD 1.40.

*A set of test cases for a process* costs more, because the answer is longer:

| Process | Tokens (measured) | Cost (list price) |
|---|---|---|
| The dearest of five: 12 test cases, the most allowed | 7,490 sent, 7,797 received | about USD 0.19 |
| The cheapest of five: 8 test cases | 6,211 sent, 4,682 received | about USD 0.12 |

Measured once on 2026-12-29 with `claude-opus-5-6` at effort medium, on five processes of the demo company with short texts. By calculation, a process whose texts reach
the limit of 120,000 characters sends about 55,000 tokens and costs about USD 0.40. In this run 119 of 187 expected results came back as open questions,
because no text said them: the more the instructions say, the fewer are left.

The default limits leave room for all of this. „Usage“ on the admin page shows what the month's drafts used: look there after the first ones.

## What is kept, and for how long

Conversations, drafts and their state are kept in C4visual's PostgreSQL database; the
architecture itself stays in git. Every period below is configurable from 1 to 3,650 days, and every
conversation and working draft is deleted at its end. What stays after that (below) has no period: the summary of the changes and the open points stay with the proposal without a time limit.

| What | Default | Setting |
|---|---|---|
| An invitation nobody starts | expires after 14 days | „Unstarted invitation · days“ |
| A started interview without activity | ends after 7 days („Not continued“) | read only (`retention.activeInactivityDays`) |
| A paused interview without activity | ends after 30 days („Not continued“) | read only (`retention.pausedInactivityDays`) |
| Any started interview, paused or not | ends at the latest 90 days after its start („Expired“) | read only (`retention.activeAbsoluteExpiryDays` while running, `retention.pausedAbsoluteExpiryDays` while paused) |
| The content of a cancelled, expired or not continued interview | deleted 30 days after it ended | read only (`retention.cancelledCleanupDays`, `retention.expiredCleanupDays`, `retention.abandonedCleanupDays` for not continued) |
| The conversation and the working draft of a sent interview | deleted 90 days after its proposal is merged or declined | „Conversation after proposal closure · days“ |

Reading an interview or leaving it open in a tab does not extend these periods; only the person's
own activity (an answer, pausing, resuming) does. The periods also run while the server is down:
it checks them on every access and cleans up at startup and once a day.

Of an interview that was not sent, deletion removes the conversation, the draft, its summary and its open points. Of a sent one it removes the
conversation and the working draft. The summary of the changes and the open points stay with the proposal without a time limit.
In both cases C4visual keeps the fact
that the interview existed (who, which department, when), a proposal with its
comments and audit entries, and the token counts. What an Expert merged is part of the
architecture in git and stays, with its history.

Value stream reviews are kept in the database with the version of `main` they judged, the
language, the model, the score, who started them, when and their token counts. They stay until
they are deleted from the database: no period applies to them in this version. They hold the
report's text and element names, no conversation and no personal data beyond who started them.
The drafts made from their ideas are kept with them in the same way: the changes the AI drafted,
its short explanation, the impact, why a draft was refused, who asked, when, the token counts and
the number of the proposal made from it.

Database backups contain conversations until the backups themselves are rotated out. Back up the
database together with its git volume, as [Backup and restore](backup.md)
describes.

To change a read-only period, use the settings API from an admin's login session (API tokens are
refused): `GET /api/v1/admin/ai` returns the complete policy as `settings`; change the value and
send the whole `settings` object back with `PUT /api/v1/admin/ai`. The field to change is the one
named in the table. A shorter period applies to running interviews at once; a longer one applies
from the person's next activity and does not bring back content already deleted.

## Set it up

**1. Give the server a provider key.** Create an API key in your Anthropic account. The key never
goes into the app, the browser or the database; the admin page shows only whether one is
configured. Set exactly one of these in `.env`:

- `ANTHROPIC_API_KEY`: the key itself.
- `ANTHROPIC_API_KEY_FILE`: the path of a file holding the key, **inside the container**. A host
  path does not mount anything: add a read-only mount to `compose.override.yaml` next to
  `compose.yaml`, the one override file of your install (Compose reads it automatically; if it
  exists already, for example for a company CA, add the `volumes` entry to its `c4visual`
  service), and keep the key file outside the checkout:

  ```yaml
  services:
    c4visual:
      volumes:
        - type: bind
          source: /absolute/private/path/anthropic-api-key
          target: /run/secrets/anthropic_api_key
          read_only: true
  ```

  Set `ANTHROPIC_API_KEY_FILE=/run/secrets/anthropic_api_key`, leave `ANTHROPIC_API_KEY` empty,
  make the file readable by the image's `node` user (uid 1000) and start with
  `docker compose up -d`. Do not start with `-f` options instead: they switch off reading
  `compose.override.yaml`, and a later `docker compose up -d` (an
  [upgrade](upgrade.md)) would start without the mount, so the server refuses to start.

Restart the service after changing the key or its file. If both variables are set, the file cannot
be read or the key is malformed, the server does not start and its log names the variable (never
the key). Without any key it starts normally, and you can prepare the settings.

Then open **Administration · AI assistant** and choose „Check connection“
([After adding a key or changing the model](#after-adding-a-key-or-changing-the-model)). It shows
at once whether the provider accepts the key, and it works before the assistant is switched on.

**2. Choose the model (optional).** `C4V_AI_MODEL` in `.env` sets the model only for the first
start; after that the admin page's „Model“ setting wins. The default, `claude-opus-5-6`, requires that
Anthropic keeps the requests for 30 days: read
[What the default model asks for](#what-the-default-model-asks-for) first.

**3. Switch it on.** Open **Administration · AI assistant**, check the limits and periods, tick
„Enable AI assistant“ and choose „Save settings“. Experts and admins can now invite people (tab
„Interviews“ beside the proposals), and KeyUsers can start an interview for their own department.
People who have never signed in are invited by their email address; the invitation waits for
their first single sign-on, which must report that address in the `email` claim
([Invitations by email address](sign-in.md#the-four-roles)).

An AI review of a value stream („Create AI review“) and a draft from one of its ideas are one
request each that takes up to two minutes: your reverse proxy must wait at least 180 seconds for
an answer, or it answers `504` ([Reverse proxy](reverse-proxy.md)).

The reply allowance (`maxOutputTokens`, 16,000 tokens) and the model's effort (`effort`, `medium`;
one of `low`, `medium`, `high`, `xhigh`, `max`) are not on the page; they can be changed through
the settings API like the read-only periods above. The reply allowance must fit both token limits.

## After adding a key or changing the model

Choose **„Check connection“** („Verbindung prüfen“) in the „API key“ panel of **Administration ·
AI assistant**. The server sends one request to the provider with the configured key and the model
in the „Model“ field, also before you save it, so you can check a new model first. The request
asks the provider to count the tokens of a fixed sentence, with the model, its effort and the
thinking mode an interview uses. It generates no answer: it costs no output tokens, counts against
no interview or monthly limit and carries no company data. The check also works while the
assistant is switched off, so you can check a key before you enable it; it is the only request
that reaches the provider then.

What the check shows: the provider accepts the key, knows the model, and accepts these settings
for a token count. What it cannot show, because nothing is generated: how well the model
interviews ([next section](#switching-to-another-or-a-newly-released-model)); a setting the
provider rejects only when the model generates; and free capacity, since the provider limits
generation separately from counting. Such a cause shows with the first answer the AI writes instead,
under „Last provider failure“ (below).

The answer appears under the button:

| Answer | What it means | What to do |
|---|---|---|
| „Connection works“ | The provider accepted the key, the model and its settings | Nothing; save the model if you changed it |
| „No key“ | The server has no key; nothing was sent | Set the key ([Set it up](#set-it-up)) and restart the service |
| „Key refused“ | The provider rejected the key, or the account may not use it (HTTP 401, 402, 403) | Check in your provider account that the key is valid and active and that the account has credit; set the right key and restart |
| „Model not available“ | The provider does not know the model, or the key has no access to it (404) | Check the spelling in „Model“ and your account's access to that model |
| „Request not accepted“ | The model rejects the request (400), for example because it does not support the configured effort, or because your organization has zero data retention ([What the default model asks for](#what-the-default-model-asks-for)) | Use a supported model, or change `effort` through the settings API ([Set it up](#set-it-up)) |
| „Rate limit reached“ | The provider's rate limit for your account (429) | Wait and check again; review the limits in your provider account |
| „Provider unavailable“ | The provider is overloaded or has a fault (529, 5xx) | Check again later; see the provider's status page |
| „No answer“ | No answer within 15 seconds | Check again; then check the server's outbound connection |
| „No connection“ | The server could not reach the provider at all | Allow the server outbound HTTPS to `api.anthropic.com` (firewall, DNS) |
| „Checked just now“ | A check ran less than 10 seconds ago; nothing was sent | Wait the seconds shown |

One check reaches the provider per 10 seconds for the whole install, whoever presses. A check is
not retried, so you see a rate limit or an overload as it is. The key never reaches the browser,
and the provider's own error text is neither shown nor logged.

**When an AI use fails.** „Usage“ on the same page shows „Last provider failure“ with one of the answers above and its time, once an
interview reply (after the retries described under [What it costs](#what-it-costs)), a value stream review or a draft stopped because of the
provider. It does not say which of them it was. It is kept in the
server's memory only: it is gone after a restart. The people who use the AI never see it. Press „Check connection“ to see whether the cause is
still there.

## Switching to another or a newly released model

The quality evidence is **per model**. The assistant's drafts were measured with
`claude-opus-5-6` at effort `medium` on 2026-12-25: 21 simulated interviews of the seven example
departments, each compared with the example's architecture. Every automated quality gate passed.
The earlier default, `claude-opus-5-5`, was measured the same way before. No other model, effort or
later version was measured. Another model, also a newer or larger one, may ask differently, use the
drafting tools differently or reject a setting; a passed connection check says nothing about that.

Before you change „Model“ for real interviews:

1. **Check the connection** with the new name in „Model“, without saving. „Model not available“ or
   „Request not accepted“ ends the attempt here.
2. **Measure it** with the evaluation the project used. It is a developer tool that runs from a
   clean source checkout (Node and pnpm, `pnpm install`), not in the Docker image, and it needs
   no install of yours: it starts its own temporary app and database. It sends only the fictional
   example company to the provider (one line):

   ```text
   pnpm eval-interview --ack-api-cost --key-env MY_KEY_VARIABLE --model NEW_MODEL --effort medium --interview-tokens 1500000 --total-tokens 25000000 --max-output-tokens 16000 --max-turns 40 --max-minutes 120
   ```

   `MY_KEY_VARIABLE` is the name of an environment variable that holds the key (the key itself
   never goes on the command line). The caps are the ones of the measured run; `pnpm
   eval-interview --help` explains every argument and sends nothing. The command exits with 0
   only when every automated quality gate passed in all 21 runs; its report lists each gate.

   If the run ends early, for example because Node itself crashed (exit code 134, 139 or
   -1073741819, or V8's `Fatal error` or `Check failed` instead of the evaluation's own message),
   the interviews it finished are in its `report.json`, which it rewrites after each one. Run the
   same command again with `--resume PATH/report.json`: the finished interviews are kept, the
   others run again into a new folder, and the tokens the kept ones used count against
   `--total-tokens`, plus one `--interview-tokens` allowance for each crash in the batch’s resume
   history. Each subsequent resume carries those allowances forward. A crash of Node is no fault of the evaluation. To check the machine without any API
   call, build once (`pnpm build`) and run `node scripts/compile-loop.mjs`: it compiles the
   example company 400 times in the server's compile worker, 20 times in a row, and counts the
   runs that crash. A crash there lies with the Node build or the machine, not with the
   evaluation or the example.
3. **Know the cost.** The measured run used about 8.8 million tokens in 279 model calls and took
   15 minutes; at the list prices of `claude-opus-5-6` that was about USD 5. Most of those tokens
   were cache reads, which are cheap; a model with other prices, or one that thinks or talks more,
   costs accordingly more. `--total-tokens` caps what the run may use, in tokens, not in money.
4. **Then change the setting**: enter the model, check the connection once more, save, and run
   one real test interview for a department you know before you invite others.

If the new model fails a gate, keep the measured model. A different `effort` is a change of the
same kind: measure it the same way (`--effort`).

## What the default model asks for

Since C4visual 0.5.1 the default is **Claude Opus 5.6** (`claude-opus-5-6`), before that it was
`claude-opus-5-5`. Both have the same list prices.

Opus 5.6 requires that Anthropic keeps the requests for 30 days; an organization with zero data
retention can use it only with Anthropic's approval
([Anthropic's data retention](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention)).
If your rules do not allow that, set `C4V_AI_MODEL=claude-opus-5-5` before the first start, or enter
`claude-opus-5-5` in „Model“.

**An upgrade never changes your model.** An install that still uses an earlier default shows
„Newer model recommended“ on **Administration · AI assistant**, with what changes. „Check and
switch to …“ checks the connection with the new model and saves it only when Anthropic accepts it.
A model you chose yourself brings no such notice.

## Switch it off

Clear „Enable AI assistant“ and save; „Disable AI assistant?“ asks first. Running replies and running
drafts of texts stop, and no new AI call starts; what they used counts. The drafts of interviews are kept, people can still read their own interviews, and proposals
already sent keep their review and comments. When you switch it on again, a stopped reply does not
resume by itself; the person sends their answer again. No new value stream review can be started, and the
weekly schedules pause; the reports already made stay readable. To stop only the interviews about
instructions, clear „Draft processes from instructions“ instead; to stop only drafts of documents and test cases, „Draft documents with AI“. A draft of a document that
is there already stays with its person, who can still see and discard it until it is deleted after 24 hours at the latest.

What you switch off is saved first and by itself, also when another field is wrong. When somebody else has the page open and saves another setting, it stays off. An exception is a page that was opened before the update to 0.6.7
and not loaded again since: it still sends all settings as they were then. The audit log names every switch that was turned.

Removing the key and restarting stops new calls as well; the page then shows the key as „Not
configured“.

## What the assistant drafts

The assistant drafts through the same kinds of edits as the guided forms. The person checks a
plain summary of every change and confirms it before sending; only what they confirmed becomes
the proposal.

Processes become a BPMN diagram with one pool, one lane per role, plain tasks, simple either/or
branches (two or three named branches), parallel branches that all run (two or three, joined
again) and loops that repeat a part until a question is answered; these blocks nest at most one
level. Other loop shapes, other gateways, events other than start and end, subprocesses and
message flows are not drawn; what the assistant cannot express stays an open point for the Expert.

A diagram the assistant generated in the interview follows later changes: a renamed step, another
performer or a changed system is drawn again. A diagram that was drawn before the interview (by
an Expert in the modeler) is never redrawn: the assistant links systems, data and performers of
its steps and lanes, and records a renamed, new, removed or reordered step as an open point for
the Expert who maintains the drawing. The assistant resolves open points an answer settles and
renames a process whose name no longer fits; a role it cannot remove because another department's
processes still name it stays, with an open point.

A process the interview creates starts with the review status „Draft“ (`review_status "draft"`).
The assistant may set a process of the department to „In review“ at most, never to „Approved“ or
„Needs rework“: those are the verdict of a review session
([Mark how far a process is agreed](../use/keep-your-department-current.md#mark-how-far-a-process-is-agreed)). It does not archive, restore or
delete a process; that stays on the process page.

Along the value streams, the assistant places each core process of the department on one stage
per value stream, names the processes that follow it (its own department's, or another
department's existing process), removes a wrong follow-up and records a hand-off hint the person
declines (`notTriggers`). It never creates or changes another department's process or a value
stream: a follow-up that does not exist yet, or what starts a process from another department,
becomes an open point. Without a value stream in the catalog it skips the stages and still asks
what follows ([Value streams and hand-offs](../model/value-streams.md)). It neither asks which steps
are described in a process of their own nor sets or removes that link
([Linked processes](../model/linked-processes.md)). Its instructions tell it that a linked process
runs inside the step and is no follow-up because of the link.

KPIs (Kennzahlen) and reports (Berichte) are the department's own: the assistant drafts them with
their definition, unit, direction, target, other names, pitfalls and questions, and a report with
its tool, its KPIs, its recipients and its rhythm. A KPI the person names as their department's own
is drafted there with the name they use, also when another department has a similar one; the
review then shows the two KPIs with the same name (C4V-KPI-008). A report may list another
department's existing KPI when the person means that one, and the assistant never changes it. It
does not link a KPI to data (`from`, `aggregation`, `time`, …): what the person says about how a
figure is computed goes into its description, a pitfall or an open point for the Expert. A KPI's or
a field's definition, pitfalls, other names and questions hold only what the person said, never the
interview's own rules: that IT links a figure to its data is no pitfall. For the Stammdaten groups
the department maintains and the records its own process steps write, the assistant adds fields with a name and meaning and
describes existing ones (meaning, code list, other names, pitfalls), exactly what a KeyUser of the
department may propose
([key users and fields](../adr/0041-keyuser-fields-of-department-data.md)); a field's type, key,
unit, references, the leading system and the record's structure stay with IT. A field of other
data is refused.

Where no guided edit fits, the assistant may write text straight into the department's own `.c4v`
file. The review marks it „Free text — review carefully“, and the Expert reads it line by line
before merging. Every interview proposal passes the same check as any other: it may not add new
errors.

If the outcome of sending an interview is unknown (for example after a crash), see
[Interview submission recovery](interview-submission-recovery.md).
