# Common questions

<p class="lead">Short answers for everyone using C4visual: where to begin, what a view mode and a proposal change, whether you need AI, what you can import and export, and why a page is in English.</p>

If an action fails, start with [When something does not work](troubleshooting.md).

::: tip Where to find this page
Open **Help** from the account menu or the command palette. In the help's navigation, this page is
under *Use*.
:::

## Where do we start with our own company?

Choose a useful question and one pilot department, then follow
[From an empty install to your company model](../getting-started/rollout.md). An Expert can import a
systems list directly into an empty install. A CLI upload is an alternative, not a required
preliminary step.

## Does a view mode give me more rights?

No. The modes **Management**, **Key user** and **Expert** change how much detail the screen shows.
Your role and department scope decide what the server permits: a viewer who switches to **Expert**
mode still cannot save changes. See [view modes](read-the-architecture.md#choose-how-much-detail-you-see)
and [roles](../operate/sign-in.md#the-four-roles).

## Why can I see other departments but change only my own?

| Who | Reads | Changes |
|---|---|---|
| A person with an app role | The company model | What the role allows |
| A key user | The company model | Proposals for their own departments only; directly the review status of their departments' processes and the approval of their departments' instructions |
| A person invited to an interview, without a role | Only their own interview | Only the proposal of that interview, as far as it is permitted |

See [the key user guide](keep-your-department-current.md) and [the interview guide](interview.md).

## Does sending a proposal publish it?

No. Sending creates or updates a proposal; an Expert reviews it before merging it into the shared
model. A key user of the department may approve a proposal that changes nothing but its documents. A request for changes is answered in the proposal's conversation. An interview participant's
reply does not reopen the submitted interview or restore file-editing rights. See
[following proposals](keep-your-department-current.md#follow-your-proposals) and
[after an interview](interview.md#after-sending).

## Why does an instruction read **Taken over** and not **Approved**?

An Expert accepted the text, and nobody from the department has said yet that it is right. Work by it all the same. A key user of the
department opens it and chooses **Still valid**; then it reads **Approved by … on …**. In a department without a key user it stays
**Taken over** ([What an approval says](keep-your-department-current.md#what-an-approval-says)).

## Why did warnings about missing work instructions appear?

Your department has its first work instruction. From then on C4visual names its other processes on a value stream that have none
yet. Or an admin has chosen **Always**. An upgrade alone brings no such
warnings. An admin can change this for the company or for one department
([Warnings about missing work instructions](../operate/customization.md#warnings-about-missing-work-instructions)).

## Why do I get no reply to my report?

Because C4visual does not store who sent it. When the line about open reports is gone from the page, the report
is settled. If you need help now, the dialog may say where to get it
([Say that something is wrong or missing](read-the-architecture.md#say-that-something-is-wrong-or-missing)).

## Do we need AI to model the company?

No. Forms, the process editor, spreadsheet imports and architecture files work without the
assistant, and so do instructions and test cases. Interviews and [drafts of texts](ai-drafts.md) require it to be enabled, the drafts with a switch of their own. Read the data notice before starting; it explains
what is sent and the configured retention. IT handles the
[assistant setup](../operate/ai-assistant.md), not the department contact.

## Does what stands under **Knowledge** count, and do we need a second container for it?

Your company's own documents count. Manuals, wikis and lists of tables from others stand below them and say
whose they are: **From the vendor**, for example. Reading them and searching them by words needs no second container; bringing new ones in and
searching by meaning does ([The knowledge container](../operate/knowledge-container.md#do-you-need-it)). No
search goes to an AI provider, and an AI client reads a source only after somebody has said yes for it
([Knowledge about your systems](../model/knowledge-sources.md)).

## What does a finding mean, and does it block us?

In **Key user** and **Expert** mode click its name: it says what it means, why it matters and how to fix it.
Only a change that adds a new error is refused; warnings and info block nothing
([Work through the findings](read-the-architecture.md#work-through-the-findings)).

## Can we import Visio, draw.io or Structurizr diagrams?

There is no direct import for those formats in this version. Use your diagrams as a discussion aid
and transfer inventories through the Excel/CSV template or architecture files. C4visual constructs
its views from the resulting model. See [spreadsheet import](../model/import.md).

## Can we export PDF or PowerPoint?

PDF yes, PowerPoint not yet. **Export** in a view's header saves a diagram as SVG, PNG or PDF and a
table as CSV or Excel; put an SVG or PNG on a slide. Use the app's shared ref links to discuss the
same model state. See [Take a picture or a table into a report](read-the-architecture.md#take-a-picture-or-a-table-into-a-report).

## Can we remove the demo and start again?

Loading the demo onto an empty install writes it into the repository history. There is no action
that removes the demo. Ask IT to start over as the [installation guide](../operate/install.md#install)
describes, with a backup first if there is anything to keep.

The read-only demo loaded alongside your data does not replace your own model; it has no remove
action either. For a team exercise, use a disposable [demo install](../operate/demo.md).

## Why can I not send my proposal?

Read the reason for the refusal. Missing references, a changed target or a scope restriction need
different corrections; repeating the same request does not repair them. See
[the proposal path](keep-your-department-current.md#how-a-change-becomes-a-proposal) or
[reviewing and sending an interview](interview.md#review-and-send).

## Why is a page in English?

The guides and the [diagnostics](../reference/diagnostics.md) are German and English; the other reference pages (the language, the CLI,
the configuration and the glossary) are English only. Help opens the guide for your current view mode
in your interface language, and its language switch changes to the other version of a page. The
German help shows an English reference page in its own German frame and says that the text is English.

The help files and their pictures belong to this installation and work without internet; external
reference links may still need it.

## Where next

- [When something does not work](troubleshooting.md): what to check when an action fails.
- [From an empty install to your company model](../getting-started/rollout.md): the order of work
  for a rollout.
- [Read the company architecture](read-the-architecture.md): the views and how to read them.
