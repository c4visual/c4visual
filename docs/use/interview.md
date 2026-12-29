# The department interview

<p class="lead">For heads of department and everyone invited to an interview: what to expect, how to answer and what happens to your answers. You need no knowledge of the architecture files or the diagram tools.</p>

In the interview an AI assistant asks about your department's work: who works there, which systems
and tools you use, which data you maintain and how your processes run. Your answers become a draft,
and the draft becomes one change proposal for your department. IT reviews it before it counts;
until then nothing in the company architecture changes.

## The invitation

1. IT invites you in the app. If your installation sends email, you get an invitation email with
   the link; otherwise IT tells you, usually with a short text and the link to C4visual. If you have never signed in, IT invites your email
   address: the invitation waits for you and appears when you first sign in with your company
   account.
2. Sign in. If you have no other role in C4visual, **My Interviews** opens straight away. Otherwise
   you find the page under your initials at the top right.
3. **My Interviews** lists your invitations with **Department**, **Status**, **Invitation expires**
   and **Last activity**. An invitation about one process of your department names that process under
   the department; see
   [An interview about one process](#an-interview-about-one-process).
4. Each row has one action, by its state, as the table below shows. Opening it sends nothing to the
   AI yet.

| Status | What it means | The row's action |
|---|---|---|
| **Invited** | You have not begun yet. | **Begin interview** |
| **Active** or **Paused** | The interview is under way. | **Continue interview** |
| **Submitted** | You have sent it. | **View proposal** |
| **Expired**, **Not continued** or **Revoked** | The invitation is no longer valid; it is valid for a limited time only. | Ask IT for a new one. |

::: info When the assistant is off
If the interview shows **Interview currently unavailable**, the AI assistant is switched off at the
moment. **Go to my interviews** takes you back; proposals you have already sent stay available.
:::

## Read the data notice

Before the first question comes **Before you begin**: what the interview is for and which data it
sends. Take a moment to read it.

1. If the invitation names a focus, **Today the focus is on …** shows it, with the inviter's note:
   the assistant starts there and only then asks briefly about other big gaps.
2. **Data notice and retention** says what goes to the AI provider Anthropic (see
   [What the AI sees](#what-the-ai-sees)) and how long your installation keeps the conversation and
   the draft. IT sets these periods; the app shows the ones actually configured.
3. If your IT has set up email, you can tick **Let me know by email when IT requests changes to my
   proposal**. It is optional and off unless you tick it.
4. Tick **I have read the notice and want to begin the interview**. Only then can you choose
   **Begin interview**, which starts the interview. The assistant then opens the conversation: it
   greets you, says in a few sentences what it already knows about your department and asks its
   first question. For this, everything [What the AI sees](#what-the-ai-sees) lists except your
   answers and notes is sent; nothing you write is sent before your first answer.
5. If IT changes the notice later, the app shows it again the next time you open the interview, and
   you tick the box and choose **Begin interview** again before you carry on.

::: tip Data protection
If you have questions about data protection, for example whether the works council has been
informed, ask your IT before you begin.
:::

## Answer the questions

The **Conversation** is on the left, the **Draft** and the **Open points** are on the right. On a
narrow screen you switch between **Conversation**, **Draft** and **Open points** at the top; nothing
is lost when you do. The conversation follows the newest message; if you scroll up to read, it stays
where you are and offers **Jump to latest**.

1. The assistant asks one question at a time, in plain words. Each line of the conversation says
   who is speaking: **Assistant** or **You**.
2. Write your answer in the field **Your answer**. Enter starts a new line; **Send** or Ctrl+Enter
   sends the answer.
3. Answer the way you would explain it to a new colleague: who does something, in which order, in
   which system or with which Excel list. If you do not know something, say so; the point then
   stays open.
4. You can paste existing notes as text; pasting alone sends nothing. Documents and files cannot be
   uploaded, and the length of a text is limited.
5. While the assistant is writing, **Preparing answer** is shown and you cannot send.
   **Stop response** cancels that answer; the last checked draft stays.

::: warning Roles, not people
Name roles rather than people (order processing rather than a particular person), and no
passwords, customer data or other confidential content.
:::

You can answer in German or English. DE / EN at the top switches the language of the interface and
of the following questions; earlier answers stay as you wrote them.

If an answer cannot be completed, for example because the connection drops, the app says so and
offers the next step. Your last checked draft is kept in every case.

Once a process of your department is clear, the assistant asks where it sits along the company's
value streams (on which stage, such as the order or the shipping) and which process follows it,
also one in another department. It records only processes that exist: a follow-up nobody has
described yet becomes an open point for IT. **What will be sent as a proposal** lists these
placements with the rest.

The assistant does not ask whether a step is described in a process of its own. Link such a step
afterwards in the process editor
([Link a step to the process that describes it](keep-your-department-current.md#link-a-step-to-the-process-that-describes-it)).

### When the focus is KPIs and reports

If the invitation names the focus **KPIs and reports**, the assistant asks about the figures your
department owns and reads:

- what each KPI means (its definition), its unit, whether higher or lower is better, its target, the
  other names people use for it, what to watch for when reading it and which questions it answers;
- which reports show the KPIs, in which tool (a system or an Excel list), for whom and how often;
- for the data your department maintains or creates, what its fields mean and which codes they
  take, for example the codes of an order type.

Give the definition the way you would agree it with Controlling: what counts and what does not, and
over which period. If a KPI belongs to another department, say so: the assistant lists that
department's KPI in your report instead of creating a second one. A KPI you name as your
department's own is recorded under your name for it, also when another department has a similar
one; the review then shows both (C4V-KPI-008).

How a figure is computed from the data (which field, which date, which filter) and a field's type,
key and references stay with IT. The assistant writes down what you say about them in the
definition or as an open point, and an Expert links the KPI to its data later.

Name every recipient of a report, and say whether you mean a department as a whole or a role in it,
for example the Sales department as a whole and the role Managing director. Some names are both,
Management for example; when it is unclear, the assistant asks once.

::: warning Codes, never records
Name codes and what they mean, never records: no customer names, amounts or the figures of a month.
A target such as at least 95 % is fine.
:::

The **Draft** shows your KPIs, reports and field descriptions in cards of their own
([Check the draft](#check-the-draft)). **Findings** shows, for example, a KPI without a definition,
and **What will be sent as a proposal** lists each of them before you send
([Review and send](#review-and-send)).

## An interview about one process

IT can invite you to talk about one process of your department, often after a review found gaps
in it. The start screen then names the process and says that the assistant works in
two passes:

1. Checking: the assistant walks through the process as C4visual holds it today, step by step
   and in its order: who does the step, in which system, with which data. For each step it asks
   whether that is still right. Say what has changed; the assistant puts the correction straight
   into the draft.
2. Filling in: then it asks about what is missing, the most important first: steps without a
   system, data a step reads or writes, data typed in again by hand between systems, what comes
   before and after the process, the KPIs that measure it, and who owns it. The owner becomes an open point; state it afterwards on the process page
   ([Say who answers for a process](keep-your-department-current.md#say-who-answers-for-a-process)).

If you mention another process of your department on the way, the assistant records that too, and
the review marks it as outside the interview's process. If the process has a diagram drawn by IT,
the assistant does not redraw it: a missing step or another order becomes an open point
(**Redraw in the process editor**) that IT draws in afterwards.

## An interview about instructions

Your department has brought in its work instructions, but no process yet? The assistant reads the texts, drafts the
process they describe and puts each instruction at its step. Your admin must have switched this on.

1. On `main`, open **Instructions** and find the card **Without a process**. Choose **Draft a process from these**.
2. Tick the instructions and test cases that belong together, up to ten of one department. The line below shows how
   much text that is. Nothing is cut: when it is too much, choose fewer. An instruction kept in another system cannot
   be chosen, because its text is not here.
3. **Continue to the interview** takes a key user to the own interview. Experts and admins read **Continue to the
   invitation**: the instructions are filled in, and they choose whom to ask.
4. The start page lists the instructions under **The assistant reads these instructions**. Clear the tick of one it
   should not read. Read the data notice: this time the complete texts go to the AI provider, with any names in them.
5. The assistant first says which process the texts describe. Say whether that is right. After this first answer it
   drafts the process and asks only about what the texts leave open or say differently: the order, who does a step, in
   which system, with which data, and the exceptions. A test case only fills gaps: its expected results are no steps.
   *Check the order of the steps with care:* separate instructions rarely say which one comes first, so the assistant may guess it.

Under **Instructions**, beside the draft and in the summary, you see where each one goes. To change it, say so in the
conversation, for example *The checklist belongs to the whole process* or *Leave the old instruction out*. When a step
goes from the draft, the instruction loses its place there, and the open points say so.

The assistant never changes the instructions themselves. When somebody changes one while you talk, the summary says
so and you confirm it again.

## Check the draft

The **Draft** shows what your answers have turned into so far. It is checked again after every
answer and is not published yet. The AI can make mistakes, which is why you review it.

| Card | What it shows |
|---|---|
| **Who works here** | Your department's roles, with the number of people if you gave it. |
| **Systems and tools** | Which systems your department uses, and what for. |
| **Local tools** | What your department runs itself, such as an Excel list or a paper form. They carry **Local · needs review**: IT will look at them. That is no reproach; it is exactly what IT wants to know. |
| **Proposed data maintenance** | Which data your department will maintain, or stop maintaining. |
| **Processes** | Your processes step by step, with the system and the data of each step. A step **Without IT** is done by hand. **Show process diagram** shows the flow diagram the assistant drew from it. |
| **KPIs** | Your department's KPIs, with unit, target, definition and other names. |
| **Reports** | Your department's reports, with their tool and rhythm, the KPIs they show, other names and who receives them. |
| **Fields** | The fields of your department's data that your answers add or describe, with their meaning and codes. Type, key, references and the leading system stay with IT. |
| **Findings** | What the check found, compared with your department's previous state. |

If something is wrong, tell the assistant in the conversation. Or correct an entry yourself:
**Edit** opens **Correct draft entry**, **Check and apply correction** saves it, **Back** cancels. A
correction does not ask the AI. For a KPI you correct its definition, unit and target, for a report
and a field their description.

A process the interview adds comes in as a **Draft**. The assistant marks a process **In review**
at most, never **Approved**: whether it is agreed is decided in a review session after IT merged
the proposal
([Mark how far a process is agreed](keep-your-department-current.md#mark-how-far-a-process-is-agreed)).

## Open points

**Open points** collects what the interview could not settle yet: unanswered questions, details that
do not fit together, and changes the draft could not take on.

1. Each point names what it is about, what is unclear and what you can do.
2. The assistant draws choices, parallel work and simple loops (a part that repeats until a question
   is answered). What it cannot draw, such as a loop with several ways back, appears as an open
   point (for example **Open question about repetition** or **Open question about concurrent
   tasks**) rather than as an invented diagram.
3. You need not resolve every point. Open points go to IT with the proposal, and IT settles them with
   you.

## Pause and continue

1. **Pause** at the top saves the state and takes you to **My Interviews**. If an answer is still
   running, the app asks first.
2. Later you open the interview again with **Continue interview** and carry on with **Continue**.
   The conversation and the draft are as you left them.
3. If the company architecture has changed in the meantime, the app checks the draft again.
   Whatever changes as a result, you confirm again before sending.
4. If the interview is open in another window, you can only read along here. **Take over here**
   moves it to this window.

::: info An interview left alone ends
An interview without activity for some time, active or paused, ends as **Not continued**. Every interview also has a last day, counted from its beginning; after it, it reads **Expired**. The
periods are shown under **Data notice and retention**.
:::

## Review and send

When you are done, **Review summary** opens the summary.

1. **What will be sent as a proposal** lists every change in plain words. This list comes from the
   checked changes, not from a new AI answer.
2. **No new errors** means: the draft brings no new errors into the model. Older findings of your
   department may remain.
3. Below it are the draft and the **Open points** once more.
4. **Free text — review carefully** marks text the assistant wrote directly because no ready-made
   change fitted. **Read the actual technical text** shows it. You need not understand it; IT checks
   it line by line.
5. Tick the box that you have reviewed the changes and open points, and choose **Send proposal**. To
   change something first, **Back to conversation** takes you back. The box and both buttons stay
   at the foot of the window while you scroll through the summary.

::: tip The summary left open in the background
You can leave the summary open while you work in another tab or window: when you come back, tick
the box and send. Only if the interview was taken over in another window does the summary say so
above the box; **Take over here** brings it back, and you review the summary again.
:::

Sending ends the interview: afterwards you no longer change the draft.

::: warning If the connection drops while sending
Choose **Check status** and do not send again; while it checks, **Checking submission** is shown. A
second proposal is never created.
:::

## After sending

1. **Proposal sent** confirms it and gives the number, for example **Proposal #12**.
   **View proposal** shows it.
2. IT reviews the proposal like any other. It can accept it, decline it or send you a question, a
   Rückfrage (see [Answer a Rückfrage](#answer-a-rückfrage)).
3. In **My Interviews** the interview shows its proposal and where it stands: **In review**,
   **Accepted** or **Declined**.
4. Until the proposal is closed, you can read it and comment on it. You do not change files; IT
   makes the corrections.
5. Once the proposal is accepted or declined, your access to it ends. Accepted, it becomes part of
   the company architecture, and everyone who may read it sees your department in its new state.

Nobody withdraws a sent proposal, you included. If it should not count, IT declines it.

## Answer a Rückfrage

When IT has a question, it marks the proposal as a Rückfrage, shown as **Changes requested**.

1. In **My Interviews** the interview shows **Changes requested**.
2. **View proposal** and then **Reply** open the **Proposal conversation** with IT's question.
3. Write under **Reply** and choose **Send reply**. Your reply ends the Rückfrage, and IT continues
   the review.

A Rückfrage does not reopen the interview: you answer in the conversation, IT changes the proposal.
Without a Rückfrage the same way in is called **Proposal conversation**.

## What the AI sees

The interview sends to the AI provider Anthropic:

- your answers and the notes you paste,
- an excerpt of what C4visual already holds about your department,
- the summary of IT's catalog that the assistant needs (the names of the systems, say),
- the names of other departments' roles, so that a process can show who takes over a step,
- the names of other departments' KPIs and their other names (no definition, target or report), so
  that a report of yours can list them,
- the names of other departments, so that a report of yours can go to a department as a whole,
- the value streams and their stages, plus the keys, names and stage assignments of other
  departments’ processes, so you can identify the process that receives a hand-off,
- the fields of the data your department maintains or creates, as part of the catalog summary,
- in an interview about one process: that process in full, with its steps, lanes, systems and
  data, its place on the value stream, what comes before and after it, open hand-off hints and
  the check's findings about it,
- in an interview about instructions: the complete texts of the chosen instructions, with every answer again. Of
  pictures only their descriptions,
- the project briefing that IT may have written for the interviews, and the focus of your
  invitation: they guide which questions come first, they are not taken as facts about your
  department. You see the focus, not the briefing.

Other departments’ process steps, diagrams and findings stay on your installation.
**Begin interview** sends this context so the assistant can open the conversation. Your first
answer is sent when you submit it. When you
choose **Send**, the text may first go to Anthropic to be counted, even if a usage limit then
prevents the answer.

::: info Who sees the conversation
The AI changes nothing itself: it only proposes what you review and send. An Expert in IT accepts
or declines the proposal. Your installation stores the conversation and the draft. Until you send,
only you see them in the app; once you have sent the proposal, the Experts and admins see the
conversation with it, and you see it while the proposal is open. The
conversation is deleted after the periods shown under **Data notice and retention**. The summary of the changes and the open points stay with the proposal without a time limit.
Anthropic keeps requests for a time of its own ([AI in C4visual](../operate/ai-assistant.md#ai-in-c4visual)).
:::

## Start an interview as a key user

Key users can start an interview for their own department themselves, without an invitation.

1. Open **My area** on `main`. When the AI assistant is switched on, it shows **Department interview**.
2. **Begin interview** creates the interview and takes you in; from there it continues as in
   [Read the data notice](#read-the-data-notice). When you already have an open interview, its one
   action stands there instead, for example **Continue interview**.
3. Later you find it under your initials at the top right, in **My Interviews**.

If someone else is interviewing about your department at the moment, the app says so. Each person
sends their own proposal, and IT reconciles them. As a key user, too, you no longer change an
interview proposal yourself once it is sent; you reply as in
[Answer a Rückfrage](#answer-a-rückfrage).

## Invite to an interview (Experts)

Experts and admins invite; an admin must first have switched on the AI assistant under
**Administration** › **AI assistant** ([setup](../operate/ai-assistant.md)).

1. In **Review** open the tab **Interviews**. It lists **Invitations and interviews**.
2. **Invite** opens **Invite to an interview**. Under **Invite by** choose how you name the
   person:
   - **Known account** for someone who has signed in before: pick them under **Person**
     (**Choose known account**).
   - **Email address** for someone who has never signed in: enter it under **Email address of
     their company sign-in**. It must be the address the company sign-in reports for them; if it
     belongs to an account that has signed in, the dialog switches to that account.

   Then choose the department under **Department** (**Choose department**). For an interview about
   one process, choose it under **Process (optional)**: the list offers the department's processes
   that are not archived; **Whole department** keeps the ordinary interview. Then **Invite**.
3. Optionally set a **Focus**: the assistant asks about these areas first and goes deeper there,
   then checks other big gaps only briefly. Choose any of the focuses in the table below.
   **Note on the focus (optional)** takes up to 500 characters, for example *Above all the
   quotation costing, please*. The person sees the focus before beginning, and the review shows it
   with the proposal.
4. Tell the person. If your installation sends email, C4visual sends them an invitation email
   with the link to **My Interviews**; otherwise it sends nothing. The list shows until when the
   invitation is valid. After inviting an email address, the page also shows a text with that
   link to send yourself; **Copy text** copies it.
5. An invitation by email address waits under **Awaiting first sign-in** until the person first
   signs in with that address; it then moves to **Invitations and interviews** as an ordinary
   invitation. It expires like any other invitation, and so does the stored address.
6. **Revoke** ends the access of an invitation that is no longer needed, or deletes one that is
   still waiting. The person's other roles stay.

To invite someone about the process you are looking at, open its page under **Processes**, choose
**More actions** and **Interview about this process**: the dialog opens with the
department and the process filled in. The list then shows the process under the department, and
the proposal's review names it and marks changes to other processes.

| Focus | What the assistant asks about |
|---|---|
| **Process review** | It walks the department's existing processes step by step and has each step confirmed or corrected. |
| **Master data** | Which master data the department reads or maintains, in which system. |
| **Systems** | Which systems are used, by whom and for what. |
| **Tools and spreadsheets** | Local tools and Excel files, who feeds them and which system data they copy. |
| **Roles and people** | Roles, headcounts, responsibilities and who does which step. The model holds no skills of individual people; such points become open points. |
| **Capabilities** | What the department provides for the company and which systems support it. |
| **KPIs and reports** | The KPIs the department owns, what each means, its unit, target and other names, the reports that show them, for whom and how often, and what the fields of the data the department maintains or creates mean. How a figure is computed from data stays with IT: the assistant records it as a description or an open point ([what the assistant asks](#when-the-focus-is-kpis-and-reports)). |
| **Process chain and hand-offs** | Where each of the department's processes sits along the value stream, what starts it and what follows it, and every hand-off to or from another department. A follow-up in another department must exist there already; one that does not becomes an open point for the review. In an interview without this focus the assistant asks about it briefly, once per process. |

## Where next

- [Review and decide](review-and-decide.md#review-interview-proposals): how IT reviews the proposal
  once it arrives.
- [Keep your department current](keep-your-department-current.md): change your department with
  forms instead of a conversation.
- [Common questions](faq.md): rights, proposals and what the AI is needed for.
