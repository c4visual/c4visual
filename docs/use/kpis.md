# KPIs and where the numbers come from

<p class="lead">What the company measures, which department owns each KPI, which reports show it, and how its number travels from the source table to the report. For management, controlling and everyone who asks where a figure comes from.</p>

**KPIs** in the navigation answers four questions: which KPIs the company has, what each one
means, who owns it, and where its number comes from. Every KPI and every report belongs to one
department.

In the demo company Muster Antriebstechnik, Controlling owns most KPIs and the monthly management
report Monatsbericht Geschäftsführung; Vertrieb, Einkauf and Service own the others.

The pictures and examples on this page come from the demo company in German. In the English one
Nettoumsatz is called Net sales, the Monatsbericht Geschäftsführung Monthly management report, and Vertrieb Sales; IDs and tables
are the same.

## Find a KPI

The page has the tabs **KPIs** and **Reports** in every mode. Once IT has described the database
tables, a third tab, **Origin**, follows. Each tab, each KPI and each report has its own address,
and the command palette opens them too.

**KPIs** lists every KPI:

| Column | Shows |
|---|---|
| **KPI** | Its name; a click opens its page |
| **Department** | The department that owns it |
| **Unit**, **Target** | As the department recorded them |
| **Reports** | The reports that show it |
| **Data** | **linked** when the KPI names the data it is computed from, or is a formula over other KPIs; **no data** otherwise |
| **Findings** | What C4visual found about it |

A KPI with **no data** has a definition, but nothing in the model says where its figure comes
from. The line beside the heading counts them: in the demo company *19 KPIs* and *1 without data*,
Service's Kundenzufriedenheit, whose survey is not modelled yet.

- The search field finds a KPI by its name or one of its other names: *Net sales* finds
  Nettoumsatz.
- **Filters** picks one **Department**, and **Without data only** keeps the KPIs nobody has linked
  to data yet. The filters are part of the address; **Reset filters** clears them.
- **Download the KPI handbook (.xlsx)** saves an Excel workbook of the open version with every KPI,
  its definition, unit, target, owner and reports. Anyone who may read the model may download it.
  In **Expert** mode, Experts and admins also find **Import from spreadsheet** beside it
  ([Import from spreadsheets](../model/import.md)).
- **Export** saves the table as CSV or Excel.

## Read a KPI's page

Under the title, **also:** lists the KPI's other names (for Nettoumsatz: Umsatz, Net sales). The
list below always names:

| Entry | Means |
|---|---|
| **Definition** | What the number measures and how it is calculated |
| **Unit**, **Direction**, **Target** | Such as **Higher is better** |
| **Owner** | The department |
| **Reports** | The reports that show it, or **in no report** |

A value nobody recorded reads **not given**. Where they are recorded, these follow:

- **Time reference**: the date the KPI is counted by.
- **Breakdown**: what it can be split by, one way per line, such as Rechnungsempfänger →
  Kundengruppe.
- **Filter**: what it leaves out, such as intercompany invoices.
- **Formula**: for a KPI computed from other KPIs, each of them a link.
- **Caveats** and **Example questions**.

The KPI's own findings stand beside the list under **Findings**.

## See where the number comes from

**Where does the number come from?** follows the list: one row for each step on the way.

| Row | Names |
|---|---|
| **Field** | The field the KPI is computed from, with its transaction data. **Data** for a KPI that counts whole records. |
| **Created in** | The system that creates the records; for master data, **Leading system** |
| **Recorded in** | Each process step that writes the data, with its process and department |
| **Stored in** | The source column that holds the value (once IT has described the database tables) |
| **In the DWH** | The data warehouse column, with the column it is loaded from, the interface and its rhythm, and what to keep in mind when reading it |
| **Shown in** | The reports |

Every name opens its page; a process opens its journey. A row with nothing in it says so, such as
**no process step writes this data**.

::: tip An example from the demo company
Nettoumsatz comes from the field Nettowert of the Rechnungsposition. It is created in the ERP's
Vertrieb und Fakturierung and recorded by the invoicing steps of Auftragsabwicklung, Vertrieb and
Service. It is stored in RECHNUNGSPOS.NETTO in the ERP, loaded into FACT_SALES.NET_AMOUNT on the BI
platform (credit notes are negative rows) and shown in the Monatsbericht Geschäftsführung.
:::

A KPI computed from others shows **Computed from** instead, and each of its KPIs has its own chain
on its page: Deckungsbeitrag is Nettoumsatz minus Herstellkosten des Umsatzes. A KPI without data
says **This KPI is not linked to any data yet.** Findings on the way, such as a report built in
Excel, stand under the chain.

### The same chain in each mode

- **Management** mode reads it in business words: the system row is called **Source** and says
  **from the leading system**, the steps leave out which record they write, and a transaction
  data name is plain text.
- In **Management** and **Key user** mode, **Stored in** and **In the DWH** name the systems
  instead of tables: *in ERP*, and *from the DWH of Berichtsplattform (BI), loaded from ERP*.
- **Expert** mode adds the KPI's ID beside the title, the field's path and the step's ID in the
  chain, the **Source** in the files and **Open in editor**.

**Origin as a diagram** in the page header draws the same way as a picture
([below](#follow-the-numbers-as-a-diagram)).

## Look at the reports

**Reports** lists every report:

| Column | Shows |
|---|---|
| **Report** | Its name; a click opens its page |
| **Department** | The department that owns it |
| **Tool** | The system the report is built in. **local** marks a department's own tool, usually an Excel workbook. |
| **KPIs**, **Recipients**, **Frequency** | What it shows, to whom and how often |

It has the same search and **Department** filter as the KPIs. A report's page names its
**Description**, **Owner**, **Tool**, **KPIs**, **Recipients** and **Frequency**.

In the demo company Controlling's Monatsbericht Geschäftsführung and Vertrieb's Wochenbericht
Vertrieb run on the BI platform. Einkauf builds its Lieferantenbericht in its own workbook: it is
**local**, and a finding.

Key users find their department's KPIs and reports on **My area** under **KPIs and reports**;
**Go to the KPIs** opens the list filtered to the department. How they propose one is in
[Keep your department current](keep-your-department-current.md#propose-a-kpi-or-a-report).

## See how far the KPIs are traced

**Origin**, the third tab once IT has described the database tables, opens **Origin of the KPIs**
in every mode: every KPI with **KPI**, **Department**, **Reports**, **Traced to the source**
(**yes**, or **no** in a grey chip) and **Stored in**, the KPIs not yet traced first.

- For a traced KPI, **Stored in** names the source columns its number comes from, such as
  *ERP · RECHNUNGSPOS.NETTO*; in **Management** and **Key user** mode the system only.
- For the others it says what is missing: a field **in no source table**, a KPI computed from KPIs
  not yet traced, or **no data**.

The line above the table counts *15 of 19 KPIs traced to the source* in the demo company. **All**,
**Traced** and **Not traced** narrow the rows, the filter the department and the report.
**Export** saves the table.

### The summary under Architecture

**Architecture**, **Overview** sums it all up under **Reporting** in every mode, once the model
has a KPI or a report:

| Tile | Shows | A click opens |
|---|---|---|
| **KPIs** | Their number | The KPIs |
| **Reports** | Their number, such as *of which 1 local (Excel)* | The reports |
| **Linked to data** | The share of KPIs linked to data: *18 of 19 KPIs* | |
| **Traced to the source** | The share of KPIs whose way reaches a source column: *15 of 19 KPIs* | **Origin of the KPIs** on **Not traced** |
| **On a platform with a contract end** | The reports whose tool has a contract end, with the platform and the date | What depends on that platform |

## Follow the numbers as a diagram

**Origin as a diagram** on a KPI's, a report's or a table's page opens **Where the numbers come
from** (for a report) or **Where the number comes from** (for a KPI), in every mode.

![The lineage diagram of the Monatsbericht Geschäftsführung: the source tables, the DWH tables, the KPIs and the report from left to right, the KPIs not yet traced to a source as one grey card](../img/lineage-en.png "The way of the monthly report's numbers, from the source tables to the report.")

Four columns run from left to right: **Source tables**, **DWH tables**, **KPIs** and **Reports**.
For the Monatsbericht Geschäftsführung, the invoice lines and headers of the ERP are loaded into
the sales fact of the DWH, the traced KPIs read it, and the report shows them.

The lines say how the data travels:

- From a source table into a DWH table, labelled with how often it is loaded (the rhythm of the
  interface that carries it; in **Expert** mode with the interface's name). The line is dashed and
  marked **without interface** when no interface carries the load.
- From a table to a KPI, labelled with the columns the KPI reads; in **Management** mode the
  fields' names.
- From a KPI to its report.

Findings stand on the cards as badges. A KPI whose way reaches a source column reads **traced to
the source**. The others stand together in one grey card, such as *4 KPIs not yet traced to the
source*. Click it to show them one by one; the arrow on one of them folds them together again. The
card's open button opens **Origin of the KPIs** on **Not traced**, filtered to the report.

- *Click a KPI* to open its own diagram. *Click a table or the report* to see its details beside
  the diagram; a double-click or <kbd>Enter</kbd> opens its page.
- In **Management** and **Key user** mode a table is named by what it holds and where, such as
  *Rechnungsposition · DWH*; in **Expert** mode by its physical name.
- **Colour by** **System**, the default, colours the tables and the report by their system, with
  the colour profiles of the landscape; **Standard** shows the plain cards.
- **Present** shows the diagram full screen, and **Export** saves it as SVG, PNG or PDF.

## Look up the database tables

Once IT or the BI partner has described the database tables, C4visual shows where the business
data physically lives and how it reaches the data warehouse (DWH) and the reports. In the demo
company the ERP's document and master data tables, the CRM's customer table and the DWH of the BI
platform with its seven fact tables are described, so 15 of its 19 KPIs can be followed down to a
source column.

Tables and columns keep the names the database gives them (RECHNUNGSKOPF, FACT_SALES). In
**Management** mode a table is named by what it holds and where (*Kundenstamm · DWH*,
*Ausgangsrechnung · ERP*), and a column by the field it maps; a table or column that maps nothing
keeps its database name, and findings name tables by their database names.

![Architecture, Data sources in Expert mode: the tables of the source systems with their system and schema, what they map, their columns and where they load into](../img/data-sources-en.png "The table list in Expert mode.")

In **Expert** mode **Architecture** has the tab **Data sources**, which the command palette opens
too: every described table in one list. **Tables** switches between **Source systems** (where the
data is created, such as RECHNUNGSKOPF in the ERP and ACCOUNT in the CRM) and **DWH** (such as
FACT_SALES and DIM_CUSTOMER).

| List | Columns |
|---|---|
| **Source systems** | **Table**, **System / schema**, **Maps** (the master or transaction data the table holds), **Columns**, **Loaded into**, **Findings** |
| **DWH** | Also **Role** (**Fact**, **Dimension** or **Date**), **Loads from** and **dbt model** |

- The search field finds a table by its name, one of its columns or its system. **Filters** picks
  one **System** and **Only with findings**. The filters are part of the address.
- **Download the table list (.xlsx)** saves the import template with its sheet of tables filled:
  every described column, the handover to the BI partner. Experts and admins also find **Import
  from spreadsheet** beside it ([Import from spreadsheets](../model/import.md#tables-physical-columns)).
- **Export** saves the shown list as CSV or Excel.

A table's name opens its page: **System**, **Database / schema**, **Role**, **Maps**, **Grain**,
**Loads from**, **Loaded into**, **Loaded via** (the interface with its rhythm, or **without an
interface**), **Joined with** (the tables it can be joined with, and through which columns), **dbt
model**, **KPIs** and **Caveats**, each where it has a value. Its **Findings** stand beside them,
its **Columns** below: each with its type, key, what it refers to, the field it maps and where it
is loaded from. In the demo company the DWH's DIM_CUSTOMER carries a warning: it is loaded from the
CRM, but no interface brings the customer data there.

A system's page lists its tables under **Tables** in **Expert** mode, grouped by database and
schema; **Show in data sources** opens the list filtered to the system.

This list holds the tables the model describes. Any other table or column may stand in the data dictionary of the system, once IT has
brought one in: in **Expert** mode under **Knowledge** on the system's page
([The list of tables and columns](../model/knowledge-sources.md#the-list-of-tables-and-columns)).

## See what depends on a system

Before a platform is replaced or its contract ends, **What depends on this system?** on the
system's page says what still hangs on it: the reports built on it, the KPIs they show, the process
steps and roles that use it, its incoming interfaces and its DWH tables, each with its department. Archived processes do not
count; a line below the table names those that still name the system.

![What depends on this system? on the page of the BI platform, compared with scenario/soll-2027: the customer dimension that stays on the platform first, the 50 moved elements folded](../img/system-dependents-en.png "The BI platform compared with the to-be state of 2027: only the customer dimension stays.")

**Compare with** picks a scenario that plans the move. What it moves to another system is marked
**moved in the scenario** and folded under **Show 50 moved**; what stays comes first, marked
**stays on this platform**. In the demo company scenario/soll-2027 moves 50 of the 51 elements that
depend on the BI platform; only the customer dimension stays behind.

On **Architecture**, **Overview**, a contract hint links to this list with **What depends on this
system?**.

## See what a number can be broken down by

In **Key user** and **Expert** mode, **Master data** has the tab **Data model**: which master data,
sites, legal entities and dates each kind of transaction data reaches, and how far the KPIs are
linked to data. It answers by what a figure can be broken down: an invoice line, for example, by
customer, material and legal entity. **Diagram** and **Bus matrix** beside **Export** switch
between two ways of showing it; each has its own address.

The diagram is also reached from elsewhere, in every mode: **Show in the data model** on a KPI's
page opens the record its number comes from, on a record's page its own, and **Reporting** on
Architecture's **Overview** the whole diagram. So **Management** mode, which shows no **Data
model** tab, reaches it too.

![The data model diagram: the records grouped by the area that writes them, with the master data they reach and the roles on the arrows](../img/data-model-en.png "The records of the demo company and the master data they reach.")

### The diagram

- Every record (orders, invoices, stock …) stands in the area whose process steps write it, such as
  Auftragszentrum or Einkauf; records no step writes stand under **No process**. A header and its
  lines stand together, the line's arrow pointing to its header. Under a record's name stands its
  grain, such as *Eine Zeile je Rechnungsposition*.
- The master data the records reach stand around them, each arrow labelled with the role: the
  Ausgangsrechnung reaches the Kundenstamm as Rechnungsempfänger.
- *Click a record* to open its star: the record in the middle with the KPIs computed from it, its
  master data with every role, its header and lines, and the records it refers to. **Data model**
  in the path above the title, or the browser's back button, returns to the overview. A click on
  master data or a KPI shows its details beside the diagram.
- **Colour by** **Leading system**, the default, colours a record by the system it is created in and
  master data by the system that leads it. **Standard** shows plain cards; a saved colour profile
  picks its own colours.
- **Present** and **Export** work as on the landscape.

### The bus matrix

The line above the **Bus matrix** counts the KPIs, how many are linked to data, how many have a
definition and how many a time reference: in the demo company it begins with *19 KPIs* and *18
linked to data*.

The matrix has one row per kind of transaction data with fields, and one column per dimension a row
reaches: master data objects such as Kundenstamm and Materialstamm, then **Site**, **Legal
entity** and **Time**. A cell names the roles, the fields through which the record reaches the
dimension: the Ausgangsrechnung reaches the Kundenstamm as Rechnungsempfänger and, through it, as
Rechnungsempfänger → Konzernzentrale.

- A document's line, such as a Rechnungsposition, also reaches what its header reaches; with the
  pointer on such a role, the hint names the header.
- The longer list goes down by itself. The matrix fills the window; its headings and first column
  stay in place.
- **Export** saves the bus matrix, with each record's **Fields** and **With a meaning**, as CSV or
  Excel. In **Expert** mode each row also shows its path in the files.

## Which mode shows what

The mode is a presentation, not a permission
([Choose how much detail you see](read-the-architecture.md#choose-how-much-detail-you-see)).

| Mode | KPIs and reports | Master data |
|---|---|---|
| **Management** | The tabs, each page in business words, **Reporting** on the overview | **Data ownership** with the fields; the data model through **Show in the data model** |
| **Key user** | The same in full; on **My area** the buttons to propose a KPI or report | Also **Transaction data** and **Data model** |
| **Expert** | Also IDs, field paths, the source in the files, **Data sources** and **Import from spreadsheet** | Also the paths and the source, and **Turn attributes into fields** |

## Where next

- [Read the company architecture](read-the-architecture.md): the landscape, processes, master data
  and the other views.
- [Keep your department current](keep-your-department-current.md#propose-a-kpi-or-a-report): how a
  key user proposes a KPI, a report or a field.
- [Scenarios: Ist and Soll](scenarios.md): how a planned platform change shows up before it
  happens.
