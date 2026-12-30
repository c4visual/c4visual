# Routes

| Path | Page |
|---|---|
| `/` | identity bootstrap: ordinary roles → `/r/main/landscape` (`DEFAULT_REF`); roleless accounts → `/interviews` |
| `/login` | sign-in, no shell; search `returnTo`, `error` (OIDC failure), `method=local`, `signedOut` |
| `/oauth/consent` | MCP sign-in's consent page (ADR-0034), no shell; search `request` (the server's `encodeAuthorizationRequest`) or `error` (one of the contract's `OAUTH_REFUSALS`); needs a session, no role → the no-access page |
| `/r/$ref` | layout: validates the ref (`RefOrCommit`), requires a session, renders the shell; index → landscape |
| `/r/$ref/landscape` | company landscape; search `level` (`L0`–`L3`), `focus` (element key), `grouping` (`isa95` default, `department`, `site`), `parts` (L3), `collapsed` (`all`, `none` or group ids without `group:`, comma-separated; absent: the audience's default) |
| `/r/$ref/my-area` | Mein Bereich: one department as on the KeyUser design; search `department` (org key; default: the first of `Session.departments` the model has, else the model's first department) |
| `/r/$ref/process` | process list (pick a journey) |
| `/r/$ref/process/$id` | process journey; `$id` = the process's DSL path (`o2c` → `process:o2c`); search `changes` (the change overlay, and the Flow pane's change marks) and `system` (an element key, or `none`: the steps on that system, or on none, open highlighted, as a cell of "Prozesse × Systeme" links it) and `step` (a step id: the step it opens at, written with replace when a step is chosen; see [Linked processes](linked-processes.md)) |
| `/r/$ref/process/$id/edit` | the process editor (ProcessEdit designs); search `task` (BPMN element id: selected and scrolled to). Route id `/r/$ref/process/$id_/edit` (not nested in the journey) |
| `/r/$ref/masterdata/data-ownership` | Datenhoheitsmatrix (the sidebar's Stammdaten entry), tab Datenhoheit; search `q`, `leadingOnly`, `order`; `/r/$ref/masterdata/matrix` |
| `/r/$ref/masterdata/transaction-data` | Stammdaten, tab Bewegungsdaten: the transaction data ([stammdaten-fields-and-records.md](stammdaten-fields-and-records.md)); the tab and its palette entry in KeyUser and Expert mode only; `/r/$ref/masterdata/transactions` |
| `/r/$ref/masterdata/data-model` | Stammdaten, tab Datenmodell: „Diagramm \| Busmatrix“. Search `view` (`busMatrix`: the bus matrix under the coverage line, absent: the data model diagram, the default), `focus` (a record's key, `data:…`: its star; only with the diagram), `colorBy` (`leadingSystem`; only with the diagram); [stammdaten-fields-and-records.md](stammdaten-fields-and-records.md). The tab and its two palette entries („Datenmodell“, „Busmatrix“) in KeyUser and Expert mode only; the page itself, its star and the links „Im Datenmodell zeigen“ (KPI page, record page, Berichtswesen) in every mode; the shell fills the window only for the bus matrix (`fillsWindow`); the hyphen keeps it apart from every data id |
| `/r/$ref/masterdata/$id` | Stammdaten map of one object (`material` → `data:material`) plus its „Felder“ and the matrix; the id of transaction data (`rechnung` → `data:rechnung`) shows that record's page; every tab's segment holds a hyphen, so every data id has this page; `matrix` and `transactions`, the tabs' former segments, send to their tab (a guarded `navigate({ replace: true })` in an effect, not `<Navigate>`, which loops on re-render; the matrix's search kept) when no data has that id |
| `/r/$ref/instructions` | Anleitungen: the documents by process ([documents.md](documents.md)); search `department` (org key), `role` (role key), `list` (`tests`, `systems`), `q` |
| `/r/$ref/kpis` | Kennzahlen, tab Kennzahlen: the KPI catalogue ([kpis.md](kpis.md)); search `q` (text: id, name, alias), `department` (org key), `withoutData` (`true`) |
| `/r/$ref/kpis/reports` | Kennzahlen, tab Berichte: the report inventory; search `q`, `department` |
| `/r/$ref/kpis/origin` | Kennzahlen, tab Herkunft: the coverage report „Herkunft der Kennzahlen“ ([kpis.md](kpis.md)); search `q`, `department`, `report` (report key), `sourced` (`yes`, `no`); the tab shows on a ref with physical tables; the „Bis zur Quelle belegt“ tile opens it with `sourced=no`, the lineage diagram's grey card with `sourced=no` and, for a report, `report` |
| `/r/$ref/kpis/$key` | the page of one KPI or report by key (`measure:nettoumsatz`, `report:monatsbericht`; keys hold a colon, so the static tabs `reports` and `origin` win); another kind is not found. `/r/$ref/e/$key` of a KPI or report sends here |
| `/r/$ref/kpis/$key/lineage` | „Herkunft der Zahl(en)“, the lineage diagram of a KPI or report ([lineage-diagram.md](lineage-diagram.md)); route id `/r/$ref/kpis/$key_/lineage` (not nested in the KPI page); search `colorBy` (`system`), `untraced` (`expanded`); reached by „Herkunft als Diagramm“ on the KPI, report and table pages, in every mode |
| `/r/$ref/capabilities` | capability heatmap; search `colorBy` (`coverage`, `local`, `property` or `systemProperty` + `property`); the switch offers each property key of the capabilities and of their supporting systems (`supportingSystemProperties`), the latter with "(Systeme)" only on a key clash |
| `/r/$ref/e` | Architektur: the tabs "Überblick · Schnittstellen · Prozesse × Systeme", then the catalog tree of the Expert design beside the "Überblick" panel (the sidebar's Architektur entry) |
| `/r/$ref/e/interfaces` | Architektur, tab Schnittstellen: the interface catalogue; search `q` (text), `from`, `to` (element keys of systems), `department` (org key), `manual`, `findings`, `local` (`true`) |
| `/r/$ref/e/process-matrix` | Architektur, tab Prozesse × Systeme: the process × system matrix; search `department` (org key) |
| `/r/$ref/e/$key` | one element by key: the element panel as a page (marks Architektur); Experts see the catalog tree beside it; `#dependents` and, of a system or module, `#knowledge` lead to a section |
| `/r/$ref/e/knowledge/$source` | the pages of a knowledge source: its tree, beside it one page (`/$page` below it, a route that renders nothing itself); search `prepared` (`true`: the state nobody has decided on); of a dictionary its tables, one of them at `/tables/$table`; no system in the address ([knowledge-sources.md](knowledge-sources.md#the-pages-of-a-source)) |
| `/r/$ref/diagnostics` | diagnostics list; search `severity` (one severity), `department` (org key, or `all`: every department; in Key-User mode a missing one preselects the KeyUser's own department and writes it into the URL), `code` (one diagnostic code, the KPI tiles' link) |
| `/r/$ref/editor` | the DSL editor (Editor designs); search `file` (workspace path; default `c4visual.json`, else the first file), `line`, `column` (1-based, revealed), `endLine`, `endColumn` (1-based, exclusive: the range from `line`/`column` up to there is selected); history state `reveal` (`revealState`: a navigation that reveals counts it up, so the same URL reveals again after the cursor moved) and `revealLoad` (the page load of the click, `performance.timeOrigin`: Monaco takes the focus only for a reveal of this load, `isClickReveal`, so a reload or a pasted link does not steal it) |
| `/r/$ref/review` | "Prüfung", tab Vorschläge (Review design); search `status` (`open`, `closed`, `all`), `scope` (`mine`, `all`), `department` (org key), `origin` (`PROPOSAL_ORIGINS`: `ORIGINS` without `ref`), `target` (`main`, `scenario/*`); missing ones take the audience's defaults. Route id `/r/$ref/review/` (index), so the review page of one proposal can sit beside it |
| `/r/main/review/interviews` | Expert/admin invitation management, fixed main context; known-account invite/revoke and bounded explicit pagination. Other-ref deep links redirect here (keeping the invite params). Search `inviteDepartment` (org key), `inviteProcess` (process key): open the invite dialog filled in, once, then leave the address (`features/interviews/invite-link.ts`; the process alone fills its department on main). A stable address: the process page's „Interview zu diesem Prozess“ and the AI review report link here |
| `/r/$ref/review/local` | "Prüfung", tab Lokale Elemente (LocalElements design; see Prüfung); search `department` (org key) |
| `/r/$ref/review/proposals/$number` | the review page of proposal `#<number>` (Proposal designs; see Prüfung); `$number` is a decimal proposal number, anything else is not found |
| `/interviews` | authenticated My Interviews/history, AI-off readable; roleless minimal header, ordinary roles keep their workspace shell |
| `/interviews/$id` | own participant data notice, saved transcript and actual lifecycle/lease controls; terminal states mask content |
| `/interviews/$id/proposal` | canonical one-proposal scoped read/reply conversation, no architecture/file actions |
| `/account` | layout of the pages without a ref: requires a session like `/r/$ref`, renders the shell at the last ref opened (`RefFreeLayout`); index → API tokens |
| `/account/api-tokens` | the caller's own API tokens, every role (see Account) |
| `/account/notifications` | Konto · Benachrichtigungen: the caller's own mail switches (ADR-0036) |
| `/interviews/notifications` | the same page in the participant shell, for an account without a role (`/account` needs one) |
| `/admin` | layout of the Administration pages: the guard and `RefFreeLayout` of `/account`; index → role mappings |
| `/admin/ai-settings` | Administration · KI-Assistent: nonsecret AI policy, usage and data notice; admins only |
| `/admin/mirror` | Administration · Spiegelung: the push mirror's status and "Jetzt spiegeln"; admins only |
| `/admin/knowledge-container` | Administration · Wissens-Container: whether it is there, its jobs and the self-test; admins only |
| `/admin/work-instructions` | Administration · Arbeitsanweisungen: who is told about missing work instructions, for the company and per department; admins only (ADR-0050, [documents.md](documents.md)) |
| `/admin/mail` | Administration · E-Mail: whether notification mails are sent, the SMTP host and sender, "Testmail an mich senden"; admins only (ADR-0036) |
| `/admin/areas` | Administration · Funktionen: which areas the app shows, with the question before one is switched off, and the switches that are elsewhere ([areas.md](areas.md)); admins only (ADR-0055) |
| `/admin/role-mappings` | Administration · Rollen-Zuordnung: IdP group → role mappings, admins only (see Administration) |
| `/admin/role-assignments` | Administration · Direkte Rollen: roles given to one person directly, admins only |
| `/admin/local-accounts` | Administration · Lokale Konten: accounts for people without a company login, admins only (ADR-0038) |
| `/account/password` | Konto · Passwort ändern: a local account's own password with a company role |
| `/interviews/password` | The same own-password page in the identity-only participant shell; no role or interview grant required |
| `/admin/people` | Administration · Personen: one person's access for offboarding (`?user=`), admins only |

A route's `validateSearch` returns every key it knows, `undefined` when the value is invalid (a
zod object with `.optional().catch(undefined)` per key, as `kpis-search.ts`): the router lays the
validated search over the raw one, so a key left out keeps its raw value
(`test/capabilities.test.tsx`, `test/lineage-demo.test.tsx` open such URLs).

The sidebar and the palette list `NAV_ENTRIES` (`components/shell/navigation.ts`): the six entries
of the designs (Landschaft, Mein Bereich, Prozesse, Stammdaten, Fähigkeiten, Architektur) with
„Anleitungen“ after Prozesse and
„Kennzahlen“ between Stammdaten and Fähigkeiten (its tab „Berichte“,
`KPI_TABS`, follows it in the palette as Architektur's tables follow theirs; Stammdaten's tabs
„Bewegungsdaten“ and „Datenmodell“ and the Datenmodell's „Busmatrix“ (an entry with a `search`), `MASTER_DATA_TABS`, follow Stammdaten in the modes their `audiences` name), the
Editor (palette: "Editor öffnen"), then Diagnosen and, last and for every role, Prüfung
(clipboard-with-check icon; in the sidebar, not the palette, with the count badge of the
proposal activity, see Prüfung). An entry with an `audience` shows only in that
mode (`navEntriesFor`: the Editor in Expert mode). An entry is active while a matched route id
starts with its `section`; a document's page belongs to „Anleitungen“ (`isActiveEntry`). The two tables of Architektur (`ARCHITECTURE_TABLES`: "Schnittstellen",
"Prozesse × Systeme") are tabs of that page, so the sidebar has no entry for them; the
palette lists them after the Architektur entry ("Katalog"), with the table icon, each in its
`audiences` and, with `roles`, only for those roles („Kommentare“: Experts and admins, #425). The pages of the Administration are one list, `ADMIN_PAGES`: its tabs and the palette's group „Administration“ both read it, and
`test/admin-pages.test.ts` holds that every route below `/admin/` is in it. From 780px the
sidebar is wide or the 64px icon rail of the Editor designs (names as `aria-label` and tooltip) as
the user set it, on every page alike (following the Editor designs' rail):
one setting per browser, `c4v.navigation` (`collapsed` / `expanded`, default expanded,
`preferences/navigation.ts`), read in `NavigationCollapseProvider`'s first render
(`components/shell/navigation-collapse.tsx`), so a page opens at its width without a jump. It is
toggled by the 32px icon button at the sidebar's foot (lucide `panel-left-close` /
`panel-left-open`, "Menü einklappen" / "Menü ausklappen" as `aria-label` and tooltip; sticky at
the window's bottom edge on a long page; the same element in both states, so the focus stays on
it), by Ctrl+B / ⌘ B (`isNavigationShortcut`) except where `keepsOwnKeys` (text fields, editable
text, Monaco, the BPMN modeler), and by the palette's "Menü ein-/ausklappen" (group
"Hauptnavigation", hint `shell.nav.shortcut`/`shortcutMac`). No page changes the width on its own;
routes in `EDITOR_PADDING_SECTIONS` (the editor, the process editor's `PROCESS_EDIT_SECTION`) keep
only the designs' 24px page padding. Tests: `navigation-collapse.test.tsx`, the editors'
own rail tests, `e2e/views.spec.ts` for the real widths.
Below 780px every ref page uses the compact navigation (the collapse setting, its button, key and palette entry do not apply
there): the sidebar/rail is closed initially, and a top-bar Menu button
opens the navigation in a modal sheet: the wide sidebar's labelled entries (220px,
`Sidebar` without `rail`), not the 64px icons, since a touch screen shows no tooltip. The sheet
uses the shared Dialog focus trap and overlay, has a fixed close button and a separately
scrolling navigation. Links close it,
Escape returns to the opener, a route change closes it, and Ctrl/Cmd+K hands focus to the existing
palette. Resizing to desktop closes it and focuses the current navigation entry (the first link
if the route has none); another dialog's focus is respected. The existing top-bar controls stay
in place; narrow content has the documented 16px gutter. `useNarrowNavigation` uses a live
`matchMedia("(max-width: 779px)")` store, with desktop fallback when unavailable. Texts:
`shell.nav.open` and `shell.nav.close` in de/en. Focus moves into the sheet when it opens and back to the Menu button when it closes.

The existing horizontal table scrollers are positioned (`relative`), including proposal/admin/
account/diagnostic/import/interview tables: their absolutely positioned `sr-only` text remains
inside the scroller rather than widening the document. The matrix already has this rule. Do not add nested overflow wrappers to fix it. `narrow-navigation.test.tsx` covers
de/en, navigation, Escape, resize, history-style changes, palette handover and missing-matchMedia;
`e2e/narrow-navigation.spec.ts` checks real 390px/720px reflow, document width and keyboard focus,
with actual screenshot attachments. Physical layout is proved in CI, not inferred from jsdom. The read-only CI
company has no proposals, so the browser's review-table check intercepts only GET of the exact
proposal-list path with a schema-validated row from `test/proposal-data.ts`. Its pure factories
are re-exported by the component fixture module; browser checks never import component helpers
or mutate the shared server. Identity, model, activity, all other routes and physical assertions
remain real; this is table-layout evidence, not a proposal-workflow test. The existing process-editor
first-fit cases retain real pool/lane/start/zoom/overflow checks and desktop rail bounds (with the
menu collapsed); their
phone cases check the same menu/sheet (labelled entries) and Escape focus, replacing the superseded
permanent-rail-at-every-width expectation. Actual four failures and their screenshots are
retained with the correction; no product runtime or geometry/deadline change follows from it. The six
named PNGs use `TestInfo.outputPath`; a failed CI run keeps them in the one optional
`review-screenshots` artifact (see "Review screenshots in CI" in [e2e.md](e2e.md)).

The top bar's search field shows its keyboard hint as `shell.search.shortcut` ("Strg K" /
"Ctrl K"), or `shell.search.shortcutMac` ("⌘ K") when `browserIsApple()` (`lib/platform.ts`:
`navigator.userAgentData.platform`, else `navigator.platform`; macOS, iPadOS, iOS). The
palette opens with Ctrl+K and ⌘K on every platform. Its placeholder is the Main design's
"Suchen: System, Prozess, Stammdaten …" again since the palette finds elements. `TopBar` is a size container (`@container`):
with less than 900px for its controls (740px in a 1024px window beside the sidebar) the search
field is its 40px icon alone (`@max-[900px]:` in `search-button.tsx`; the text `sr-only`, still
the button's name; the hint hidden), so mode, language, theme and avatar stay on the first row.
jsdom applies no CSS: measured in a browser at 1024/1180/1220/1280/1440px.

On the editor page the palette has a group "Editor" after "Elemente" with "Datei öffnen" (file
search icon), its hint the key `editor.quickOpen.shortcut` ("Strg P" / "Ctrl P") or
`shortcutMac` ("⌘ P") by `browserIsApple()`; it opens the same file search as the key (like the Administration entries). The
page registers it with `usePaletteOpenFile` (`command-palette-context.tsx`) while its working
copy is loaded and removes it on unmount, so no other page lists it.

The very first group is „Seite“ (`NamedPagesGroup` in `components/shell/page-command.tsx`, #813), only while the search
is exactly the name of a page the person may open, in any case: its title in the palette, its name in the sidebar, its
tab or its heading. The entry then leaves its own group. Two pages with one name („Reports“ in English) both stand there.

Below it the group "Elemente" (`ElementCommandGroup`, Main design) lists
all kinds of the compiled model at the current ref: company, legal entities, sites,
departments, roles, actors, systems and modules, interfaces, transaction/master data and attribute
groups, capabilities, processes, zones and assets, KPIs, reports and fields. Containers/components appear only in Expert
mode (presentation, never permission). A KPI or report opens its page under Kennzahlen (target
`kpi`, the Kennzahlen icon), a field its element page; aliases (`aliases`, spec 1.1) are
keywords after the name, searched as the name. Entries come from `paletteElements`, sorted by name,
using the existing routes and `shell.palette.elementHints.*` hints: "IT-System", "Modul im <System>", "Prozess · <Abteilung>",
"Stammdaten · <n> Gruppen", "Fähigkeit" or "Fähigkeit in <Fähigkeit>", plus shared
`enums:elementKind` labels with department, parent or interface endpoints where applicable.
Schemas, tables and columns (spec 1.2) are listed in Expert mode only, as
containers and components, because their names are physical names; they open their
element page (a table's is its table page). Hints: „Schema · <System>“,
„Tabelle · <System> / <Schema>“ (the Datenquellen list's „System / Schema“), „Spalte in
<Tabelle>“. A column's qualified name „TABELLE.SPALTE“ (`qualifiedName`) is a
keyword, so `RECHNUNGSKOPF.RECHNUNG_NR` finds it; a search that is an entry's whole DSL path
(`erp_report`) ranks it as a name match (rank 0), above the tables and columns under it.
The group matches the search from cmdk's `useCommandState`. `rankPaletteElements` decides the matches: every word of the search
in the name, a part/group's qualified parent name ("ERP · …") or the DSL path (not the key: "data" or "process" would
list a whole kind); a name that starts with the search first, then one with a word that does.
Not cmdk's fuzzy match, which let nearly every element match a word such as "diagnosen" and take
the highlight from the view it means. cmdk orders the entries inside a group by its own score,
but never the groups: cmdk 1.1.1 looks a group up by its `data-value`, which holds the heading,
not the id it sorts by, so the groups stay in DOM order ("Elemente" first) and Enter takes the
first entry shown. Nothing while the search is empty (the palette opens with its pages and actions) or while
the model loads or fails. A process opens its journey, a Stammdaten object or attribute group its
object's map, the others their element page; the icon is the one of that navigation entry (Prozesse, Stammdaten,
Architektur). An entry's cmdk value is `<name> <key>`, so cmdk's score mostly agrees with
`rankPaletteElements`' order (a heuristic, not a guarantee).

Full-text keywords: `PaletteElement.fullText` holds an element's description, vendor
(systems, assets), category (systems, processes: the DSL value and its `enums:` label), tags and
property values, in that order; not property keys ("lifecycle" would list nearly every system)
and not hint labels. Bounds (`FULL_TEXT_LIMITS`): a description up to 1000 characters, every
other value up to 200, 2000 per element; words past a bound are not found. Matching is the same
as above (whitespace words, `toLowerCase` only, literal substrings, words across fields), and a
match that needs the full text is rank 3, below every name/path match, each rank in name, then
key order. These render in their own group "Weitere Elemente" / "More elements", after "Sprache" in the
palette, in the same rows and hints, so they never take the highlight from a
view, an action or a name match. Their cmdk value starts with a private-use mark and their
position; the palette's `filter` (`paletteFilter`) gives them a tiny score in that order instead
of cmdk's fuzzy one (cmdk would hide a match its own score puts at 0 and say "Keine Treffer").

After them, last, „In Anleitungen“ (`features/documents/document-command.tsx`): what the server finds in the texts of
documents ([documents.md](documents.md)). While it searches, a palette without any other match says so.

Diagnostic search aliases (`features/diagnostics/diagnostic-command.tsx`): while the
search has text, "Ansichten" lists "Medienbrüche" / "Manual handovers" (C4V-PR-003) and
"Schatten-IT" / "Shadow IT" (C4V-LOC-001) after "Diagnosen", with its icon and a hint
("Diagnosen zu …"); each opens `/r/$ref/diagnostics?code=` at the current ref, where the list
keeps its own rules (Key-User department preselection, the code chip). cmdk scores their value
`view:diagnostics:<code>` (the code finds them), the title and the words of
`shell.palette.diagnosticAliases.<id>.keywords` (both languages' terms), not the hint, so
"diagnosen" keeps the highlight on "Diagnosen".

*Following the existing mode/route conventions:* use the existing
palette rows and generic element pages for the new kinds; attribute groups open their parent's
map and technical parts stay in Expert mode. A vendor is a field of systems/assets, not a model
element kind.

*Following the KPI tiles' wording and the palette's existing rows:*
full-text matches reuse the element rows in a trailing group with a plain heading ("Weitere
Elemente"), not a new row look and not a "matched in …" label; the aliases reuse the KPI tiles'
terms (`landscape.kpi.medienbrueche` "Manual handovers" in English) and the tiles' codes; they
show only while the search has text, so the palette opens exactly as on the Main design.

`$ref` is a ref name or a commit id; the
router URL-encodes it (`/r/scenario%2Ferp-2027/landscape`). Unknown paths and invalid refs render
the not-found page. Link with typed routes: `<Link to="/r/$ref/landscape" params={{ ref }}>`;
switch the ref of the current page with `useRefNavigation()`.
