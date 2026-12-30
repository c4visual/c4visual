# From an empty install to your company model

<p class="lead">For the people who introduce C4visual together: department contacts, Management and IT. An order of work from the first inventory to KPIs and their sources, not a promise that the company is modelled in a fixed number of days.</p>

Start with one department and a useful question, for example: where is customer data entered twice
between sales and shipping? A first shared model can have known gaps. Record them instead of
filling them with assumptions.

::: tip The help beside the plan
During the rollout, **Help** in the account menu opens the guide for your current view mode in a
separate tab. Return to this plan to coordinate the next step.
:::

## Agree who does what

| Who | Does |
|---|---|
| *The admin* | Provides the address, the sign-in and the roles. |
| *An Expert* | Keeps the shared catalog and reviews proposals. |
| *Each department* | Names a contact who can explain its work; a key user can propose changes for that department and approves its instructions. |
| *Management* | Names the questions the first review should answer. |

Ask IT to [install C4visual](../operate/install.md) and [plan the roles](../operate/sign-in.md#plan-roles-and-departments).
Give the Expert access first. Once the departments exist in the model, IT assigns the key users'
department scopes. A person without a company-wide role can still be invited to their own
interview; that invitation does not grant access to the company model.

## Choose how to enter the first inventory

Choose one starting path:

| Path | For | What it does |
|---|---|---|
| *A spreadsheet* | A list of systems at hand | An Expert downloads the systems template, fills in the known systems, owner departments, sites and used-by departments, and checks the preview. The first import creates the workspace and the company as well as the departments and sites the systems sheet names. It is a first commit on `main`, not a proposal ([starting an empty install](../model/import.md#starting-an-empty-install)). |
| *Architecture files* | IT already maintains them | An Expert creates and uploads a workspace with the [tutorial](../model/tutorial.md) and the [workspace guide](../model/concepts.md). |
| **Set up your own company** (**Eigenes Unternehmen anlegen**) | No list at hand | On the empty landscape, an Expert or admin creates the company and the department IT as the first commit, by default with the value stream Order-to-Cash; the import then adds to it. |

An initial CLI upload is *not* a prerequisite for the spreadsheet.

::: warning The demo stays in the history
Do not load the demo onto a repository that will hold your real company unless you intend to keep
that history.
:::

After the first commit, import interface lists and the master-data matrix. For a substantial update,
create a scenario from the current model, import there and propose its changes for `main`. Review
the preview and its reasons before accepting; if the file changes, check it again. The
[import guide](../model/import.md) explains matching, the operation limit and the supported
columns.

## Try one department, then collect the others

Choose the route that fits the department:

- *An interview:* IT enables the assistant, and an Expert or an admin invites the person for a
  declared department: a known account, or the email address of their company sign-in, which
  waits under **Awaiting first sign-in** until they first sign in. The person reads the data notice before starting. See
  the [interview guide](../use/interview.md), including its
  [invitation section for Experts](../use/interview.md#invite-to-an-interview-experts).
- *Key user forms:* a key user records roles, tools, usage and data flows in **My area**, describes
  processes with the process editor and proposes the department's KPIs, reports and fields. See the
  [key user guide](../use/keep-your-department-current.md).
- *Existing files:* an Expert can maintain the DSL directly. This is optional for department
  contacts; see the [Expert tools](../model/expert-tools.md).

An interview draft or a form proposal is not the published company model. The department checks
names and open points; an Expert reviews the proposal. First finish that loop with the pilot, then
let other departments work in parallel at a pace the reviewers can handle.

## Reconcile and publish a useful baseline

An Expert reads each proposal, asks about unclear points and decides whether a local tool stays
local, becomes a catalog entry or maps to an existing one. A similar name alone is no proof that two
tools are the same. See [Review and decide](../use/review-and-decide.md).

Read the [findings](../use/read-the-architecture.md#work-through-the-findings) with the department
contacts. A finding is a question or a rule result, not proof that somebody did something wrong.
Decide which missing interfaces or unclear leading systems matter first, and who checks them.

The Expert takes a first [snapshot](../use/scenarios.md#create-a-snapshot) once the group agrees what
the current model represents. Show Management the [views](../use/read-the-architecture.md), the
important findings and the known open questions. Further changes can go through proposals and
scenarios without losing that baseline.

## Bring one process to the end first

Start with one value stream and open the maturity badge above its map: **What helps next?** names at most three problems, what would help and who can solve them
([See what helps next](../use/process-map.md#see-what-helps-next)). Bring one process to the point where people can rely on it before you begin with all of them.

## Walk the processes along the value streams

Once the departments' processes are in, discuss how they connect. An Expert declares the value
streams in the catalog, such as Order-to-Cash, with their stages; each department places its core
processes on a stage and names their follow-ups, in the forms or in its interview
([Value streams and hand-offs](../model/value-streams.md)).

Then hold review sessions along the **Process map**, one value stream or one area at a time:

1. Open a process and go through it with its key users, with **Present** if the room needs a big
   picture. Everyone notes what comes up under **Comments**, on the process or on one of its steps
   ([Note remarks during a review](../use/read-the-architecture.md#note-remarks-during-a-review)).
2. Set the process's review status as the discussion ends: **In review** while it is being agreed,
   **Approved** once it matches how the department works, **Needs rework** when something has to
  change ([Mark how far a process is agreed](../use/keep-your-department-current.md#mark-how-far-a-process-is-agreed)).
   Also state who answers for it, a role or function and never a person
   ([Say who answers for a process](../use/keep-your-department-current.md#say-who-answers-for-a-process)).
   When two departments describe the same work, one describes it and the other links its step to
   that process ([Linked processes](../model/linked-processes.md)).
3. Colour the map by **Review status** to see the progress; Experts follow up the open comments
   under **Architecture** › **Comments**.

The value stream's maturity score, from 1.0 to 10.0, shows what is still missing, such as stages
without a process, processes without a diagram or not yet approved, and hand-off hints nobody
answered ([Read the maturity score](../use/process-map.md#read-the-maturity-score)). While the AI
assistant is on, an Expert can ask for a second opinion with **Create AI review** and invite the
people who run a weak process to **Interview about this process**.

## Who looks after what

Each kind of content has one owner, and each builds on the one before. Start from the top:

| Order | Content | Who looks after it | Start when |
|---|---|---|---|
| 1 | *Catalog*: systems, interfaces, master data, value streams | IT, as Experts | The install runs |
| 2 | *Processes*: steps, roles, the systems they use | The department's key users; an Expert reviews | The department and its systems are in the catalog |
| 3 | *Work instructions and test cases* | The department whose process it is: its key users approve them, or an Expert accepts them | The process stands on its value stream with its steps |
| 4 | *Guides to systems*: known errors, settings | IT, as Experts | The system is in the catalog |
| 5 | *Knowledge about systems*: a vendor's wiki and manuals, the list of tables | IT, as Experts, after clearing whether you may keep a copy ([guide](../model/knowledge-sources.md)); an admin sets up the [knowledge container](../operate/knowledge-container.md) first | The guides to that system say what is different in your company |
| 6 | *Pictures in documents* | Whoever writes the text; an admin watches the room and deletes one for good | Together with the text |
| 7 | *Approvals*: is the text right, and does it still hold after a change of its step | The department's key users; Experts for guides to systems and where a department has no key user | The department has a key user and its first text is in |
| 8 | *Reports of readers*: what is wrong or missing | Whoever approves the text; an Expert for systems and interfaces | People work with the first instructions. Before that, an admin enters where they get help |

What waits for somebody stands under **To do**: for a department in **My area**, for the Experts in **Review**.

Do not wait until a row is complete: one department goes through all of them while the next one starts with its
processes. How to bring many Word files in, also for a new ERP, is in
[Bring your work instructions in](../use/work-instructions.md). Before the first one, IT reads
[Documents and their pictures](../operate/documents.md): every document shows who approved it.

## Give the interviews a project briefing

When the interviews are part of getting to know a company, for example a new owner's first 100
days, an admin writes a project briefing under **Administration** › **AI assistant** › **Project
briefing**. The assistant reads it before every new interview as background: it decides which gaps
come first and which words the questions use. It is never taken as a fact about a department, and
the people interviewed do not see it (the data notice tells them that a briefing guides the
questions). Paste it, or load one `.md` or `.txt` file of at most 20,000 bytes; **Versions** keeps
the earlier ones, and **Reset** empties it.

A good briefing is short and concrete:

- the company in two or three sentences: products, sites, size, the main systems;
- the goal of the project and its time frame;
- the words people use, especially where departments use different ones;
- what to look at first and what to watch for (lists kept beside the ERP, double entry, handovers
  between sites).

::: warning Nothing confidential
No names of individuals, salaries, credentials or customer data: the text goes to the AI provider
with every interview request.
:::

Under **Notes on the organization**, add a note of at most 2,000 bytes to any entry of the main
state's organization: the company, a legal entity, a site or a department, for example for Einkauf:
interest in supplier evaluation and the Excel lists beside the ERP. A department's interview
receives its own note and those of its parent departments, its sites, their legal entities and the
company. A short example for a fictional company:

```markdown
# Project "Kompass" – first 100 days

Beispiel Pumpen GmbH makes industrial pumps in two plants (Nord, Süd), 650 employees.
Since October it belongs to a new owner. ERP: one system for both plants; CAD and PDM in
engineering; a separate shop-floor system in Süd only.

Goal: by February we understand how an order runs from quote to invoice, where data is
entered twice and which lists live outside the ERP.

Words: "Auftrag" means the customer order, "Fertigungsauftrag" the production order.
Plant Süd says "Arbeitsplan" where Nord says "Routing".

Watch for: Excel files that feed the ERP, handovers between the plants, steps only one
person knows.
```

The invitation adds a focus for one interview
([inviting with a focus](../use/interview.md#invite-to-an-interview-experts)).

## Bring in KPIs, fields and sources

Reporting, and an AI that helps with reports, needs to know what the company's figures mean. A
company of several hundred people does not describe thousands of fields: let the use pull the work,
in this order.

1. *The KPIs Management reads.* Controlling's key user enters the 10 to 20 KPIs Management reads,
   each with its owner and definition, and the reports that show them: **Propose a KPI** and
   **Propose a report** in **My area**
   ([key user guide](../use/keep-your-department-current.md#propose-a-kpi-or-a-report)). Or
   Controlling fills the KPI handbook, which **Download the KPI handbook (.xlsx)** on **KPIs** gives,
   one row per KPI, and an Expert imports it
   ([import guide](../model/import.md#kpis-the-kennzahlenhandbuch)). An interview with the focus
   **KPIs and reports** works as well
   ([interview guide](../use/interview.md#when-the-focus-is-kpis-and-reports)). Every KPI belongs to
   one department; the KPIs of the whole company sit with Controlling or the management. This pays
   off on the first day: one agreed definition per KPI, and the duplicates show up as findings, such
   as an Umsatz in sales beside a Nettoumsatz in Controlling.
2. *Fields where a KPI, a report or an interface needs them.* Not every column of the ERP needs a
   field. Key users propose and describe the fields of the data their department maintains or
   writes ([key user guide](../use/keep-your-department-current.md#propose-and-describe-fields)); IT
   sets the type, the key and the references. Where a Stammdaten object still lists only
   attributes, an Expert turns them into fields at once with **Turn attributes into fields** on its
   page. An Expert then links each KPI to its data
   ([workspace guide](../model/concepts.md#link-the-kpis-to-their-data)). The tab **Data model**
   under **Master data** (in the key user and Expert modes) shows under **Bus matrix** how far you
   are, for example **14 KPIs** and **8 linked to data**; **Without data only** in the KPI catalogue
   lists the rest.
3. *The physical sources, where the KPIs need them.* Once the KPIs are linked to their data, IT or
   the BI partner describes where that data physically lives: the tables and columns of the source
   systems and of the data warehouse (DWH). Again only what the KPIs, reports and interfaces need,
   never the whole database; C4visual takes names, types, keys and mappings, never data values.
   - *The list of columns.* In **Expert** mode, **Download the table list (.xlsx)** under
     **Architecture** › **Data sources** gives the import template of the open version with its
     sheet **Tables**, one row per column already described: the handover to the BI partner
     ([KPIs and where the numbers come from](../use/kpis.md#look-up-the-database-tables)). Or a
     filter query lists the columns of the named tables straight from the database's catalog, for
     SQL Server, PostgreSQL, Oracle and SAP HANA
     ([import guide](../model/import.md#filter-queries)).
   - *The import.* The BI partner or IT fills **Maps** for each column that holds a field, and an
     Expert imports the file with **Import from spreadsheet**, naming the system the tables belong
     to ([import guide](../model/import.md#tables-physical-columns)). An Expert then adds in the
     editor what a list cannot say: what each table holds, the loads into the DWH and the keys that
     join the tables
     ([workspace guide](../model/concepts.md#physical-sources-and-the-data-warehouse)); the
     diagnostics name what is still missing, such as a load no interface carries.
   - *The dbt download.* For a DWH built with dbt, the BI partner downloads the dbt file of the DWH
     system from the **Export** menu (**dbt for the DWH system**, **dbt file (_c4visual.yml)**) and
     puts it into the dbt project: the sources with their tests, the reports and the KPIs, written
     down once ([Expert tools](../model/expert-tools.md#export-the-dbt-file)).

   Until a KPI's way reaches a source column, a caveat on the KPI says which system or list its
   figure is taken from today.

Management follows the progress under **Reporting** on the **Overview**: the KPIs, the reports (of
which local, that is Excel), the share **Linked to data** and, once the sources are described, the
share **Traced to the source**. **Origin as a diagram** on a report's page shows where its numbers
come from, and before a contract ends **What depends on this system?** lists what still hangs on a
platform ([KPIs and where the numbers come from](../use/kpis.md#follow-the-numbers-as-a-diagram)).

## A planning example, by checkpoints

Assume an existing list of about 40 systems, eight department contacts and one Expert available to
review. These are example planning assumptions, not measured throughput or a delivery estimate.
Agree the dates locally; a checkpoint may need another round before the next one is useful.

| Checkpoint | Who prepares it | Ready when |
|---|---|---|
| Before the pilot | IT and the Expert | Sign-in works, catalog ownership is agreed, the first inventory is checked and the pilot department exists. |
| Pilot handoff | One department contact and the Expert | One interview or set of forms has gone through questions, review and merge. The team knows which explanations were missing. |
| Department rounds | Department contacts, key users and the Expert | Each department's input has an owner; duplicate and local entries and open questions are reconciled. Review capacity sets the pace. |
| First Management review | Expert, contacts and Management | A snapshot is named, the important findings are understood, and the next checks have owners. |
| Process round | Key users and the Expert | The core processes stand on their value streams with their follow-ups, each has been through a review session and carries its status, and the open comments have owners. |
| KPI round | Controlling's key user and the Expert | The KPIs Management reads have an owner and a definition, duplicates are settled, and the coverage shows which KPIs still need data. |
| Source round | IT or the BI partner and the Expert | The tables and columns behind those KPIs are imported and their loads into the DWH declared; **Traced to the source** shows which KPIs still lack a source column, and the diagnostics have owners. |

::: tip Start with a problem, not a perfect picture
Do not wait for a perfect diagram before discussing a concrete problem. Do not call the first
inventory complete merely because it imported without errors.
:::

## Where next

- [A tour with the demo company](tour.md): try the views together first.
- [Common questions](../use/faq.md): rights, proposals, AI, imports and exports.
- [When something does not work](../use/troubleshooting.md): what to check when an action fails.
