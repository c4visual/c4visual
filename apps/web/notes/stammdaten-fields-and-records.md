# Stammdaten: fields, Bewegungsdaten and record pages

*What the screens show is in [views.md](../../../docs/product/views.md#kennzahlen-und-daten) ("The Stammdaten tabs and record pages").*

`src/features/masterdata/`:

- `master-data-tabs.tsx`: the segmented control „Datenhoheit | Bewegungsdaten | Datenmodell“
  (`MasterDataTabs`, `masterDataTabsFor(audience)`), each tab its route
  (`MASTER_DATA_TAB_ROUTES`: `/r/$ref/masterdata/data-ownership`,
  `/r/$ref/masterdata/transaction-data`, `/r/$ref/masterdata/data-model`; each segment holds a
  hyphen, which no DSL id does, so no tab shadows a data id); `formerTabSegment` maps the
  former segments `matrix` and `transactions` to their tab, and `master-data-page.tsx` sends such
  an address there when no data has that id (a guarded `navigate({ replace: true })` in an effect, never `<Navigate>`, which looped on re-render; the matrix's search kept); a mode with one tab (Management) renders none. The palette's
  entries after Stammdaten are `MASTER_DATA_TABS` of `components/shell/navigation.ts`, filtered by
  `audiences` in `command-palette.tsx`.
- `data-model-page.tsx`: the tab Datenmodell, `deriveBusMatrix` and
  `deriveDataCoverage` over one `semanticModel` on the main thread. The panel „Busmatrix“
  reuses the Datenhoheitsmatrix's scroller, table, head and frozen-column classes (exported from
  `matrix-table.tsx` as `matrixScroller`, `MATRIX_TABLE`, `MATRIX_THEAD`, `MATRIX_CORNER`,
  `MATRIX_HEAD_COLUMN`, `MATRIX_ROW_HEAD`, `markScrolled`) and fills the window and its width
  ([matrices-fit-the-window.md](matrices-fit-the-window.md)); the longer
  list goes down without a switch (`busMatrixRows`). With a row per record: rows
  `tr[data-record=<key>]`, cells `td[data-column=<column>]`, the roles as text `[data-roles]` with
  one `[data-role]` each (one tone; „über den Kopf …“ as `title` and `sr-only`); a row heading is
  the name and, in Expert mode, the id (the fields and the source link are on the record page; the
  export adds the two counts, `withFieldCounts`); the coverage line `[data-coverage-line]` in the
  panel's `hint`. Its segment holds a hyphen, so it never shadows a data id.
  Texts: `explore.dataModel.*`, `shell.palette.viewHints.dataModel`; the heads are
  `views.table.busMatrix|coverage.column.*`. Tests: `test/data-model.test.tsx`.
- `data-model-diagram.tsx` (the words in
  [views.md](../../../docs/product/views.md#the-data-model-diagram)): „Diagramm“, the
  default of „Diagramm | Busmatrix“ (`DataModelViewSwitch` in `data-model-links.tsx`, the existing
  segmented control in the page header's actions, as Objekt | Matrix; `data-model-page.tsx`
  dispatches on `?view=busMatrix`, `data-model-search.ts` parses `view`, `focus`, `colorBy`,
  each invalid one kept as `undefined` so the router's merge cannot bring the raw value back). The
  view `dataModel` of `packages/views` through `useViewGraph` (the worker lays the star out
  centred), in a `DiagramPanel` (`READABLE_ZOOM` as the landscape; region
  `explore.dataModel.diagram`), inside `ColourProfileProvider` and `PresentationFrame`:
  - **Clicks:** a record card (`starTargets`: every `transactionData` node but the star's centre,
    also ViewCanvas's `openable`, so it shows the open button) navigates to its star
    (`?focus=<key>`, `colorBy` kept); anything else selects and shows `ElementPanel` as the side
    sheet (the selection belongs to the star it was chosen in). Enter or a double click: a record
    its star, a KPI its page, a Stammdaten object its map.
  - **Star:** the page header's title is the record's name, the trail „Datenmodell › <name>“
    (`DataModelTrail`, the landscape's breadcrumb look, `explore.dataModel.breadcrumb`); the
    overview link and Back return. Empty model: `explore.dataModel.empty`.
  - **„Einfärben nach“** (`DataModelColorControl`: Standard | `views.dataModel.colorBy.leadingSystem`,
    the landscape's select; `dataModelColoring`: no `colorBy` is Führendes System, the start
    colouring, `colorBy=standard` none, kept by a star and the trail; in „Standard“ a card
    takes its system's kind's colour, the legend lists the kinds present) and, while colouring, `ColourProfileSelect` of
    `landscape/answer-controls.tsx` (the landscape's „Farbprofil“, now shared). Administration ·
    Farben lists the data model's systems as a property of its own (`colourProperties` adds
    `DATA_MODEL_COLOR_PROPERTY` with `dataModelColorValues`, heading `admin.colours.dataModel`).
  - **„Präsentieren“** (`PresentButton`), **„Exportieren“** (`GraphExportMenu`, file name
    `explore.dataModel.diagramFileName`).
  - **The shell** fills the window only for the bus matrix (`fillsWindow` in
    `components/shell/navigation.ts`): the diagram is a canvas on the scrolling page.
  - **Links „Im Datenmodell zeigen“** (`DataModelLink`, `[data-data-model-link]`, every mode, so
    Management reaches the diagram): the KPI page's header (`measureRecord`: the KPI's
    own record, else a formula's first record by key; none without data), a record page's header
    (its star), both as header buttons with Stammdaten's icon (`button`), and the
    Berichtswesen block on Architektur's Überblick (the overview, a text link).
  - **Palette:** `MASTER_DATA_TABS` lists „Datenmodell“ (the diagram) and „Busmatrix“ (an entry
    with `search: { view: "busMatrix" }`).
  - Tests: `test/data-model-diagram.test.tsx` (search, default, star and trail, side sheet,
    colouring in English, Präsentieren with „Alles einpassen“, palette, the three links, Farben);
    `test/data-model.test.tsx` checks the bus matrix at `?view=busMatrix` and no hard-coded strings
    on the overview and a star; E2E `e2e/demo/diagram-data-model.spec.ts` (the demo company at
    1920×1080) and the guide screenshot `data-model` (`e2e/guides/guide-screenshots.spec.ts`).
- `transactions.ts` (no React): `transactionRows(model, semantic, compareNames)`, one row per
  transaction data from the business model's facts (`semanticModel`: origin, measures, writers) and the
  declaration (grain, header, lines, snapshot, the own field count). `transactions-page.tsx`
  renders them (`useTransactionRows`, on the main thread: no layout), rows
  `tr[data-transaction=<key>]`.
- `record-page.tsx`: a record's page. `master-data-page.tsx` returns it when the `$id` of
  `/r/$ref/masterdata/$id` names transaction data (one route for both: `data:` ids are unique); no tab shadows a data id (above);
  facts `[data-fact=origin|grain|header|lines|measures|snapshot|caveats]` (`Fact` / `Lines` of
  `kpis/kpi-page.tsx`), `recordFindings` (the record and its fields), its „Felder“.
- `fields-panel.tsx`: `ObjectFields` (one `section[data-group=<key>]` per group of
  `deriveFieldList`; `""` for the fields beside groups) and `RecordFields`, both with
  `FieldTable` (rows `tr[data-field=<key>]`, Werte a `<details data-values>`), `DataLink` (a
  `data:` key to its page). The object page renders `ObjectFields` outside the map's `flow`
  condition, so tests find it without the ELK layout (still `viewsSettled` at the end).
  „Gespeichert in“: `useStoredIn` derives `deriveStoredIn`
  once per object or record over `semanticModel(model)`, only while the ref declares a physical
  table (else `undefined`, and the tables keep the columns); `StoredInLines` renders a cell
  `td[data-stored-in]` with one `li[data-system]` per system: the system linked to its element
  page, then each column as „TABELLE.SPALTE“ linked to its table's page (table and column as text
  nodes of their own, so they stay names of the model); Key-User and Management mode only the systems. The
  table is `table-fixed` with `SHARES` per mode and column set (the Expert set with the column is
  the designs), `min-w-[960px]` (Expert) or `min-w-[760px]`; the DSL path wraps through `DotBreaks`,
  the source through `SourceLink`'s `wrap` (`PathBreaks`, both in `views/ui/breaks.tsx`).
- `attributes-to-fields-dialog.tsx`: „Attribute in Felder umwandeln“, one `attributesToFields`
  through `useEditPreview` / `useEditSubmit` in the frame of the review dialogs
  (`proposals/review-submit.tsx`, `Gate` and `Findings` of `promote-local-dialog.tsx`). The button
  shows for Expert mode, a role that commits (`ROUTES.commitEdits.role`) and a writable ref
  (`editSubmitModes`).

- The „Felder“ sections end with „Feld vorschlagen“ / „Feld beschreiben“ (`FieldEntries`,
  `p[data-field-entries]`) where `useFieldEntry` finds a department of the data
  (`holderDepartments`) whose Mein Bereich panel the viewer gets (`editPanelAccess`): links to
  `/r/$ref/my-area?department=…&data=<key>` (`&describe=true`), see below.

Elsewhere: `element/element-links.tsx` (a record's and a field's element page link to the record's
page, not in Management mode; a master-data field's to the object's map). Texts:
`explore.masterData.tabs|fields|convert.*`, `explore.transactions.*`,
`shell.palette.viewHints.transactions`, `explore.element.links.transactionData`; the field table's
heads are `views.table.fields.column.*`.

Tests: `test/data-sources-demo.test.tsx` (on the demo company: Nettowert in RECHNUNGSPOS.NETTO
and FACT_SALES.NET_AMOUNT with the links, Kundenstamm's leading CRM first, Management's systems);
`test/masterdata-fields.test.tsx` (the tabs and the palette in KeyUser and Management
mode, the pages of data ids `matrix` and `transactions` beside the tabs and the former tab
addresses' redirect, the rows against `semanticModel`, the tab's cells in de and en with the Expert columns, a line's and a
header's and a snapshot's page, the object page's fields with the code list and the attributes,
the convert dialog's preview and commit, English, the element link, no hard-coded strings).

## Mein Bereich: the fields in „Unsere Daten“ and „Feld vorschlagen / beschreiben“

ADR-0041. The card „Felder unserer Daten“ is part of „Unsere Daten“ (`OurDataPanel` of `my-area-page.tsx`, the Stammdaten table, the groups' `HolderItem`s, then the
records'), and its links open the form at the top of the rail
([guided-edits-the-plumbing.md](guided-edits-the-plumbing.md)). What the words leave open is in
[views.md](../../../docs/product/views.md#kennzahlen-und-daten) ("The field forms on Mein Bereich").

- `edit/forms/data-fields.ts` (pure): `holderDepartments` (a catalog holder's departments by
  `fieldHolderDepartments` of `@c4visual/model`, the rule the server's check uses; a `local`
  holder's declaring department), `departmentFieldHolders` (the department's groups, then its
  records, each by name, with their `deriveFieldList` rows and the read-only leading system or
  origin), `newFieldOperations` (one `addField`), `describeFieldOperations` (one `setElementField`
  per attribute of `DESCRIBED_ATTRIBUTES` whose text the user changed and that then differs from
  the field, with the attribute so the form places a refusal; an untouched text sends nothing),
  `valuesOf` / `valuesText` (the Werte textarea, `<code> = <label>` per line) and `roundTrips`:
  a stored list the textareas cannot show unchanged (a code with `=`, an empty label, an alias or
  caveat with a line break, a space at its end or twice) is read-only in the form with
  `edit.forms.field.notEditable` and never becomes an operation (the DSL keeps such strings as
  written; IT changes them in the editor). The building of the holders reads the model's groups
  once (`groupsByObject`), not once per object.
- `edit/forms/data-field-form.tsx` (`DATA_FIELD_FORM`, the panel's last segment): Daten, the choice
  new / describe, `NewField` or `DescribeField` (keyed by the holder, so another holder starts
  afresh) and `ItFacts` (`[data-it-facts]`, `dt`/`dd` with `data-fact=type|key|references|leading`):
  no control for type, key, references or the leading system. `DescribeField` keeps the field it
  filled its texts from (`seed`) and compares with that, so a newer model while it is open is no
  input. `TextField` and `TextArea` are the
  KPI form's (`measure-form.tsx`).
- The panel's `EditPanelOpen.dataField` (`DataFieldStart`: `holder?`, `describe`) reaches the form
  as `EditFormProps.dataField`, as a finding does. `my-area-page.tsx` `DataFieldsPanel` (rows
  `li[data-holder=<key>]`) opens it through the page's request, and `?data=<key>&describe=true`
  (`MyAreaSearch`) opens it once as the page opens.
- Texts: `explore.myArea.fields.*`, `edit.forms.field.*`, `explore.masterData.fields.propose|describe`;
  the summaries `edit.summary.addField|setElementField_*`. Tests:
  `test/edit-data-fields.test.tsx` (the holders of the example, the pure operations, the card for a
  viewer in de and en, a new field and a described one to one proposal each with the form's
  controls and the IT facts, the record and object pages' entries and `?data`, English, no
  hard-coded strings) and `test/edit-form-states.test.tsx` (a newer model is no input; a list
  that does not read back is read-only).
