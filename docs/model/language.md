# The .c4v language

<p class="lead">How to describe a company in plain text files: the shape of a declaration, the catalog, a department and its processes, with one small example from start to end.</p>

A workspace is a folder of `.c4v` files and BPMN diagrams. C4visual reads all of them together
as one model, so how you split the text into files never changes the result. This page walks
through the language with the example company of the [tutorial](tutorial.md), Example Valves
GmbH. The [language specification](../reference/language-specification.md) states every rule.

## A first look

```c4v
// The ERP, kept by IT.
system erp "ERP" {
  category erp
  vendor "Sample ERP Inc."
  owner it

  module sales "Sales and distribution"
}
```

Every **declaration** has the same shape:

| Part | Here | Means |
|---|---|---|
| Keyword | `system` | What it is |
| Identifier | `erp` | Its stable key: what everything else refers to |
| Display name | `"ERP"` | What people read: free text in quotes, umlauts allowed |
| Block | `{ … }` | Its statements and its parts, optional |

Inside the block, each statement starts with a keyword (`category`, `vendor`, `owner`) and stands
on its own line or after a space. A part such as `module sales` is a declaration of its own,
inside its system.

## Identifiers, text and comments

- **Identifiers** are ASCII letters, digits and underscores, and case-sensitive. By convention they
  are `lower_snake_case`. Write umlauts out: *Stückliste* becomes `stueckliste`.
- **An identifier is a key.** Comments, permissions and comparisons between versions hang on it.
  To rename one, use the editor's rename (F2), which rewrites every reference.
- **Text** goes in straight double quotes: `"Customer master"`. A longer description can span
  lines in triple quotes: `"""…"""`.
- **Lists** are comma-separated: `consumers erp, webshop`.
- **Comments** are `// to the end of the line` or `/* a block */`.
- **No semicolons.** A `;` at the end of a statement is an error.

The keywords of spec 1.0, such as `owner` or `site`, cannot be identifiers. C4visual says so and
proposes another one (`owner_id`). The words added later for KPIs, the data layer, value streams
and documents (`measure`, `field`, `schema`, `valueStream`, `stage`, `triggers`, `calls`, `document`, ...) stay valid identifiers
([spec §2](../reference/language-specification.md#2-lexical-structure)).

## Refer to other elements

You refer to an element by its identifier: `owner it`, `consumers erp`. A part is reached by a
**dot path**: `erp.sales` is the module `sales` of the system `erp`.

Each kind of element has its own namespace, and every reference knows which one it means. So the
actor `customer` (a person outside the company) and the master data `customer` can both exist.

## The catalog

The catalog, the folder `catalog/`, declares what the whole company shares. IT and the Experts
keep it; departments only refer to it. Split it into files as you like, for example one per kind:

```
catalog/organization.c4v
catalog/systems.c4v
catalog/masterdata.c4v
catalog/interfaces.c4v
catalog/capabilities.c4v
catalog/value-streams.c4v
```

### The company and its sites

```c4v
company example_valves_gmbh "Example Valves GmbH" {
  legalEntity ev_gmbh "Example Valves GmbH"
  site kassel "Kassel plant" {
    city "Kassel"
    legalEntity ev_gmbh
  }
}
```

A workspace has exactly one `company`. Its legal entities and sites live inside it; departments
declare themselves in their own folders.

### Systems and their parts

```c4v
system erp "ERP" {
  description "Sales, purchasing, production planning and finance"
  category erp
  vendor "Sample ERP Inc."
  owner it
  sites kassel
  level 4
  properties {
    lifecycle "active"
    criticality "high"
    cost_per_year "85000"
  }

  module sales "Sales and distribution" {
    supports order_handling
  }
  container app "ERP application server" {
    technology "Java"
  }
}
```

| Statement | Says |
|---|---|
| `category` | The kind of system: `erp`, `crm`, `mes`, `plm`, `spreadsheet` … It sets the icon. |
| `owner` | The department accountable for it. Every internal system should have one. |
| `level` | Its ISA-95 level, 0 to 4: 4 for business systems, 3 for the MES, below that the shop floor |
| `properties` | Portfolio facts. A set of keys is known and checked: `lifecycle` (also on processes), `review_status` (processes only), `criticality`, `hosting`, `business_owner` (also on processes: a role or function, not a person), `it_owner`, `vendor_support_until`, `contract_end`, `notice_period_months`, `cost_per_year`, `users`, `disposition`. Dates are `YYYY-MM-DD`. |
| `module` | A functional part, as users think of it. `supports` names the capabilities it carries. |
| `container`, `component` | Technical parts, for Experts |

### Master data and its leading system

Every attribute group of master data (Stammdaten) has **exactly one leading system**: the system
where the data is created and kept. The others are consumers.

```c4v
masterData customer "Customer master" {
  key "Customer number"
  owner sales
  group general "General data" {
    leading crm
    maintainedBy sales
    consumers erp
  }
  group credit "Credit data" {
    leading erp
    maintainedBy finance
  }
}
```

A small object without groups names `leading` and `consumers` directly, as the tutorial does.
`owner` is the department accountable for the data, `maintainedBy` the departments that enter it.
No leading system, or two, is an error.

### Transaction data

Transaction data (Bewegungsdaten), such as quotes, orders and invoices, has an `origin`: the
system that creates the records.

```c4v
transactionData quote "Quote" {
  origin crm
}
transactionData sales_order "Sales order" {
  origin erp.sales
}
```

### Interfaces

An interface moves data from one system to another and names what it `carries`:

```c4v
interface crm_erp_customers crm -> erp "Customer master data" {
  protocol rest
  format json
  trigger event
  carries customer
}
```

| Statement | Says |
|---|---|
| `crm -> erp` | Source and target: systems, their parts, assets or actors. `<->` runs both ways. |
| `protocol` | `rest`, `soap`, `odata`, `rfc`, `idoc`, `file`, `sftp`, `opcua`, … `manual` means a person moves the data: a candidate for automation. |
| `format` | `json`, `xml`, `csv`, `xlsx`, `edifact`, … |
| `trigger` | `event`, `manual`, `ondemand` or `schedule "every 15 minutes"` |
| `carries` | The master data, groups and transaction data it moves |

A consumer that no interface supplies is a finding.

### Capabilities

Capabilities say what the company must be able to do, in a tree. Systems and modules `support`
them.

```c4v
capability sales_service "Sales & Service" {
  capability order_handling "Order handling"
  capability quoting "Quoting"
}
```

A capability no system supports is a gap on the capability map.

### The shop floor

Shop-floor networks are `zone`s, the equipment in them `asset`s, each with its ISA-95 level:

```c4v
zone ot_kassel "Production network Kassel" {
  site kassel
  level 2
}
asset plc_assembly "PLC assembly line" {
  kind plc
  zone ot_kassel
  level 1
}
```

An interface from an asset straight to a level-4 system, past the MES, is a finding.

### External actors

People and companies outside, and the systems they use:

```c4v
actor customer "Customer" {
  description "Industrial customer (B2B)"
  uses webshop
}
```

## A department

Each department has its own folder, `departments/<id>/`, and its block's identifier equals the
folder's name. It describes its roles, the systems they use, its own tools and its processes:

```c4v
department sales "Sales" {
  sites kassel

  role inside_sales "Inside sales" {
    count 4
    uses crm, erp.sales, discounts
  }

  local system discounts "Discounts.xlsx" {
    category spreadsheet
  }
}
```

- **A role** is a job, never a person; `count` says how many people do it.
- **`local`** declares a tool the catalog does not know, such as an Excel list. It stays visible
  as shadow IT until an Expert promotes it to the catalog or maps it to a catalog element. From
  outside the department its path is `sales.discounts`.
- **A large department** may spread over several files of its folder. One block carries the
  display name; the others write `department sales { … }` without it and only add.

## Processes and BPMN

A process lists its steps. Each step names the system it runs in, the data it reads and writes,
and the role that does it:

```c4v
process q2o "Quote-to-Order" {
  category core
  bpmn "processes/quote-to-order.bpmn"

  step Task_Quote {
    system crm
    reads customer
    writes quote
    role inside_sales
  }
  step Task_Order {
    system erp.sales
    reads quote, customer
    writes sales_order
    role inside_sales
  }
}
```

With a `bpmn` file, the steps are the diagram's tasks, named by their BPMN ids, and the order comes
from the flow. The diagram stays plain BPMN 2.0; the links to systems and data live here. A
process without a diagram writes its steps with names, `step quote "Create quote" { … }`, in their
order.

Along the flow, C4visual follows the data: when `quote` is written in the CRM and read in the ERP,
and no interface carries it, that is a **manual handover** (Medienbruch), the finding departments
look at first.

A process can stand on a **stage** of a value stream, which the catalog declares, and name the
processes that follow it, in any department. `notTriggers` declines a hand-off hint that C4visual
derives from the data flows. The process map is drawn from these lines
([Value streams and hand-offs](value-streams.md)):

```c4v
process q2o "Quote-to-Order" {
  category core
  stage o2c.order
  triggers delivery
  notTriggers order_change
}
```

A step that a process of its own describes names it with `calls`. That process runs inside the step,
then this one continues; the step keeps its own system, data and role
([Linked processes](linked-processes.md)):

```c4v
process goods_receipt "Goods receipt" {
  step inspect "Have the goods inspected" {
    system wms
    reads inspection_result
    calls incoming_inspection
  }
}
```

A process the department no longer runs can be **archived** instead of deleted: its `lifecycle` is
`end_of_life`. It keeps its files and history and stays in search, the editor and the diff, but
leaves the process list, the process map, the hand-offs and the findings about value streams and
manual handovers. The systems of its steps are no longer in use through it. Removing the key, or another value, restores it:

```c4v
process quote_by_fax "Quote by fax" {
  properties {
    lifecycle "end_of_life"
  }
  step type_in "Type in the fax" { manual }
}
```

`lifecycle_until` gives the date the current phase ends, as on a system. A process that still
names an archived one as its follow-up (`triggers`) or in a step (`calls`) gets a warning
([Value streams and hand-offs](value-streams.md), [Linked processes](linked-processes.md)).

How far a process's modelling has got is its **review status**, `review_status`: `draft`,
`in_review`, `approved` or `rework`. Another value is a warning. A process without it has no
status and never counts as approved. Key users of the department set it on the process page
without a proposal ([Keep your department current](../use/keep-your-department-current.md#mark-how-far-a-process-is-agreed)):

```c4v
process q2o "Quote-to-Order" {
  category core
  properties { review_status "approved" }
}
```

Who answers for a process is `business_owner`, a role or function and never a person: `properties { business_owner "Head of Sales" }`.
Key users propose it on the process page ([Keep your department current](../use/keep-your-department-current.md#say-who-answers-for-a-process)).

## Documents

A **document** is a work instruction, a test case or a guide to a system. Its text is a Markdown file (`.md`) beside the `.c4v` files, or it
stays in another system and is linked. The declaration says what the text is about.

A department declares its documents in its block. `describes` names a process, or one step of it by the step's id in quotes:

```c4v
department sales {
  document create_quote "Create a quote" {
    kind work_instruction
    file "instructions/create-quote.md"
    describes q2o step "Task_Quote"
  }

  document complaints "Handle a complaint" {
    kind work_instruction
    url "https://documents.example/wi/05-02"
  }
}
```

A guide to a system stands in the catalog:

```c4v
document erp_errors "ERP: known error messages" {
  kind system_guide
  file "instructions/erp-errors.md"
  describes erp
}
```

- **`kind`** is `work_instruction` or `test_case` in a department, `system_guide` in the catalog.
- **`file`** is relative to the `.c4v` file, inside the department's own folder or `catalog/`. **`url`** takes its place for a text that
  stays elsewhere.
- **Without `describes`** the document belongs to the whole department. The line can stand several times. A guide in the catalog names a system or module,
  or an interface with `describes interface <id>`.
- **Pictures and approvals** are not in the files: C4visual keeps them in its database.

Most people write documents in the app, which makes these lines for them
([Write or correct an instruction](../use/keep-your-department-current.md#write-or-correct-an-instruction)). Every rule is in
[specification §13](../reference/language-specification.md#documents-spec-16).

## KPIs, fields and physical sources

Three further parts describe the company's figures and where they come from. Each is optional:

| Part | Where | Statements |
|---|---|---|
| KPIs and reports | The owning department's block | `measure`, `report` |
| Fields and record structure | Master data and transaction data in the catalog | `field`, `grain`, `partOf`, `snapshot` |
| Source tables and the data warehouse | `catalog/schemas/<system>.c4v` | `schema`, `table`, `column` |

```c4v
department sales {
  measure order_intake "Order intake" {
    description "Net value of the sales orders entered in a period."
    unit "EUR"
    direction up
  }
}
```

[Concepts](concepts.md#kpis-reports-and-fields) explains them with examples, and
[specification §17 and §18](../reference/language-specification.md#17-example-kpis-reports-and-fields-spec-11) show
complete workspaces.

## Check as you write

```sh
c4visual validate .
```

prints every finding with its file, line, code and message. In the app's editor and in VS Code
the findings appear under the text as you type, with completion and hover for every keyword and
reference. A change that adds an error is never saved to the company's model, whichever way it
comes in.

## Where next

- [Your first workspace](tutorial.md): the same example, step by step, with the command line.
- [Concepts](concepts.md): who owns which files, local elements, scenarios and the data layer.
- [Diagnostics](../reference/diagnostics.md): every finding and what it means.
- [Language specification](../reference/language-specification.md): every statement and rule.
