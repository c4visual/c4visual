# Importing from Excel and CSV

<p class="lead">Bring system inventories, interface lists, master data matrices, fields, capabilities, table lists and the KPI handbook from Excel or CSV into the model, as one commit or one change proposal.</p>

For Experts and admins: how to bring a system inventory, an interface list, a Stammdaten
matrix, the fields of Stammdaten and transaction data, a capability map and a filtered schema
list of a database's tables and columns from Excel or a CSV file into the catalog, and the
Kennzahlenhandbuch (the KPI handbook) into the departments, as one commit or as one change
proposal. The import reads the rows, matches them with the catalog, shows each row's
effect and writes nothing until you confirm. It only adds and changes: it never deletes, clears
or renames anything. A new install can start with it: see
[Starting an empty install](#starting-an-empty-install).

Labels in `„…“` are quoted as the English interface shows them; the main ones carry the German
label beside them. Switch the language top right (DE / EN). Example values, file names and
column names you type are in `code`.

## Before you start

A target ref may be an existing branch or an empty `main`: the latter uses the supported
[first-import path](#starting-an-empty-install), without a preliminary init upload. After that
first commit, use a scenario for substantial changes. The [rollout checkpoints](../getting-started/rollout.md)
place this import before department input and proposal review.

- **Your role.** The import needs the role `expert` or `admin`. Viewers and KeyUsers do not get
  it: the catalog is IT's. Neither do MCP clients, git pushes or the interview; the import runs in
  the app (or through the API with a token, see [With an API token](#with-an-api-token)). A
  KeyUser imports only their department's local tools, always as a proposal
  ([KeyUser guide](../use/keep-your-department-current.md#many-tools-at-once-from-a-spreadsheet)). On a local
  checkout, the command line runs the same import ([On a local checkout](#on-a-local-checkout)).
- **Expert mode.** Open the „View mode“ top right and choose „Expert“. Only Expert mode offers the
  import.
- **The target.** The import writes to the ref you have open: `main` or a scenario. On a
  snapshot, a proposal or an older commit it is not offered. To try a large file first, import it
  into a scenario ([scenarios guide](../use/scenarios.md#create-a-scenario)) and propose the scenario
  for `main` once it looks right.
- **Where.** **„Import from spreadsheet“** („Aus Tabelle übernehmen“) sits in the page header of
  the landscape and of „Diagnostics“, beside „Upload“, in the headers of the KPI catalogue
  („KPIs“) and of „Data sources“, and in the command palette (Ctrl+K).
- **The organization.** Systems name departments (owner, used by) and sites. The systems sheet
  creates the ones that do not exist yet when it names them by their display name
  ([Departments and sites the systems sheet names](#departments-and-sites-the-systems-sheet-names)).
  The other sheets only reference: a department the interfaces sheet or the matrix names must
  exist, or be named on the systems sheet of the same file. In the DSL a department is
  `department finanzen "Finanzen" {}` in `departments/finanzen/finanzen.c4v`, and a site is
  `site werk_a "Werk A" { city "…" }` inside the `company … { }` block of
    `catalog/organization.c4v`.
- **Not for looking things up.** This import brings in what the model describes. The list of all tables and columns of a system
  ([data dictionary](#all-tables-and-columns-of-a-system)), a vendor's manuals and wikis are [knowledge sources](knowledge-sources.md);
  work instructions in Word have [their own way in](../use/keep-your-department-current.md#bring-in-word-files).

### Starting an empty install

On a new install `main` has no commit yet and the landscape is empty. In Expert mode „Import from
spreadsheet“ works there too, and the import becomes the first commit:

1. Download the template: it holds the column headers and the „Guide“, no rows. For the
   capability map, the second link gives a starter map (section 1).
2. Fill in your systems with „Owner“, „Sites“ and „Used by“ by name (`Finanzen`, `Werk A`).
3. „Check“: the preview's first note says that `main` has no commit yet and that the import adds
   `c4visual.json` and the company (`catalog/organization.c4v`). The company is named after
   `C4V_BRAND_NAME` when the admin set it, else „Our company“ („Unser Unternehmen“); rename it
   later in the editor. The workspace language (`defaultLocale`) is the language of the file's
   column headers.
4. „Import“. There is no „Save as proposal“ here: a proposal needs a commit to stand on. A
   scenario does not exist yet either.

The other ways to start are „Set up your own company“ („Eigenes Unternehmen anlegen“) on the
empty landscape, which commits the files of `c4visual init` (then import into that workspace as
usual), the upload of a zip and the editor
([installation, first login](../operate/install.md#install)).

On a capability map without capabilities, „Add the standard capability map for manufacturing“
(„Standard-Fähigkeitenlandkarte für die Fertigung hinzufügen“) opens this dialog on the starter
map and goes straight to its preview: „Import“ or „Save as proposal“ as for any file.

## 1. Start from the template

The template is the easiest way to a file the import reads without trial and error.

1. Open „Import from spreadsheet“. Below the file choice, **„Download template (.xlsx · .csv)“**
   („Vorlage herunterladen (.xlsx · .csv)“) offers two links.
2. **`.xlsx`** gives one workbook with the sheets „Systems“, „Interfaces“, „Master data“,
   „Capabilities“, „KPIs“, „Fields“ and „Tables“ („Systeme“, „Schnittstellen“, „Stammdaten“,
   „Fähigkeiten“, „Kennzahlen“: the Kennzahlenhandbuch, [KPIs](#kpis-the-kennzahlenhandbuch);
   „Felder“, [Fields](#fields); „Tabellen“, [Tables](#tables-physical-columns)) and a last sheet
   „Guide“ („Anleitung“).
   **`.csv`** gives one CSV file of one content kind (a CSV file holds one sheet): the systems,
   or the content chosen under „Content“ once you have chosen a CSV file (see section 5).
3. Under it, **„To start: capability map for a machine builder (.xlsx)“** („Als Startpunkt:
   Fähigkeitenlandkarte für den Maschinenbau (.xlsx)“) downloads a starter capability map: one
   sheet „Capabilities“ with five areas (sales and service, engineering, supply chain,
   production, finance and administration) and their fifteen capabilities, names and IDs in the
   interface language. No supporting systems are filled in, so every capability starts as a gap
   on the capability map; write your systems into „Supported by“, delete the rows you do not
   need, and import it. It is the same file for every ref and never holds your catalog.

What the template holds:

- **The current catalog of the ref you have open**: every system, interface, Stammdaten object,
  transaction data, field, capability and physical column with its ID, in the order of the workspace files. Department
  declarations and `local` elements are not in it, except the departments' KPIs on the „KPIs“
  sheet; „Used by“ lists the departments and roles whose `uses` name the system. Sheet names, column headers and the „Guide“ follow the interface
  language. On a `main` without a commit the template holds the headers and the „Guide“ alone.
- **It imports unchanged with no change.** Importing the template as you downloaded it plans 0
  changes: every row is „Unchanged“. Edit cells, add rows, and the preview shows just that.
- **The „Guide“ sheet** lists per column its content and the allowed values: the departments,
  sites, categories, protocols, formats and triggers of your workspace. The import ignores this
  sheet; you can keep it in the workbook or delete it.
- **The formula guard in the `.csv`.** Excel runs a CSV cell that starts with `=`, `+`, `-` or
  `@` as a formula. The template's CSV therefore puts an apostrophe in front of such a cell, for
  example `'-> MES` or `'=SUM(...) is no formula`. An Excel that separates lists with a comma
  splits the file at commas, so the apostrophe also stands after a comma, a tab or a line break
  inside a cell, for example `core, '-critical`. The import drops that apostrophe again, also
  from an `.xlsx` that Excel saved from the opened CSV (Excel keeps the apostrophe visible). Leave
  it in place; you never need to type it in the `.xlsx`.
- **Dates in an opened `.csv`.** Excel turns a date-like text such as `2028-12-31` into a date
  when it opens a CSV file, and a workbook saved from it then holds a serial number. The date
  columns of the systems sheet („Contract end“, „Vendor support until“, „Phase ends on“) read
  such a date cell as the date. For a date in a `Property: <key>` column of your own, edit the
  `.xlsx` instead, or load the CSV in Excel through Data › From Text/CSV with the columns set to
  text.

You can also build a file of your own: the import recognises each sheet by its header row, not by
its name or position (section 2).

## 2. The rules for every sheet

- **The first row holds the column names**, every other row is one element. The names may be
  German or English, as the template writes them, or the field name (`category`, `maintainedBy`,
  …); capitals and spaces do not matter (`Gruppen-ID`, `gruppen-id` and `groupId` are the same
  column). The order of the columns is free.
- **What a sheet is** comes from its headers, not its name: the kind whose columns the header row
  names most. A systems sheet needs „Name“, an interfaces sheet „Name“, „Source“ and „Target“, the
  Stammdaten matrix „Master data“ („Stammdaten“), the capability map „Capability“ („Fähigkeit“;
  a sheet of „ID“, „Name“ and „Description“ alone reads as systems, so head the name column
  „Capability“ or add „Parent“), the Kennzahlenhandbuch „KPI“ („Kennzahl“) and „Department“
  („Abteilung“), the fields sheet „Data object“ („Datenobjekt“) and „Field“ („Feld“), the tables sheet „Table“
  („Tabelle“) and „Column“ („Spalte“). A workbook holds up to one sheet of each; a
  second sheet of the same kind, a hidden sheet and a sheet without known columns (such as the
  „Guide“) are listed in the preview as not read.
- **Required columns:** „Name“ on the systems and interfaces sheets, „Master data“
  („Stammdaten“) on the matrix, „Capability“ („Fähigkeit“) on the capability map, „KPI“
  („Kennzahl“) and „Department“ („Abteilung“) on the Kennzahlenhandbuch, „Data object“
  („Datenobjekt“) and „Field“ („Feld“) on the fields sheet, „Table“ („Tabelle“) and „Column“
  („Spalte“) on the tables sheet, and „Source“ and „Target“ on the interfaces sheet. Without
  one, every row of the sheet is skipped.
- **Unknown columns are not read**; the preview names them. Typos in a header therefore show up
  there.
- **An empty cell leaves the value as it is.** It never clears a field. Texts are trimmed.
- **Formulas are not calculated.** The import reads the value Excel saved for a formula cell, and
  ignores cell formats.
- **Enter dates as text**, such as `2026-11-12`. A cell formatted as a date arrives, in an `.xlsx`
  or `.xls`, as its serial number (`46338`) and in an `.ods` as its ISO date (`2026-11-12`), and
  would be stored as that text. The date columns of the systems sheet („Contract end“, „Vendor
  support until“, „Phase ends on“) are the exception: they read a date cell as the date
  ([Systems](#systems)).
- **Limits:** at most 1000 rows per sheet and at most 5 million cells over all sheets, the file
  within the server's upload size (20 MB unless the admin changed it), and per cell the length
  the forms allow (the preview names it). A workbook cell holds at most 32,767 characters
  (Excel's own limit), a sheet name at most 255, and all cells of a file together at most
  50 million characters; a file beyond these is refused as one that cannot be read. The preview
  shows a long name shortened and at most 20 reasons per skipped row.
- **Files:** `.xlsx` (Excel 2007 and later), `.xls` (Excel 97–2003) and `.ods` (LibreOffice,
  OpenDocument), each without a password, and CSV text (`.csv`, `.tsv` or `.txt`) with `;`, `,`
  or tab as the separator, in UTF-8, Windows-1252 or UTF-16 with its byte order mark (German
  Excel's CSV (Trennzeichen-getrennt) and Unicode-Text work as they are). A damaged file is
  refused, never read in part. The three
  workbook formats read the same: the same workbook saved as `.xlsx`, `.xls` or `.ods` gives the
  same preview, except date and time cells (above) and error cells (an `.ods` gives the text
  LibreOffice shows, such as `#WERT!`). Password-protected workbooks and workbooks from Excel 95 and older are refused:
  save them as `.xlsx` without a password.

## 3. The columns

Each table names a column's English header, its German header and its field name; any of the
three works.

### Systems

<!-- import-guide: columns systems -->
| English | German | Field | Content |
|---|---|---|---|
| `ID` | `ID` | `id` | The system's identifier: letters, digits and `_`, starting with a letter or `_`, such as `erp`, and no word of the language (`site`, `owner`; [Identifiers](concepts.md#catalog-and-departments)). Empty for a new system: an ID is suggested from the name |
| `Name` | `Name` | `name` | Required: the display name |
| `Category` | `Kategorie` | `category` | A known category by its ID or label (`erp`, `ERP`, `Lagerverwaltung (WMS)`, `Warehouse management (WMS)`), or an identifier of your own |
| `Vendor` | `Hersteller` | `vendor` | Free text |
| `Owner` | `Verantwortlich` | `owner` | The accountable department, by ID or name; a name that is no department yet creates it (below) |
| `Used by` | `Genutzt von` | `usedBy` | A list of the departments or roles that use the system: a department by ID or name, a role by its path (`vertrieb.innendienst`) or name. A department name that does not exist yet creates the department. Only adds usage (below) |
| `Level` | `Ebene` | `level` | ISA-95 level `0` to `4`. Empty: the category's level (MES and WMS 3, SCADA 2, else 4) |
| `Sites` | `Werke` | `sites` | A list of sites (Werke), by ID or name; a name that is no site yet creates it (below) |
| `External` | `Extern` | `external` | Yes or no: operated by a third party |
| `URL` | `URL` | `url` | An address, such as `https://erp.example` |
| `Tags` | `Tags` | `tags` | A list of tags |
| `Description` | `Beschreibung` | `description` | Free text, several lines allowed |

After these, the systems sheet has one column per **well-known property**: lifecycle, owners,
criticality, hosting, contract, cost and users. They are stored as properties of the system, and
every view shows them under „Operations and portfolio“. The header is the English or German
label, or the property key.

| English | German | Property | Content |
|---|---|---|---|
| `Lifecycle` | `Lebenszyklus` | `lifecycle` | `planned`, `active`, `phase_out` or `end_of_life`, or the word („Aktiv“, „Phasing out“) |
| `Phase ends on` | `Phase endet am` | `lifecycle_until` | A date: the planned end of the current phase |
| `Criticality` | `Kritikalität` | `criticality` | `low`, `medium`, `high` or `critical`, or the word („Hoch“, „Critical“) |
| `Hosting` | `Hosting` | `hosting` | `on_premises`, `private_cloud`, `saas`, `hybrid` or `external_provider`, or the word |
| `Business owner` | `Fachlich verantwortlich` | `business_owner` | Free text: a role or department, not a person |
| `IT owner` | `IT-verantwortlich` | `it_owner` | Free text: a role or department, not a person |
| `Vendor support until` | `Herstellersupport bis` | `vendor_support_until` | A date |
| `Contract end` | `Vertragsende` | `contract_end` | A date |
| `Notice period (months)` | `Kündigungsfrist (Monate)` | `notice_period_months` | A whole number |
| `Cost per year` | `Kosten pro Jahr` | `cost_per_year` | A number in the workspace's currency, without the currency: `48000`, `1250.50` or `1250,50` |
| `Number of users` | `Nutzerzahl` | `users` | A whole number: about how many people use the system |
| `Strategy` | `Strategie` | `disposition` | `keep`, `invest`, `migrate` or `retire`, or the word („Ablösen“, „Retire“) |

- **Dates** are written `2028-12-31` or `31.12.2028`; a date cell of a workbook works too, also
  in an Excel workbook (`.xlsx` or `.xls`) saved in the 1904 date system (Excel for Mac 2008 and
  earlier).
- **Numbers** are written without a thousands separator: `184000`, not `184.000`. A number
  typed as text with points before groups of three digits (`184.000`, `1.250.000`) could mean
  thousands or decimals, so it skips its row as an invalid value. A number cell of a workbook is
  read by its value, not by how the spreadsheet displays it, so a cell that shows `184.000` for
  184 thousand works, and so does a number cell with exactly three decimals (`0.125`). Typed as
  text, or in a `.csv` file, a value with exactly three decimals (`0.125`) is refused for the same
  reason: write it with fewer or more decimals.
- **Words** work in German and English, capitals do not matter; the template writes them in its
  language, and the „Guide“ sheet lists them. When your catalog declares its own value scale for
  a property (`propertyScale criticality "niedrig", "mittel", "hoch"`), that column takes the
  scale's words as they are.
- A cell that does not fit, such as `Ende 2028` as a contract end, skips its row as an invalid value,
  like any other column.
- An empty cell leaves the property as it is, and a value that means what the system already
  says changes nothing.

#### Departments and sites the systems sheet names

An inventory usually names departments and sites the workspace does not have yet. The systems
sheet creates them, so that the rows do not have to wait for DSL files:

- **A display name creates.** „Owner“ or „Used by“ `Finanzen`, „Sites“ `Werk A`: when no
  department or site has that ID or name, the row creates it: the department as
  `department finanzen "Finanzen" {}` in `departments/finanzen/finanzen.c4v`, the site as
  `site werk_a "Werk A"` in the company block. The ID is suggested from the name, and
  never one an element already has, nor that of the system the same row creates: a system
  `Instandhaltung` whose owner is a new department `Instandhaltung` becomes `instandhaltung`, the
  department `instandhaltung_2`. The first row that names it creates it; later rows reference it.
- **An ID only references.** A text in ID form (lower-case letters, digits and `_`, such as
  `versand`) is read as an ID and must exist; an unknown one skips the row. So a mistyped ID
  never becomes a second department. Write the name to create one.
- **The preview names every creation** on its row: for `Finanzen`, it says that the department
  does not exist yet and that this row creates it. Check the spelling there: `Finanzn` would be
  a new department. Untick the row, or correct the file, when a creation is a typo.
- **A site needs the company.** Sites live in the `company` block. A workspace without one (or
  with several, C4V-ORG-002) gets no site from the import: declare the company first. On an
  empty `main` the import adds the company itself.
- **„Used by“ only adds.** Each department or role that does not use the system yet gets a
  `uses <system>` in its department file; a department counts as using it when one of its roles
  does. Nothing is removed: delete usage in the forms or the editor. The template writes who
  uses each system today (the departments and roles whose `uses` name the system itself).
- **Only the systems sheet creates.** An unknown department on the interfaces sheet or in the
  matrix skips that row; name the department on the systems sheet of the same file.

### Interfaces

<!-- import-guide: columns interfaces -->
| English | German | Field | Content |
|---|---|---|---|
| `ID` | `ID` | `id` | The interface's identifier. Empty for a new interface: an ID is suggested |
| `Name` | `Name` | `name` | Required: the display name |
| `Source` | `Quelle` | `source` | Required for a new interface: a system, module, container, component, asset or actor, by ID path (`erp`, `erp.pps`) or name |
| `Target` | `Ziel` | `target` | As the source |
| `Bidirectional` | `Beidseitig` | `bidirectional` | Yes: the data flows both ways. Empty or no: from the source to the target |
| `Protocol` | `Protokoll` | `protocol` | A known protocol by ID or label (`rest`, `file`, …), or an identifier of your own |
| `Format` | `Format` | `format` | A known format by ID or label (`json`, `csv`, …), or an identifier of your own |
| `Trigger` | `Auslöser` | `trigger` | `event`, `manual` or `ondemand` (or their labels, such as `Event-driven`, `Bei Bedarf`), or a schedule as `schedule: <text>` (also `Zeitgesteuert: <text>`), such as `schedule: nightly` |
| `Middleware` | `Middleware` | `middleware` | The system or module the data passes through, by ID or name |
| `Data` | `Daten` | `carries` | A list of what the interface carries: Stammdaten objects, attribute groups (`material.dispo`) or transaction data, by ID or name |
| `Owner` | `Verantwortlich` | `owner` | The accountable department |
| `Description` | `Beschreibung` | `description` | Free text, several lines allowed |

An existing interface never changes its source, target or direction: a row that names another
source, target or direction for it is skipped. Change an interface's endpoints in the editor.

### Stammdaten (the matrix)

<!-- import-guide: columns masterData -->
| English | German | Field | Content |
|---|---|---|---|
| `ID` | `ID` | `id` | The Stammdaten object's identifier, such as `material`. Every row of one object carries the same ID |
| `Master data` | `Stammdaten` | `masterData` | Required: the object's name, such as `Materialstamm` |
| `Group` | `Gruppe` | `group` | The name of an attribute group, such as `Dispositionsdaten`. Empty: the row describes the object itself |
| `Group ID` | `Gruppen-ID` | `groupId` | The group's identifier, such as `dispo`. Empty for a new group: an ID is suggested |
| `Key` | `Schlüssel` | `key` | The business key, such as `Materialnummer` |
| `Owner` | `Verantwortlich` | `owner` | The department accountable for the data |
| `Maintained by` | `Pflege` | `maintainedBy` | A list of the departments that maintain the group |
| `Type` | `Art` | `type` | Empty or `master data` (`Stammdaten`): the row describes master data. `transaction data` (`Bewegungsdaten`): the row describes transaction data (see below) |
| `Attributes` | `Attribute` | `attributes` | A list of the group's attributes (its informal field list), such as `Benennung, Gewicht`. In the object's own row after its groups, the object's own list |

Then **one column per system**, headed by the system's ID (`erp`), the ID path of a module or
asset (`erp.pps`) or its name. Each cell holds a marker or stays empty:

<!-- import-guide: markers -->
| Marker | Also accepted | Means |
|---|---|---|
| `L` | `führend`, `leading` | The leading system of the group (ADR-0005); in a transaction data row, its origin |
| `C` | `K`, `Konsument`, `consumer` | A consumer of the group |

Capitals do not matter. A column whose header names no system is read as a system column only
when its cells hold just L and C; then each marked row is skipped as unknown, otherwise the
column is an unknown column.

The rows of the matrix:

- **An object without groups** has one row, without „Group“ and „Group ID“: its L, its Cs and
  „Maintained by“ describe the object's one implicit group.
- **An object with named groups** has one row per group, each with the object's ID and name, the
  group's name and ID, its L and its Cs. „Key“ and „Owner“ belong to the object: fill them once
  or repeat the same value; a row that fills them differently is skipped.
- **The object's own consumers** (systems that use the whole object, not one group) go into one
  more row **after** the object's group rows: the object's ID and name without a group, holding
  only Cs, „Attributes“ and properties. The template writes this row where an object has such
  consumers or attributes. Keep that order for a new object: a row without a group before the
  object's first group row is read as its implicit group, and the named groups after it are then
  skipped (an object has either named groups or an implicit group, C4V-MD-005).
- **Exactly one L** in every group row that has markers (the object's own-consumers row after
  its groups holds only Cs), and in every new group. A row with no L or with two is skipped.

A small example with two systems:

| ID | Master data | Group | Group ID | Owner | Maintained by | erp | mes |
|---|---|---|---|---|---|---|---|
| material | Materialstamm | Dispositionsdaten | dispo | it | it, einkauf | L | C |
| material | Materialstamm | Einkaufsdaten | einkauf | it | einkauf | L | |
| material | Materialstamm | | | | | | C |
| kunde | Kundenstamm | | | vertrieb | vertrieb | L | C |

The third row makes `mes` a consumer of the whole `material` object; `kunde` has no named groups,
so its one row is its implicit group.

**Transaction data** (Bewegungsdaten: orders, deliveries, invoices) has one row each in the same
sheet, after the master data in the template. „Type“ („Art“) says `transaction data`
(`Bewegungsdaten`) for a new one; a row that names existing transaction data by its ID or name is
one anyway. Its **L marks the origin**, the system or module where the records are created
(`origin`). „Group“, „Group ID“, „Key“, „Owner“, „Maintained by“, „Attributes“ and C stay
empty: a transaction data row that fills one is skipped, as is one with two Ls. A new row without
an L creates transaction data without an origin. Files without a „Type“ („Art“) column read as
before. A sheet that already has its own column with that header (for example one that sorts
customer data) now has it read as the data kind, and every row with another word in it is
skipped: rename that column or empty it before the import.

| ID | Master data | Type | erp | mes |
|---|---|---|---|---|
| kundenauftrag | Kundenauftrag | transaction data | L | |
| rueckmeldung | Rückmeldung | transaction data | | L |

An existing origin is never changed: an L on another system skips the row, as for a group's
leading system. Transaction data without an origin gets the L's system.

### Stammdaten as a list

Instead of one column per system, a Stammdaten sheet may name the systems in two columns, one row
per object or group as in the matrix:

<!-- import-guide: columns masterData list -->
| English | German | Field | Content |
|---|---|---|---|
| `Leading system` | `Führendes System` | `leading` | The leading system of the group, by ID or name: the L of the matrix. In a transaction data row, its origin |
| `Consumers` | `Konsumenten` | `consumers` | A list of the group's consumers, by ID or name: the Cs of the matrix |

A list row imports to the same changes as the matrix row with an L in the leading system's column
and a C in each consumer's, under the same rules: exactly one leading system per group, an
existing group's leading system is never changed, consumers only add. The two shapes can be mixed
in one sheet; a system that both name the same way counts once. A system cannot be both the
leading system and a consumer of a row: such a row is skipped with an issue. The template writes
the matrix.

| ID | Master data | Group | Group ID | Maintained by | Leading system | Consumers |
|---|---|---|---|---|---|---|
| material | Materialstamm | Dispositionsdaten | dispo | it, einkauf | erp | mes |
| material | Materialstamm | Einkaufsdaten | einkauf | einkauf | erp | |
| material | Materialstamm | | | | | mes |
| kunde | Kundenstamm | | | vertrieb | erp | mes, crm |

### Capabilities

<!-- import-guide: columns capabilities -->
| English | German | Field | Content |
|---|---|---|---|
| `ID` | `ID` | `id` | The capability's identifier. Empty for a new capability: an ID is suggested from the name. Capability IDs are unique across all levels |
| `Capability` | `Fähigkeit` | `name` | Required: the capability's name |
| `Parent` | `Übergeordnet` | `parent` | The capability it belongs to, by ID or name: one of the catalog or of a row further up. Empty: the top level |
| `Supported by` | `Unterstützt durch` | `supportedBy` | A list of the systems or modules (`erp.pps`) that support it, by ID path or name |
| `Description` | `Beschreibung` | `description` | Free text, several lines allowed |

One row per capability; „Parent“ builds the map's levels (area → capability → sub-capability).
List a parent above its children: a row can only name a parent the catalog has or a row further
up declares.

- **„Supported by“ writes the systems.** In the DSL a system says which capabilities it supports
  (`supports beschaffung`). Each system or module the cell names, and that does not support the
  capability yet, gains it; nothing is removed. A capability without a supporting system is a gap
  on the capability map (C4V-CAP-001) until one supports it.
- **An existing capability stays where it is.** A row that names another parent for it is
  skipped: move capabilities in the editor. A row with its ID and another name renames it, as on
  the systems sheet; the ID stays. Its description, its properties and its supporters are
  updated as on the other sheets.
- **The sheet is read after** the systems, the Stammdaten and the interfaces, so „Supported by“
  may name a system of the same file.

### KPIs (the Kennzahlenhandbuch)

Controlling fills the Kennzahlenhandbuch in Excel, an Expert imports it: one row per KPI, each
into the department its „Department“ names. The template's „KPIs“ sheet („Kennzahlen“) holds
every KPI of the ref you have open, with its department. Everyone who reads the KPIs downloads
it too: „Download the KPI handbook (.xlsx)“ („Kennzahlenhandbuch herunterladen (.xlsx)“) in the
header of the KPI catalogue gives the template of the open ref, whose „KPIs“ sheet is the
handbook.

<!-- import-guide: columns measures -->
| English | German | Field | Content |
|---|---|---|---|
| `ID` | `ID` | `id` | The KPI's identifier. Empty for a new KPI: an ID is suggested from the name. KPI IDs are unique across all departments |
| `KPI` | `Kennzahl` | `name` | Required: the KPI's name |
| `Department` | `Abteilung` | `department` | Required: the department that owns the KPI, by ID or name |
| `Definition` | `Definition` | `description` | What the KPI measures, free text, several lines allowed |
| `Unit` | `Einheit` | `unit` | The unit of the result, such as `EUR` or `%` |
| `Direction` | `Richtung` | `direction` | `up` or `down`, or „Higher is better“, „Lower is better“ („Höher ist besser“, „Niedriger ist besser“) |
| `Target` | `Ziel` | `target` | The target as text, such as `≥ 95 %`; it is never checked against data |
| `Other names` | `Andere Namen` | `aliases` | A list of the other names the KPI is known by |
| `Caveats` | `Hinweise` | `caveats` | A list of what to watch for when reading the number |
| `Example questions` | `Beispielfragen` | `questions` | A list of questions the KPI answers |
| `Field` | `Feld` | `from` | Display-only: the field or the data the KPI is computed from |
| `Aggregation` | `Aggregation` | `aggregation` | Display-only: how the values are combined |
| `Time` | `Zeitbezug` | `time` | Display-only: the date that places the KPI in time, as a field path (`rechnung.datum`) |
| `Over time` | `Über die Zeit` | `overTime` | Display-only: how a stock is combined over time |
| `Breakdowns` | `Aufgliederung` | `by` | Display-only: what the KPI can be broken down by, as field paths (`rechnung.kunde -> branche`) |
| `Filter` | `Filter` | `where` | Display-only: which records count, as filters (`rechnung.art not in "IC"`) |
| `Formula` | `Formel` | `formula` | Display-only: the formula over other KPIs |
| `Reports` | `Berichte` | `reports` | Display-only: the reports that show the KPI |
| `Data` | `Daten` | `data` | Display-only: „linked“ or „no data“ („verknüpft“, „ohne Daten“) |

- **The business columns round-trip**, from „ID“ to „Example questions“: a new row adds the KPI
  to its department's folder (`departments/<id>/`), an existing KPI gets each filled cell that
  differs, and the lists only gain the items they lack. A caveat or question that holds a comma
  goes in straight double quotes, as on every list.
- **The data-link columns are display-only.** The template writes them so the handbook reads
  completely; the import never reads them, whatever they hold, and the preview names each such
  column once. Link a KPI to its data, and its reports, in the editor
  ([Concepts](concepts.md#link-the-kpis-to-their-data)).
- **A KPI is found by ID, then by name within its department.** Two departments may each have a
  `Revenue`: a row without an ID only matches the one of the department it names, and the other
  is the duplicate the diagnostics report (C4V-KPI-008).
- **A KPI stays in its department.** A row whose ID names a KPI of another department is skipped.
  A row with a KPI's ID and another name keeps the name (the preview says so) and changes the
  other cells; rename a KPI in the editor.
- **The sheet creates no department.** An unknown department skips the row; name a new
  department on the systems sheet of the same file, which is read first, or declare it first.
- **A department's import of local tools does not read it**: a KeyUser hands the filled
  handbook to an Expert.

### Fields

IT or the BI partner describes the fields of the Stammdaten groups and of the transaction data in
Excel, an Expert imports them: one row per field. The template's „Fields“ sheet („Felder“) holds
every field of the catalog's Stammdaten and transaction data of the ref you have open; it
imports unchanged with no change.

<!-- import-guide: columns fields -->
| English | German | Field | Content |
|---|---|---|---|
| `Data object` | `Datenobjekt` | `object` | Required: the Stammdaten object or transaction data the field belongs to, by ID or name; also one the „Master data“ sheet of the same file declares |
| `Group` | `Gruppe` | `group` | The group (view) that holds the field, by ID or name. Required for a new field of Stammdaten with named groups; empty for transaction data and for Stammdaten without groups |
| `ID` | `ID` | `id` | The field's identifier. Empty for a new field: an ID is suggested from the name. Field IDs are unique per data object, across its groups |
| `Field` | `Feld` | `name` | Required: the field's name |
| `Type` | `Typ` | `type` | `text`, `number`, `amount`, `quantity`, `date`, `datetime`, `boolean`, `code`, `site` or `legalEntity`, or the word („Betrag“, „Quantity“) |
| `Key field` | `Schlüsselfeld` | `key` | Yes: the field is part of the record's key (several make a compound key) |
| `References` | `Verweist auf` | `references` | The Stammdaten object or transaction data the field references, by ID or name, such as `kunde` |
| `Unit` | `Einheit` | `unit` | A unit, such as `EUR` or `kg`, or the ID of a field of the same record (or of its header) that holds the unit per record, such as `waehrung` |
| `Code list` | `Codeliste` | `values` | A list of the allowed codes, each `<code> = <label>` or the code alone: `MB = Maschinenbau, AU = Automotive, SO` |
| `Meaning` | `Bedeutung` | `description` | What the field means, free text, several lines allowed |
| `Other names` | `Andere Namen` | `aliases` | A list of the other names the field is known by |
| `Caveats` | `Hinweise` | `caveats` | A list of what to watch for when reading the field |

- **A new row adds the field** to the catalog's Stammdaten file, in its group or in the transaction
  data. **An existing field** gets each filled cell that differs: a new name (with its ID, as on
  the systems sheet; the ID stays), meaning or unit. The code list, the other names and the
  caveats only gain the items they lack; a code that is already there keeps its label.
- **An empty cell leaves the value as it is**, also the type, the key and the reference.
- **Group, type, key field and references are IT's structure.** A cell fills what an existing
  field does not say yet (a missing type, a reference, the key flag); a cell that contradicts it
  (another group or type, „no“ for a key field, another reference) skips the row: change those in
  the editor ([fields in Concepts](concepts.md#add-fields-where-a-kpi-needs-them)).
  The import never takes a field out of the key.
- **A field is found by its data object and ID, then by name** within that object; two objects
  may each have a field `nummer`.
- **A unit names a field** when it is the ID of a field of the record or of its `partOf` header,
  in the catalog or in a row further up; any other text is a unit as it is. A unit in straight
  double quotes (`"stueck"`) is always a unit, also when a field has that ID; the template writes
  such a unit that way.
- **A code that itself holds `=`** cannot be written in the sheet; declare it in the editor.
  A code list holds codes as declared, never records: no data values, samples or counts.
- **The sheet is read after** the „Master data“ sheet and the KPIs, so a field may belong to Stammdaten
  or transaction data a row of the same file declares. It creates no data object and no group.
- **A department's import of local tools does not read it**: fields are the catalog's.

### Tables (physical columns)

IT or the BI partner describes where the data physically lives: the schemas, tables and columns
of a system's database, and which field each column holds. The import takes a **filtered schema
list**: one row per column, from the template or straight from a database's catalog with one of
the filter queries below. The template's „Tables“ sheet („Tabellen“) holds every column of the
catalog's tables of the ref you have open, the BI partner's handover; it imports unchanged with no
change.

<!-- import-guide: columns tables -->
| English | German | Field | Content |
|---|---|---|---|
| `ID` | `ID` | `id` | The schema's ID, such as `erp_dbo`. Empty: the schema is found by its system, database and schema name; a new one gets a suggested ID |
| `System` | `System` | `system` | The system or container the schema belongs to, by ID or name, such as `erp.db`. Empty: the system the import request names (below) |
| `Database` | `Datenbank` | `database` | The database's name as the database writes it, such as `ERPDB` |
| `Schema` | `Schema` | `schema` | The schema's name in the database, such as `dbo`. Required without an ID |
| `Table` | `Tabelle` | `table` | Required: the table's name in the database, such as `RECHNUNGSKOPF` |
| `Table ID` | `Tabellen-ID` | `tableId` | The table's ID in its schema. Empty for a new table: an ID is suggested from the name |
| `Column` | `Spalte` | `column` | Required: the column's name in the database, such as `RECHNUNG_NR` |
| `Column ID` | `Spalten-ID` | `columnId` | The column's ID in its table. Empty for a new column: an ID is suggested from the name |
| `Data type` | `Datentyp` | `datatype` | The type as the database writes it, such as `NVARCHAR(10)` or `DECIMAL(15,2)` |
| `Key` | `Schlüssel` | `key` | Yes: the column is part of the table's key (several make a compound key) |
| `Maps` | `Bildet ab` | `maps` | The field the column holds, as a field path: `rechnung.nummer`, `rechnung.kunde -> branche` |
| `Description` | `Beschreibung` | `description` | What the column holds, free text, several lines allowed |

The column names of a database's own catalog export are read as the sheet's columns, so an export
reads without renaming a column (capitals do not matter):

<!-- import-guide: aliases tables -->
| Column | Read from |
|---|---|
| `database` | `TABLE_CATALOG` |
| `schema` | `TABLE_SCHEMA`, `SCHEMA_NAME` (SAP HANA), `OWNER` (Oracle) |
| `table` | `TABLE_NAME` |
| `column` | `COLUMN_NAME` |
| `datatype` | `DATA_TYPE`, `DATA_TYPE_NAME` (SAP HANA) |
| `key` | `IS_KEY` (the filter queries below) |
| `description` | `COMMENTS` (Oracle, SAP HANA), `COLUMN_COMMENT` (MySQL) |

- **A filtered list, not the whole database.** A row with neither „Maps“ nor a key is not
  imported: the preview counts such rows on the sheet and lists only the others. So list what the KPIs, reports, interfaces and
  the data warehouse need, fill „Maps“ for each column that holds a field, and keep the key
  columns. The limits stay those of every sheet: at most 1000 rows, and at most 500 changes per
  import, where **a new table with all its columns is one change**.
- **The system can come with the request.** An export has no „System“ column: the import
  request names the system or container (`element:erp.db`) that fills every empty „System“ cell,
  in the dialog „System of the tables“ above the preview ([Check the preview](#5-check-the-preview)),
  `system` in the API body ([With an API token](#with-an-api-token)). A filled „System“ cell
  wins.
- **A row finds its schema** by the „ID“, else by its system, database and schema name; one
  schema block holds one schema of one system and database. A new schema goes into
  `catalog/schemas/<system>.c4v` (`erp` for `erp.db`). It finds its table by „Table ID“, else by
  name within the schema, and its column by „Column ID“, else by name within the table.
- **Names compare as the database does:** without regard to capitals, except on PostgreSQL
  (`orders` and `ORDERS` are two tables there). The dialect is the schema's `dialect`, else the
  one the `technology` of the container it names gives (`Microsoft SQL Server`, `PostgreSQL 16`);
  a new schema takes its container's. A schema on a system, not a container, without `dialect`
  has none, and its names compare without regard to capitals.
- **IDs come from the names**, in the order of the names, whatever the order of the rows: the
  same list gives the same IDs, also when it is sorted differently next time.
- **An existing column** gets a data type that differs, a description that differs, and the key
  flag or a mapping it does not have yet. A „no“ in „Key“ for a key column, a mapping that names
  another field, and a „System“ or „Database“ that contradicts the schema its „ID“ names skip the
  row: change those in the editor. A row with an ID and another physical name keeps the name (the
  preview says so); rename a table or column in the editor.
- **The sheet does not say what a table holds** (`holds`): add that in the editor, where the
  diagnostics ask for it (C4V-SRC-002). Nor does it declare loads, foreign keys, surrogate keys or
  validity columns: the [workspace
  guide](concepts.md#physical-sources-and-the-data-warehouse) shows how to add them
  and which checks then compare the tables with the leading systems and interfaces.
- **No data:** the sheet carries names, types, keys and mappings, never data values, samples or
  row counts.
- **The sheet is read last**, after the „Fields“ sheet, so „Maps“ may name a field a row of the
  same file adds. A department's import of local tools does not read it: schemas are the
  catalog's.

#### All tables and columns of a system

The sheet above maps the few tables the model describes. So that every field can be looked up, an Expert brings the whole
list in as a [knowledge source](knowledge-sources.md#the-list-of-tables-and-columns) of the system: on its page „Add a knowledge source“ („Wissensquelle anlegen“) with the kind
„Data dictionary“, then „Bring in a list“. It needs the [knowledge container](../operate/knowledge-container.md).

- **The file:** `.csv`, also packed as `.csv.gz`, or `.xlsx` and `.xls` with at most 200,000 columns, `.ods` with at most 50,000. The headers are those of the sheet above;
  only the table and the column are needed. Database, schema, data type, key and description are kept too, everything else is ignored and named.
  At most 100 MB per file and 1,000,000 columns per list, unless [the admin changed it](../operate/customization.md#knowledge-sources).
- **Every row counts,** also without a key and without „Maps“.
- **The queries below without their last filter:** leave out the line `AND … TABLE_NAME IN (…)`, and all tables of the schema come out. For several schemas or databases, put the results into one file.
- **The list need not be complete.** The tables of the modules in use and all your own ones are enough. The number of rows may help you to choose them; it is never brought in.
- **A new list replaces the old one** as a whole, after a preview of what is new, changed and gone. Only you see the preview. Choose „Use the new state“
  („Neuen Stand verwenden“) within 24 hours, otherwise the new list is deleted.
- **The model is compared with the list** by the names of database, schema, table and column, as the dialect of the schema reads them. Named are a data type or key that differs, with
  both values, and tables and columns that are not in the list or fit several of it. Two names that the database's own manual calls the same type, such as `int` and `integer`, are no difference, another
  length is one. A table that is not in the list need not be missing in the database.
- **Reading it:** in Expert mode the name of the source on the system's page leads to its tables. Search for a name, a part of one or a word of a description. Beside each column stands the field the model stores in it. Experts
  and admins open „Differences to the model“ below the search.

#### Filter queries

Each query lists the columns of the named tables with the composed data type and the key flag
(`IS_KEY`: `YES` for a primary key column). Replace the schema and the table names in the `WHERE`
clause, run it in your database client, save the result as `.csv` or `.xlsx`, fill „Maps“ for the
columns that hold a field (add a column `Maps` or `Bildet ab`), and import it. The queries read the
catalog only, never the data.

SQL Server (also Azure SQL):

```sql
SELECT c.TABLE_CATALOG, c.TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME,
       c.DATA_TYPE + CASE
         WHEN c.CHARACTER_MAXIMUM_LENGTH = -1 THEN '(MAX)'
         WHEN c.CHARACTER_MAXIMUM_LENGTH IS NOT NULL
           THEN '(' + CAST(c.CHARACTER_MAXIMUM_LENGTH AS varchar(10)) + ')'
         WHEN c.DATA_TYPE IN ('decimal', 'numeric')
           THEN '(' + CAST(c.NUMERIC_PRECISION AS varchar(10)) + ','
                + CAST(c.NUMERIC_SCALE AS varchar(10)) + ')'
         ELSE '' END AS DATA_TYPE,
       CASE WHEN k.COLUMN_NAME IS NULL THEN 'NO' ELSE 'YES' END AS IS_KEY
FROM INFORMATION_SCHEMA.COLUMNS AS c
LEFT JOIN (
  SELECT ku.TABLE_SCHEMA, ku.TABLE_NAME, ku.COLUMN_NAME
  FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS AS tc
  JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE AS ku
    ON ku.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND ku.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
  WHERE tc.CONSTRAINT_TYPE = 'PRIMARY KEY'
) AS k
  ON k.TABLE_SCHEMA = c.TABLE_SCHEMA AND k.TABLE_NAME = c.TABLE_NAME
 AND k.COLUMN_NAME = c.COLUMN_NAME
WHERE c.TABLE_SCHEMA = 'dbo'
  AND c.TABLE_NAME IN ('RECHNUNGSKOPF', 'RECHNUNGSPOS')
ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION;
```

PostgreSQL:

```sql
SELECT c.table_catalog AS "TABLE_CATALOG", c.table_schema AS "TABLE_SCHEMA",
       c.table_name AS "TABLE_NAME", c.column_name AS "COLUMN_NAME",
       c.data_type || CASE
         WHEN c.character_maximum_length IS NOT NULL
           THEN '(' || c.character_maximum_length || ')'
         WHEN c.data_type = 'numeric' AND c.numeric_precision IS NOT NULL
           THEN '(' || c.numeric_precision || ',' || c.numeric_scale || ')'
         ELSE '' END AS "DATA_TYPE",
       CASE WHEN k.column_name IS NULL THEN 'NO' ELSE 'YES' END AS "IS_KEY"
FROM information_schema.columns AS c
LEFT JOIN (
  SELECT ku.table_schema, ku.table_name, ku.column_name
  FROM information_schema.table_constraints AS tc
  JOIN information_schema.key_column_usage AS ku
    ON ku.constraint_schema = tc.constraint_schema AND ku.constraint_name = tc.constraint_name
  WHERE tc.constraint_type = 'PRIMARY KEY'
) AS k
  ON k.table_schema = c.table_schema AND k.table_name = c.table_name
 AND k.column_name = c.column_name
WHERE c.table_schema = 'public'
  AND c.table_name IN ('orders', 'order_lines')
ORDER BY c.table_name, c.ordinal_position;
```

Oracle (its catalog views instead of `INFORMATION_SCHEMA`; the schema is the owner):

```sql
SELECT SYS_CONTEXT('USERENV', 'DB_NAME') AS TABLE_CATALOG,
       c.OWNER AS TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME,
       c.DATA_TYPE || CASE
         WHEN c.DATA_TYPE IN ('VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR')
           THEN '(' || c.CHAR_LENGTH || ')'
         WHEN c.DATA_TYPE = 'NUMBER' AND c.DATA_PRECISION IS NOT NULL
           THEN '(' || c.DATA_PRECISION || ',' || c.DATA_SCALE || ')'
         ELSE '' END AS DATA_TYPE,
       CASE WHEN k.COLUMN_NAME IS NULL THEN 'NO' ELSE 'YES' END AS IS_KEY,
       m.COMMENTS
FROM ALL_TAB_COLUMNS c
LEFT JOIN (
  SELECT cc.OWNER, cc.TABLE_NAME, cc.COLUMN_NAME
  FROM ALL_CONSTRAINTS ac
  JOIN ALL_CONS_COLUMNS cc ON cc.OWNER = ac.OWNER AND cc.CONSTRAINT_NAME = ac.CONSTRAINT_NAME
  WHERE ac.CONSTRAINT_TYPE = 'P'
) k ON k.OWNER = c.OWNER AND k.TABLE_NAME = c.TABLE_NAME AND k.COLUMN_NAME = c.COLUMN_NAME
LEFT JOIN ALL_COL_COMMENTS m
  ON m.OWNER = c.OWNER AND m.TABLE_NAME = c.TABLE_NAME AND m.COLUMN_NAME = c.COLUMN_NAME
WHERE c.OWNER = 'ERP'
  AND c.TABLE_NAME IN ('RECHNUNGSKOPF', 'RECHNUNGSPOS')
ORDER BY c.TABLE_NAME, c.COLUMN_ID;
```

SAP HANA:

```sql
SELECT (SELECT DATABASE_NAME FROM SYS.M_DATABASE) AS TABLE_CATALOG,
       c.SCHEMA_NAME AS TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME,
       c.DATA_TYPE_NAME || CASE
         WHEN c.DATA_TYPE_NAME IN ('VARCHAR', 'NVARCHAR', 'CHAR', 'NCHAR', 'VARBINARY')
           THEN '(' || TO_VARCHAR(c.LENGTH) || ')'
         WHEN c.DATA_TYPE_NAME = 'DECIMAL' AND c.SCALE IS NOT NULL
           THEN '(' || TO_VARCHAR(c.LENGTH) || ',' || TO_VARCHAR(c.SCALE) || ')'
         ELSE '' END AS DATA_TYPE,
       CASE WHEN k.COLUMN_NAME IS NULL THEN 'NO' ELSE 'YES' END AS IS_KEY,
       c.COMMENTS
FROM SYS.TABLE_COLUMNS c
LEFT JOIN SYS.CONSTRAINTS k
  ON k.SCHEMA_NAME = c.SCHEMA_NAME AND k.TABLE_NAME = c.TABLE_NAME
 AND k.COLUMN_NAME = c.COLUMN_NAME AND k.IS_PRIMARY_KEY = 'TRUE'
WHERE c.SCHEMA_NAME = 'ERP'
  AND c.TABLE_NAME IN ('RECHNUNGSKOPF', 'RECHNUNGSPOS')
ORDER BY c.TABLE_NAME, c.POSITION;
```

### Properties

More columns **`Property: <key>`** (`Eigenschaft: <key>`) set free-text properties of the row's
element, such as `Property: gdpr` or `Eigenschaft: kostenstelle`: of the system, the
interface, the capability, the attribute group, or, in a matrix row without a group, the object. An empty cell
leaves the property as it is. Enter dates as text here (`2028-12-31`). On the systems sheet, a
`Property:` column of a well-known property (`Property: lifecycle`) is read like that property's
own column above.

### Values

<!-- import-guide: yes-no -->
| Kind | Write |
|---|---|
| Yes | `ja`, `yes`, `true`, `wahr`, `x`, `1` (Excel's `TRUE` too) |
| No | `nein`, `no`, `false`, `falsch`, `0`, `-` (or leave the cell empty) |

- **Lists** („Sites“, „Used by“, „Tags“, „Data“, „Maintained by“, „Attributes“, „Supported
  by“, and on the KPI and field sheets „Other names“, „Caveats“, „Example questions“ and „Code
  list“): items separated by `,`, `;`
  or a line break, such as `werk_a, werk_b`. A list cell only adds: the element keeps every item it
  has and gains the missing ones. An item that itself holds `,` or `;` goes in straight double
  quotes: `"Länge, Breite", Gewicht` is two items. The template writes such items that way; a
  double quote inside one is doubled (`""`).
- **References** (owner, sites, used by, source, target, middleware, data, maintained by, the
  system columns, the leading system and the consumers, parent, supported by) name an element by
  its ID or ID path, or by its name. They may name an element that a
  row of the same file creates: the import reads the systems first, then the Stammdaten, the
  interfaces, the capabilities, the KPIs, the fields and last the tables, so an interface can
  connect two new systems from the same workbook.
- **Known values** of „Category“, „Protocol“, „Format“ and „Trigger“ are listed on the „Guide“
  sheet; IDs and labels in German or English both work, capitals do not matter.

## 4. How rows find their element

- **By ID first.** A row with an ID changes the catalog element with that ID. An unknown ID
  creates a new element with exactly that ID. An ID of an element of another kind skips the row.
- **Then by name**, for a row without an ID: the name is compared without regard to capitals and
  extra spaces, among the catalog's elements. One element of the row's kind: the row changes it.
  None: a new element with a suggested ID. Several, or one of another kind: the row is skipped,
  so give it its ID. There is no fuzzy matching: `Mueller` and `Müller` are two names.
- **A name-matched row keeps the name.** Only a row with an ID changes an element's display name;
  the ID itself never changes (renaming an ID is the editor's rename, F2).
- **`local` elements are never matched.** A row whose name equals a department's local element
  creates a catalog element and leaves the local one to the review queue, where an Expert maps or
  promotes it ([review guide](../use/review-and-decide.md#promote-or-map-local-elements)). The preview says so on
  the row.
- **One row per element.** A second row for the same element (or the same group) is skipped.

## 5. Check the preview

1. **„Choose file“** and pick your `.xlsx`, `.xls`, `.ods` or `.csv`.
2. For a CSV file, **„Content“** shows what the file holds, recognised from its columns. When it
   says „Please choose“, pick „Systems“, „Interfaces“, „Master data“, „Capabilities“, „KPIs“,
   „Fields“ or „Tables“.
3. **„Check“.** The server reads every row against the head of the ref and shows the „Preview“.
   Nothing is written yet.
4. For a file with a tables sheet, **„System of the tables“** („System der Tabellen“) above the
   preview names the system or container of a schema list without a „System“ column: pick one
   of the catalog's systems and containers (a container after its system, such as the ERP's
   database `erp.db`), and the preview plans again with it. It fills every empty „System“ cell;
   a filled cell still counts. The first choice, from the file, names none. „Import“ and
   „Save as proposal“ send the same choice.

The preview:

- **„Sheets“**: one tab per content sheet with its number of rows. Notes name the sheets and
  columns that are not read, and rows whose name equals another element's.
- **The rows**, with „Row“ (as Excel numbers it, the header is row 1), „ID“, „Name“, „Action“,
  „Details“ and „include“. The actions: „New“ (the element is created, with its fields and
  properties), „Change“ (each changed field as old → new), „Unchanged“ (the row equals the
  catalog) and „Skipped“ (with the reason, naming the column). A skipped row never stops the
  others.
- **„Diagnostics“**: the findings the import would bring („new“) and remove („resolved“). „The
  findings do not change.“ when there are none.
- **The footer**: the number of changes, the ref and the commit the preview was planned on, such
  as „42 changes on main, at 3f2a91c“.

Untick „include“ on a row to leave it out: the preview plans again („Planning again …“), shows
the row as „Not included: you unticked it.“ and skips the rows that referenced it. To fix a
skipped row, correct the file, choose „Other file“, pick it again and „Check“.

Reasons a row is skipped, and what to do:

| Reason | Fix |
|---|---|
| A required value is missing | Fill „Name“ („Master data“ in the matrix), and „Source“ and „Target“ of a new interface |
| An ID is not valid | Letters, digits and `_`, starting with a letter or `_`; no DSL keyword |
| A value is not valid, or too long | Use a value the „Guide“ sheet lists, or a shorter text |
| A reference is unknown, ambiguous or of another kind | Use the element's ID; check the spelling of the name |
| A department or site does not exist yet | On the systems sheet, write its name (`Finanzen`, not `finanzen`) and the row creates it; elsewhere, name it on the systems sheet of the same file or declare it first |
| A capability's parent differs | The import never moves a capability; move it in the editor, or leave „Parent“ empty |
| A KPI belongs to another department | The import never moves a KPI; leave „Department“ empty or name its department |
| Another row describes the same element | Merge the two rows |
| Not exactly one L | One L per group row (the object's own-consumers row holds only Cs), and one in every new group |
| The leading system differs | The import never changes a group's leading system; change it in the editor or a form |
| The origin differs | The import never changes the origin of transaction data; change it in the editor |
| A field's group, type, key field or reference differs | The import never changes a field's structure (it only fills it); change it in the editor, or leave the cell empty |
| A schema's system or database differs | The import never moves a schema; leave „System“ and „Database“ empty on a row with the schema's „ID“, or name its own |
| A column's key or mapping differs | The import never takes a column out of the key or changes its mapping; change it in the editor, or leave the cell empty |
| Named groups and an implicit group | Give every row of the object a group, or none (C4V-MD-005) |
| Source, target or direction differ | The import never changes an existing interface's endpoints; change them in the editor |
| The change could not be planned | The details name the reason and the column; correct that cell |

## 6. What an import never does

- **It never deletes.** A row missing from the file leaves its element; a missing list item, a
  missing consumer and a missing maintaining department stay.
- **It never clears.** An empty cell leaves the value.
- **It never renames an ID**, and a name-matched row never changes the name.
- **It never changes a group's leading system**, the origin of transaction data, an existing field's
  group, type, key flag or reference (it only fills them), an interface's
  source, target or direction, a schema's system or database, or an existing column's key flag
  or mapping (it only fills them).
- **It never renames a physical name** of a schema, table or column.
- **It never moves a capability** or a KPI, never renames a KPI, and never removes usage or
  support.
- **It never maps a `local` element** to the catalog element it creates.
- **It never writes DSL text of its own.** Each row becomes the same targeted edits a form makes:
  a new declaration goes into the catalog file that already declares most elements of that kind,
  after the declaration of that kind with the next smaller ID (before the first one by ID when
  none is smaller, at the end of a file that has none of the kind), and the authors' formatting,
  comments and order stay.

Removing elements, list items or consumers, and changing a leader, an origin, an endpoint or a field's structure, stays
with the editor and the forms.

## 7. Import, or save as a proposal

The footer offers two ways, for every row that is included and not skipped. It is all or nothing:
the commit or the proposal holds every planned row, or none. On a `main` without a commit it
offers „Import“ alone ([Starting an empty install](#starting-an-empty-install)).

- **„Import“** („Übernehmen“) writes **one commit** to the ref, after the same „No new errors“
  check as every save. The commit's origin is the import, its message names the file and the
  number of changes, and the audit log records it. „Imported“ confirms it with the new commit.
- **„Save as proposal“** („Als Vorschlag speichern“) creates **one change proposal** to the ref,
  titled „Import from systeme.xlsx“ after your file, with the origin „Spreadsheet import“.
  „Proposal created“ names its number; „Open proposal“ shows it. An Expert reviews and merges it
  like any proposal ([review guide](../use/review-and-decide.md#proposals-from-a-spreadsheet-import)); use it when
  a colleague should look at the import before it lands.

Both buttons stay disabled, with the reason below them, when:

- **the import would bring new errors**: the „Diagnostics“ list names them. Fix the file, or
  untick the rows that cause them. There is no override, for any role;
- **the file changes nothing**: every row is „Unchanged“ or „Skipped“. Importing the same file
  twice is this case;
- **more than 500 changes**: one import writes at most 500, such as „612 changes; one import
  writes at most 500. Untick rows or split the file.“ The preview still shows every row and its
  reason, but no diagnostics and nothing to submit until you untick rows or split the file
  (section 8).

**When the ref moved meanwhile.** If someone saved on the ref after your preview, „Import“ does
not write what you did not see: a dialog says, for example, „main has changed“, with the number
of changes on the new commit. „Update“ shows the new preview, and you choose „Import“ again;
„Cancel“ keeps the old preview. „Save as proposal“ plans on the current head without asking: the
review sees the result.

**When the file cannot be read**, the dialog says why: not an `.xlsx`, `.xls`, `.ods` or `.csv`, a password, an
empty file, more than 1000 rows in a sheet, no known column in the first row, a file over the
size limit, or a workbook with more than 5 million cells (it is refused as a file that cannot be
read).

## 8. Large files

- **What counts.** A new element is one change, plus one per property it gets; a changed element
  is one change per changed field or property; a new attribute group is one change. A new
  physical table is one change with all its columns, a new schema one more. A department
  or site the systems sheet creates is one change, and so is each added „Used by“ or „Supported
  by“ entry. 250 new systems and 250 new interfaces fill one import; so do 100 new systems with
  four „Used by“ entries each.
- **Split by kind.** Import the systems first, then the interfaces and the Stammdaten in a second
  file: the second file's references find the systems the first one created.
- **Or untick rows**, import, then import the same file again: the rows already imported are now
  „Unchanged“, and the rest can follow.

## With an API token

The dialog uses four REST routes, which a script can call with an API token
([API tokens](../operate/running.md#api-tokens)): the template with the token of anyone who may
read the model, the preview and both submits with an Expert's or admin's. The file travels base64-encoded in the JSON
body; preview and submit send the same file again.

| Route | Does | Token scope |
|---|---|---|
| `GET /api/v1/refs/<ref>/import/template?format=xlsx&locale=en` (or `format=csv&content=interfaces&locale=en`; with `format=xlsx&starter=capabilities` the starter capability map instead) | The template, filled from any ref or commit, a snapshot included | read |
| `POST /api/v1/refs/<ref>/import/preview` | The preview | read |
| `POST /api/v1/refs/<ref>/import` | One commit, with the preview's commit and plan hash | commit |
| `POST /api/v1/refs/<ref>/import/proposals` | One proposal | propose |

The `<ref>` is `main` or a scenario (`scenario%2Fsoll-2027`) for the preview and both submits. A
token with the scopes read and propose can only propose.

For a filtered schema list without a „System“ column, the three `POST` bodies take `"system":
"element:erp.db"` beside `"file"`: the system or container that fills every empty „System“ cell
of the tables sheet ([Tables](#tables-physical-columns)); `"content": "tables"` names a CSV
file's content where its columns do not tell.

On a `main` without a commit ([Starting an empty install](#starting-an-empty-install)) the
preview's `baseCommit` is `null`, and the commit route takes `"expectedHead": null` for the first
commit. The proposal route answers `ref_not_found` there, as does every route for a scenario
that does not exist: a proposal needs a commit to stand on.

## On a local checkout

`c4visual import <file> [dir]` runs the same import on a workspace folder, for example your clone
of the company repository or a CI job's checkout ([the command line](expert-tools.md#4-the-command-line-in-ci)).
It reads the file as the server does, matches the rows against the folder's files and plans them
with the same rules: additive, at most 500 operations, no new errors.

```sh
c4visual import systeminventar.xlsx .            # the preview: each row, the files, new findings
c4visual import systeminventar.xlsx . --apply    # writes the planned files into the folder
c4visual import schnittstellen.csv . --content interfaces --json
```

- Without `--apply` it only prints the preview: each row as New, Change, Unchanged or Skipped
  with its changes and issues, the files the import would write and the findings it would add.
- `--apply` writes the files. Each file keeps the line endings it had. Nothing is committed:
  review the change with `git diff`, then commit and push it (or open a proposal by push,
  [Propose by push](expert-tools.md#propose-by-push)).
- `--apply` writes all files or none. It writes nothing when a file has changed since the
  preview was planned, when a file it would add exists already, or when a path breaks the app's
  path rules: a name Windows cannot check out, or one that differs from another only in upper and
  lower case (Windows and macOS keep only one of the two). The command then exits with 1 or 2
  and names the file.
- `--content systems|masterData|interfaces|capabilities|measures|fields|tables` sets what a CSV
  file contains, as the dialog's content choice does (`measures`: the Kennzahlenhandbuch,
  `fields`: the fields, `tables`: the physical columns); by default it comes from the columns.
  The command line has no system choice: give the tables sheet a „System“ column.
- There is no unticking of rows: remove a row from the file instead.
- `--json` prints the rows, sheets and notes as the server's preview has them, the planned
  `files`, the `introduced` and `resolved` findings and the `status`.
- Exit codes: `0` the preview or the written files (also when the file changes nothing), `1` the
  import is refused (a new error, more than 500 operations, or a path the app refuses; nothing is
  written), `2` the command could not run (an unknown option, or a file the import cannot read or
  refuses: missing, unreadable, no known columns, more than 1000 rows in a sheet, more than 5
  million cells, too large; with `--apply` also a file changed since the preview was planned, a
  file to add that exists already, a read-only file to change, or a failed write)
  ([the command reference](../reference/cli.md#c4visual-import)).

The command line has no sign-in: it writes the folder as you. The server's rules apply when the
change reaches it, by push or upload.

## Who may do what

| Action | Viewer | KeyUser | Expert, admin |
|---|:-:|:-:|:-:|
| Download the template (also through „Export catalog“, the KPI handbook and the table list) | ✓ | ✓ | ✓ |
| Preview | | | ✓ |
| Import the own department's local tools (systems and interfaces sheets), always as a proposal | | ✓ | |
| Import onto `main` or a scenario | | | ✓ |
| Save an import as a proposal | | | ✓ |
| Review and merge an import proposal | | | ✓ |

The server enforces these rules, whatever the view mode shows
([ADR-0032](../adr/0032-spreadsheet-import.md#who-imports-onto-which-refs)).
