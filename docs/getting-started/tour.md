# A tour with the demo company

<p class="lead">About thirty minutes through the demo company Muster Antriebstechnik, in four roles: the landscape and the views, today's state against a plan and a snapshot, a key user's proposals, their review by IT, a scenario and a spreadsheet import.</p>

The tour shows each task once. The guides explain them in full: [Read the company
architecture](../use/read-the-architecture.md), [KPIs](../use/kpis.md), [Keep your department
current](../use/keep-your-department-current.md), [The department interview](../use/interview.md),
[Review and decide](../use/review-and-decide.md), [Scenarios](../use/scenarios.md), [Expert
tools](../model/expert-tools.md) and [Import](../model/import.md).

## Before you start

The demo company exists in English and in German. This tour names things as the English one does; the
[German tour](../de/getting-started/tour.md) goes with the German one. Whoever loads it chooses the language, and an install keeps it
([how](../operate/demo.md#english-or-german)). The addresses and IDs, such as `scenario/soll-2027` (the target for 2027) or the user name `einkauf` (purchasing), are the same in both.

Your IT contact gives you the demo's address and tells you which account to use. Open the address
in your browser; you need no command line for this tour. The named accounts below belong to the
prepared demo. In a test install with your company login or other local accounts, use the accounts
your IT contact prepared instead.

Use a demo you may write to for the exercises with proposals, the editor and the import. If IT
loaded the read-only demo beside your own company, follow the reading parts and leave the writing
exercises for a test install. Check the version at the top left before you change anything.

::: info For the person preparing the demo
[A demo for your team](../operate/demo.md) describes three ways to set it up. The prepared demo
from a checkout (`pnpm demo up --language en`) brings the accounts, proposals and interview below; loading the demo company in the
app gives the model, the snapshot and the scenario without them.
:::

### What the demo brings

- `main`: Muster Antriebstechnik as it is today, a maker of gearboxes, geared motors and servo drives
  with about 600 employees. 20 departments along lead-to-cash, 79 processes (22 with a BPMN diagram),
  39 systems and 9 local tools, the shop floor of the main plant and of the assembly plant abroad.
  Its findings: seven Medienbrüche, shadow IT in nine departments, manual interfaces, two direct OT
  accesses and two capability gaps.
- Its KPIs: Controlling's Monthly management report with twelve
  KPIs from order intake to scrap rate, the fields of the master and transaction data behind them,
  and three KPI findings (two KPIs named Revenue, a purchasing report in Excel, a KPI without data).
  Where the KPIs physically come from: the ERP's tables, the CRM's accounts and the data warehouse of
  the hosted BI service with seven fact tables, so 15 of the 19 KPIs reach a source column. The gaps
  stay visible: the customer data loads from the CRM without an agreed interface, and four KPIs are
  not yet traced to a source.
- Its two value streams, the Machine Order (new business, eight stages from Inquiry to Invoicing)
  and the Aftermarket Order (spare parts, replacement drives and service, six stages), with every
  core process on a stage, the hand-offs between the departments and one hand-off hint in each.
- Its 32 documents: work instructions, two test cases and a guide to the ERP's error messages. Nine have their text and pictures here,
  such as Create a purchase order; the others are links into a document control system.
- What others wrote about its systems, such as the invented wiki of the ERP's vendor and the list of the ERP's 300 tables. Nobody
  in the company has approved them. The read-only demo beside your own company has none.
- The snapshot `snapshot/ist-2026-q3`: the state at the end of Q3 2026, before the warehouse system
  handed shipping orders to the carrier portal.
- The scenario `scenario/soll-2027` (ERP consolidation at the assembly plant): the assembly plant's own small
  ERP is retired, the plant plans its assembly orders in the central ERP, and the test bench reports
  through its software instead of straight into the ERP's database. With it comes a DWH of the
  company's own: today's reports run on a hosted BI service whose contract ends on
  2027-09-30 and move to a platform of the company's own, together with the assembly plant's monthly
  report from Excel. And purchasing starts with a new ERP: the step Create a purchase order in Procure-to-Pay
  runs there, so its instruction and its test case have to be revised.
- In the prepared demo only, three open proposals under **Review**:
  - #1 by Julia Schneider,
    `Record the local tool “Quotation costing.xlsx” for Sales, used by Inside Sales`,
    with a Rückfrage (a request for changes) by Thomas Wagner;
  - #2 by Markus Becker, `Head of Purchasing: 2 people, uses EDI Converter`;
  - #3, `Interview: Purchasing`, from Markus Becker's interview on Purchasing: the process Rate
    suppliers with its diagram and one open point.

### Sign in

Open the address: C4visual's sign-in page asks for **Username** and **Password**. Enter one of the
user names below with its password and click **Sign in**. Your IT contact gives you the passwords:
each demo install has its own, and whoever started it finds them in the output of `pnpm demo up` and
`pnpm demo status`.

| Username | Person | Role | Starts in mode |
|---|---|---|---|
| `admin` | Sabine Hofmann (head of IT) | Admin | **Management** |
| `expert` | Thomas Wagner (enterprise architect) | Expert | **Expert** |
| `vertrieb` | Julia Schneider | Key user of Sales (Vertrieb) | **Key user** |
| `einkauf` | Markus Becker | Key user of Purchasing (Einkauf) | **Key user** |
| `management` | Dr. Klaus Richter (managing director) | Viewer | **Management** |

To sign out, click your initials at the top right, then **Sign out**; the sign-in page then says
**You are signed out.** For two people at once, say a key user and an Expert, open a second, private
browser window. DE / EN at the top switches the language; this tour uses the English interface.

## The landscape and the views

Sign in as `management`.

1. **Landscape** shows the **Company landscape**: the figures at a glance at the top, the diagram
   below. In **Management** mode it starts as an overview of closed groups. Above the diagram,
   switch from **By level (ISA-95)** to **By department** and click through: the arrow on IT opens
   the department, the one on the ERP its **System context**, the one on the ERP there its modules.
   The path above the title leads back. **Expand all** shows every system; a click on a card shows
   its details.
2. Switch the **View mode** at the top between **Management**, **Key user** and **Expert**. The
   mode is a presentation, not a permission. In **Expert** mode, IDs, technical details and the
   **Editor** appear.
3. **Processes** opens with the **Process map** of the Machine Order: its eight stages from
   Inquiry to Invoicing from left to right, one row per department. In the row Quotations and
   Costing, click Configure and cost a quotation: its predecessor and its follow-up are
   marked, and the details below the map name them. The badge **Maturity 8.6 / 10** above the map
   shows with a click how completely the value stream is described; in **Key user** and **Expert**
   mode also what costs it points. The line **What helps next?** at the top names what costs time, and who can solve it. Switch **Value
   stream** in the map's corner to the Aftermarket Order, the business with spare parts and
   service. In **Key user** mode a card carries **1 hint**: a hand-off the data flows suggest but
   nobody has written down ([Read the process map](../use/process-map.md)).
4. Below the map, open Order-to-Cash: under **Flow** the BPMN diagram with the system and data of
   each step, below it the **System path**. The process runs through six departments, from
   Inside Sales to Shipping. The step from the order in the ERP to the assembly order in the
   assembly plant's own ERP (Assembly Plant ERP) is a **Manual handover**: the order is typed in again
   by hand. **Responsible:** below the name says who answers for the process, here the Head of Sales. The chip **Status: Approved** in the header says that the process has been agreed;
   in a review session, everyone notes remarks under **Comments** beside the flow. A step can also be
   described in a process of its own: open Post the goods receipt and put the goods away and click Have the
   goods inspected; **Linked process** leads to the inspection that Quality describes.
5. **Instructions** lists the work instructions by process. *Read one beside its process*: under **Processes** open
   Procure-to-Pay, the purchasing process, and click the step Create a purchase order. Choose **Expand comments and instructions**, then
   the tab **Instructions**: the step has an instruction and a test case. Click Create a purchase order: the text opens beside the flow,
   and above it stands who took it over. The instruction at the step Approve the purchase order is approved already: **Approved by Purchasing
   (demo company)**, since in the demo company no person stands behind it. *Find a word inside the texts*: back on
   **Instructions**, type EK-2140, an error number of the ERP, into the field on top; the passages show under the names. Below them, **Knowledge about systems** names the ERP. Click it: **Knowledge** on its page shows the
   company's own guide first and then the vendor's page, marked **From the vendor** ([Knowledge about your systems](../model/knowledge-sources.md#where-everybody-finds-this)). *Print*:
   open Create a purchase order and choose **Print**. The QR code on the sheet opens the version that is valid that day
   ([Read and print an instruction](../use/read-the-architecture.md#read-and-print-an-instruction)). In the read-only demo the button is
   called **Expand instructions**, the sheet has no QR code, and no instruction of a department is approved.
6. **Master data** opens the **Data ownership matrix**: which system leads each attribute group and
   who maintains it. Click an object for its map; under it, **Fields** lists the fields, such as the
   Customer master's Customer group with its code list. In **Key user** or **Expert** mode the tabs
   **Transaction data** and **Data model** sit beside **Data ownership**.
7. **KPIs** lists the company's KPIs with their department, unit, target and reports; only Service's
   Customer satisfaction has **no data**. Open Net sales: its other names, its definition, target and
   owner, and **Where does the number come from?**: the field Net value of the invoice lines, the ERP,
   the invoicing steps that record it and the Monthly management report that shows it. The tab
   **Reports** lists the three reports; Purchasing's Supplier report is **local**, built in Excel.
8. **Capabilities**: quality inspection and maintenance have no system, each a **Gap (no system)**.
9. **Diagnostics** lists every finding of `main`, with **Errors**, **Warnings** and **Info** as
   filters. In **Key user** or **Expert** mode click the name of a finding: it says what it means, why it matters and how to fix it.
   <kbd>Ctrl K</kbd> finds a finding by its code, such as C4V-PR-003.

## Today, the plan and a snapshot

Stay signed in as `management`. The top left says `main` · **As-is**; a click opens the version
list with **As-is**, **Scenarios**, **Snapshots** and **Proposals**.

1. Under **Scenarios** choose `scenario/soll-2027`. The same page opens in the to-be state, and the
   top bar says how many changes the scenario has against `main`. The figures at a glance change with
   it: **Manual handovers** drops from 7 to 6, **Direct OT access** from 2 to 1, and the assembly
   plant's monthly report in Excel is no longer shadow IT. Under **KPIs**, **Reports**, the
   Monthly management report and the Weekly sales report run on the Own Reporting Platform with DWH.
2. On the landscape, switch on **Show changes**: new elements are tinted, changed ones carry a
   neutral chip, removed ones are dashed. The chip at the top opens the list **Changes**.
3. Open the version list again, choose `main`, and on the snapshot `snapshot/ist-2026-q3` choose
   **Compare**: the landscape shows what changed since the end of Q3, the new interface from the
   warehouse system to the carrier portal.
4. Back to `main` through the version list.

![Compare on the snapshot of Q3: the landscape with Show changes on and the list of changes with the new interface](../img/compare-snapshot-en.png "Today's state compared with the end of Q3.")

The picture was taken of the German demo company, so its names are German.

A snapshot never changes. Experts and admins create scenarios and snapshots; everyone reads them.

## As the key user of Sales

Sign out, sign in as `vertrieb` and open **My area**: the department Sales with **To do** on top, **My processes**, **Our instructions**,
**Who uses what**, **Our data** and **KPIs and reports** on the left, **To review** and **My
proposals** on the right. Every change is checked before it is sent (the **Preview**, for example
with **No new errors**) and goes to IT as a proposal; `main` stays unchanged until the merge. Two things need no IT: a process's
review status, and the instructions of your own department, which you approve yourself.
[Keep your department current](../use/keep-your-department-current.md) explains every form.

1. *Answer the Rückfrage*: under **My proposals**, #1 about the quotation costing has the status
   **Changes requested**. Open it: below the title stands Thomas Wagner's request, in the
   **Conversation** his question. **Reply**, write, for example, that there is only one central
   workbook, and **Send**. The status is **In review by IT** again.
2. *A local tool*: **Propose change**, **We use a tool that is missing** (already chosen). As **Name**
   for example Spare parts price list, as **Type** **Excel list**, under **Who uses it?** the
   Head of Sales. The preview shows the new tool as shadow IT. **Send proposal**.
3. *A data flow*: under **To review**, at the Medienbruch in Order-to-Cash, **Record data flow**.
   **From** ERP, **To** Assembly Plant ERP and the Sales order under **Data** are filled in; under
   **How does the data get there?** choose **automatically**. The preview shows the Medienbruch as
   **resolved**. **Send proposal**.
4. *Roles*: at **Who uses what** click **Edit**, change the Head of Sales' number of **People** or
   **Add system**. **Send proposal**.
5. *The process editor*: open Order-to-Cash, **Edit BPMN**. Put a task into the diagram with
   **Create task**, click it and choose a **System** under **Link**. **Save** shows what changes;
   enter a **Proposal title** and **Send proposal**.
6. *Upload*: in a checkout of the repository, `node scripts/demo-texts.mjs --out english-demo` writes the files of the
   English demo company into the folder `english-demo`. Change `departments/vertrieb/vertrieb.c4v` there, such as the department's
   description. (The file in `examples/demo-company/` is the German one.) On the landscape, **Upload**, **Choose files**,
   enter `departments/vertrieb` under **Folder in the workspace**, **Check**, a **Proposal title**,
   **Send proposal**. The server refuses a file outside your own area, such as under `catalog`.

The proposals of this part get the numbers #4 to #8, in the order sent.

Optional: sign in as `einkauf`. Markus Becker sees Purchasing in **My area** with its shadow IT (the
supplier rating in Excel) and, under **My proposals**, #2 and the proposal from his interview, #3.
Open #3: it is **In review** and carries the chip **from the interview**, and the panel **From the
interview** shows what he told the assistant ([The department
interview](../use/interview.md#after-sending)).

### Revise an instruction for the new ERP

Stay signed in as `einkauf`. In the plan for 2027 purchasing works in a new ERP, and one of its instructions still describes
the old one.

1. Open `scenario/soll-2027` in the version list, then **My area** and **Affected documents**. Create a purchase order reads
   **Not revised**, and so does its test case. The instruction Approve a purchase order is not in the list: its step stays as
   it is.
2. *Open the instruction.* The box above the text says **Step changed since the text was taken over** and names the system before
   and now.
3. *Correct it*: **Edit**, write that the order is created in the new ERP, **Save …**, **Save and approve**. The box is gone, and
   above the text stands **Approved by … on …** with Markus Becker's name.
4. *Look at the list again*: the row reads **Ready**. The test case is still open.
5. *As a reader*: sign in as `management`, open the same instruction in the scenario and choose **Wrong or missing?**. Markus Becker then finds the report under **To do**
   in **My area** and below the text, without a name.

[Keep your department current](../use/keep-your-department-current.md#confirm-that-an-instruction-still-holds) explains it in full. On
`main` nothing has changed: there the old text stays valid until the scenario goes live.

## As Expert: review and editor

Sign in as `expert` and open **Review**: the tabs **Proposals**, **To do** and
**Local elements**.
[Review and decide](../use/review-and-decide.md) explains a review in full; here are the steps on the
demo company.

1. *Read and merge*: open #1. **Changes to the model** names the new tool, the **Conversation** the
   Rückfrage and Julia Schneider's reply. **Merge** asks once and then writes the proposal to `main`.
2. *Promote to the catalog*: under **Local elements** the quotation costing now stands at Sales,
   beside the shadow IT of the other departments, such as Purchasing's supplier rating and the shift
   plan of parts production. On it, **Promote to catalog**, then **Promote** in the dialog: shadow
   IT becomes a system in the catalog. The alternative is **Map to existing element**.
3. *Weigh the Medienbruch against the plan*: open the data-flow proposal of the key user part (#5).
   It is **Stale**, because #1 and the promotion changed `main`, but the panel says **No conflicts**.
   Had another proposal changed the same place of `departments/vertrieb/vertrieb.c4v`, it would show,
   for example, **Conflict in 1 file**: **Update** and keep both changes side by side. The target for 2027
   retires the Assembly Plant ERP, so the Medienbruch goes with it, and an interface into the old ERP
   would block the scenario's update later. So **Decline** with a **Reason**, for example that the
   target for 2027 retires the old ERP.
4. *Merge the others*: merge #2 by Markus Becker and the roles proposal (#6). The spare parts price
   list (#4) then says **Conflict in 1 file**, since it is about the Head of Sales as well. Leave it
   open, with the rest of the key user part.
5. *The editor*: in **Expert** mode open **Editor** and change, say, the CRM's description in
   `catalog/systems.c4v`. The findings keep up as you type; **Save** shows the **Changes to the
   model** and writes one commit to `main`, **Save as proposal** sends it to review instead.
6. *An interview proposal*: open #3, origin **Interview**, with the chip **from the interview**. The
   panel **From the interview** shows the **Stored changes**, the **Open points** (the score that
   triggers a supplier meeting) and the **Interview transcript (read only)**: Markus Becker's two
   answers, the assistant's question and its summary. The process Rate suppliers comes with its
   generated diagram, which **Edit BPMN** refines.

## As Expert: snapshot and scenario

Stay signed in as `expert`, in **Expert** mode. [Scenarios: Ist and Soll](../use/scenarios.md)
explains each step in full.

1. *A snapshot*: on `main`, open the version list, **Create snapshot**, enter a **Name** such as
   After the tour and a **Note (optional)**. The dialog reminds you that a snapshot can be neither
   changed nor deleted; **Create** opens it. From then on it is listed under **Snapshots**.
2. *Update from main*: open `scenario/soll-2027`. `main` has gained the merges of the Expert part,
   so a notice below the page header says that `main` has changed, with the number of commits, and
   offers **Update from main**. On the demo company it runs at once, without a conflict.
3. *Propose for main*: the scenario's row in the version list offers **Propose for main** beside
   **Archive**. The dialog fills in the **Title**, takes a **Description** and says how many changes
   the proposal takes. **Create proposal** opens it; its **Origin** is **Scenario**. The scenario
   stays.
4. *Merge*: review the proposal and **Merge**. `main` now has the to-be state: **Direct OT access**
   is 1 (only the gear measuring machine is left), and the assembly plant plans its assembly orders
   in the central ERP. The scenario's note says it was merged, with **Archive**.

## Import from Excel and CSV

Stay signed in as `expert`, in **Expert** mode. Experts and admins bring system lists, interface
lists and master data matrices from Excel (`.xlsx`) or CSV into the catalog: every row becomes a
change of the model, and nothing is written until you confirm. [Import from
spreadsheets](../model/import.md) explains the templates, columns and rules.

1. *Open the dialog*: choose `scenario/soll-2027` in the version list. On the landscape, **Import
   from spreadsheet** stands beside **Upload**; the search (<kbd>Ctrl K</kbd>) offers it too. It is
   there on `main` and on scenarios, in **Expert** mode only.
2. *The template*: **Download template (.xlsx · .csv)** gives an Excel workbook with seven sheets
   (systems, interfaces, master data, capabilities, KPIs, fields and tables) and a guide sheet,
   filled with the scenario's catalog and its IDs; the CSV link gives the systems alone.
3. *A file*: the repository has two samples for the English demo company in
   `examples/demo-company-layer/translations/en/import/`: `system-inventory.xlsx` with the sheets Systems, Interfaces and
   Master data, and `systems.csv` with the systems alone. **Choose file**, pick `system-inventory.xlsx` and **Check**. (The files
   in `examples/demo-company-layer/import/` belong to the German one: here they would give things German names.) For a CSV file the dialog first asks for its
   **Content**.
4. *The preview*: **Preview** shows one tab per sheet, and for each row **Row**, **ID**, **Name**,
   **Action** and **Details**, with a tick box to include it. The CRM gets a new vendor (**Change**),
   the Warehouse Management row has no ID and finds `wms` by its name, the CAQ System and
   Measuring Equipment Management are **New**, ERP and PLM stay **Unchanged**, and the row Label Printing is
   **Skipped**: its owner `versand` is no department. Unticking a row checks the file again without
   it. **Diagnostics** shows what the import would add; the footer counts 12 changes.
5. *Import or propose*: **Import** writes all changes as one commit to the scenario; its landscape
   then shows the two new systems. **Save as proposal** sends them to review instead, a proposal into
   `scenario/soll-2027` with the **Origin** **Spreadsheet import**. Both stay disabled while the
   import would add an error or changes nothing.
6. *Import again*: check the same file once more. Every row is **Unchanged** but the two skipped
   ones, and both buttons stay disabled. An import never deletes and never renames an ID; an empty
   cell leaves the value as it is.

## The interview needs an AI key

In the department interview an AI assistant asks a department head about their department's work,
and the answers become a proposal ([The department interview](../use/interview.md)). The assistant is
off until an admin switches it on, and it needs an API key from Anthropic.

The prepared demo has no key. Its first start runs Markus Becker's interview with answers written in
advance, so nothing goes to Anthropic, and switches the assistant off again afterwards. A new
interview needs a test install of your own with a key.

In a test install of your own, first agree with data protection and the works council on what is
sent. Then give the server the key, and under **Administration**, **AI assistant** tick **Enable AI
assistant** and **Save settings**. Experts invite people under **Review**, **Interviews**, and key
users start an interview for their own department in **My area**. [AI assistant](../operate/ai-assistant.md)
explains the setup, the cost and what is sent.

## As admin: audit log and offboarding

Sign in as `admin`, click your initials, **Administration**. It opens on **Role mapping**; beside it
are, among others, **Direct roles**, **Local accounts**, **Audit log** and **API tokens**.

1. *Audit log*: who changed what through which channel, filtered by **Period**, **Type**,
   **Origin**, **Person** and **Ref**: the proposals, merges and commits of this tour.
2. *Local accounts*: the demo's five people with their user names, roles and last sign-in. The demo
   has no company login, so an admin creates each account here and gives it a role; **Direct roles**
   lists those roles. With a company login the roles come from its groups under **Role mapping**
   ([Sign-in](../operate/sign-in.md)).
3. *Offboarding*: suppose Julia Schneider leaves. Under **Local accounts**, **Disable** in her row:
   she can no longer sign in, is signed out everywhere and her API tokens are revoked; the audit log
   records it. **Enable** lets her sign in again with her password. To sign someone out without
   disabling the account, **Direct roles** has **End sessions**; **API tokens** revokes single
   tokens with **Revoke**. **People** shows all of it for one person: choose Julia Schneider, and it
   lists her roles, open sessions and tokens, with the same buttons.

## Where next

- For your own company: [From an empty install to your company model](rollout.md).
- [Common questions](../use/faq.md) and [When something does not work](../use/troubleshooting.md).
- Feedback: a [bug report](https://github.com/c4visual/c4visual/issues/new?template=bug_report.yml),
  a [feature request](https://github.com/c4visual/c4visual/issues/new?template=feature_request.yml) or
  a [question](https://github.com/c4visual/c4visual/discussions). Include the role, view mode,
  version, steps and a redacted page address or screenshot, and leave out names, passwords,
  invitation links and private company data. Report a vulnerability privately, as the [security
  policy](../../SECURITY.md) describes. Describe design wishes in words.
