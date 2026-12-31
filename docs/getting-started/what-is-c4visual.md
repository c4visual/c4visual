# What is C4visual

<p class="lead">C4visual merges what every department knows about its work into one company architecture: systems, processes, master data, interfaces and the shop floor. It finds the gaps and draws the same model for management, the departments and IT.</p>

Today the architecture of a manufacturing company lives in Visio files, Excel lists and people's
heads. Nobody can say for sure which system leads the customer master. The Excel list that carries
an order from sales to production, and the tools a department built for itself, stay invisible until
something breaks.

C4visual is made for manufacturing companies with about 200 to 1500 employees and the ERP at the
centre: machine builders, component makers, contract manufacturers. It runs on your own server, one
install per company, and is open source under the MIT license.

![The company landscape of the demo company Muster Antriebstechnik: the figures at a glance above the systems grouped by ISA-95 level](../img/readme/hero.png "The company landscape of the demo company, coloured by lifecycle.")

The demo company exists in English, too; the picture shows the German one.

## What you get

| | |
|---|---|
| *Every manual handover in a process* | Each process shows the system every step works in and marks where data changes systems by hand, a Medienbruch: the order typed again into the assembly plant's ERP, the price list exported to the webshop every month. |
| *The process chain across departments* | The process map lines every department's processes up along a value stream such as Order-to-Cash, stage by stage, with who hands over to whom and the hand-offs the data flows suggest but nobody has written down. A maturity score from 1 to 10 says how completely the chain is described; an optional AI review adds strengths, weaknesses and ideas. |
| *Processes agreed in review sessions* | Each process carries its review status, from draft to approved. Everyone who reads it notes remarks, questions and change requests on the process or a single step, for the department and IT to settle. |
| *The leading system of every piece of master data* | Material, customer and supplier master split into attribute groups, each with exactly one leading system, the departments that maintain it and the systems that consume it. |
| *Where every number comes from* | Each KPI with its owner, its definition and the way of its number from the source table through the data warehouse to the report. |
| *Departments keep their own part current* | A key user proposes a change in a guided form, the process editor or an interview with an optional AI assistant. IT sees what it would change in the model before merging it, like a pull request. |
| *Work instructions where the work happens* | Instructions and test cases stand at the step of the process, guides at the system. They come from Word files or are written in the app, and the department approves them. They print with a QR code that opens the version valid today, and every reader can say that something is wrong or missing. |
| *What others wrote about your systems* | A vendor's manuals and wiki and the list of a database's tables stand at the system, below your own documents, and each page says whose it is. One search goes through all of it. |
| *The to-be state beside today's* | A scenario changes a copy of the model, and the landscape shows what it adds, changes and removes. A snapshot keeps an earlier state to compare with later. |
| *Your data stays with you* | Your own server, the model in a git repository inside it, sign-in through your company login, no telemetry. |

## How it works

1. *Describe.* IT keeps the catalog: systems, interfaces, master data with their leading systems,
   capabilities and the shop floor. Each department describes its roles, its processes (as BPMN
   diagrams) and the systems and tools it uses, including the Excel lists IT does not know, and adds
   its work instructions and test cases. IT adds guides to the systems.
2. *Merge and check.* C4visual merges all of it into one company model, versioned in git: `main` is
   today's state, scenarios hold planned states, snapshots keep earlier ones. It finds the gaps:
   manual handovers, master data without a leading system, shadow IT waiting for review, machines
   that write past the MES.
3. *Show.* The same model, drawn for each reader. **Management** mode shows the landscape, the
   risks and the capability map; **Key user** mode a department's processes, systems and master
   data; **Expert** mode the interfaces, the data lineage, the findings and the drill-down from a
   system's context to its modules.
4. *Change, reviewed.* Changes come in through guided forms, the process editor, the department
   interview, the document editor, Word files, the editor, a spreadsheet import, git or, as proposals, your own AI client over MCP. Each one is checked against the whole model,
   and a key user's change waits as a proposal until IT merges it. A department approves its own documents itself.

## Who does what

| Role | Does |
|---|---|
| Management, viewers | Read the landscape, the processes, the instructions, the KPIs and the findings; say when an instruction is wrong or missing |
| Key users | Keep their department's processes, roles, tools and master data current, as proposals; they set a process's review status directly, and write and approve their department's instructions |
| Department heads | Describe their department in an interview, when an Expert or an admin invites them |
| Experts | Keep the catalog, review and merge the proposals, plan scenarios |
| Admins | Install and run C4visual, manage sign-in and roles |

## What it is not

C4visual describes how systems, processes and data fit together; it does not run them. It is not
an ERP, a CMDB or IT asset inventory, a process engine or a process mining tool. It is no document control system either: controlled documents stay
where they are, and C4visual links them.

Compared with an enterprise architecture suite, it comes with a model made for manufacturing
(master data with leading systems, ISA-95 levels from the ERP down to the machine, Medienbrüche,
shadow IT) instead of a meta-model to configure first. The departments keep their own part current,
and there is no licence per user.

C4visual takes the idea of the [C4 model](https://c4model.com/) and of
[Structurizr](https://structurizr.com/), one model and many views, with zoom levels from a system's
context to its parts. Its own language describes a company rather than one software system. It is
inspired by the C4 model, not affiliated with it.

## Where next

- [Try it in 5 minutes](quick-start.md) on your own machine.
- [A tour with the demo company](tour.md): thirty minutes through every role.
- [Read the company architecture](../use/read-the-architecture.md): how to read the views.
