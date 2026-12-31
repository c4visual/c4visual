# Prüfung: the proposal list

`/r/$ref/review` (`features/proposals/proposal-list-page.tsx`, Review design, docs/design/README.md
"Prüfung"): page header ("Prüfung", the secondary "Hochladen" where offered), then the
Vorschläge panel. Proposals are not per ref (ADR-0023): `$ref` keeps the views' ref and names the
departments (the ref's model; a key the model lacks shows as its DSL path). Texts: the
`proposals` section of `ui.json` (status chips, origin labels, list, page, nav); times from the
shared `time` section.

- **Data:** `proposalListQuery(filters, viewer)` (TanStack `infiniteQueryOptions` under
  `PROPOSALS_QUERY_KEY` = `["proposals"]`; invalidate it after a proposal changes) on
  `GET /api/v1/proposals`, pages of `PROPOSAL_PAGE_SIZE` (50), most recently updated first
  (`sort=updated`, the design's "zuletzt geändert zuerst"); "Weitere laden" fetches the next
  page. Each answer carries the `totals` per status of every filter but the status: the counts.
- **Filters** (`proposal-list-search.ts`): the URL's `status`, `scope`, `department`, `origin`,
  `target`, `contents` (only documents, shown in every mode) (`parseProposalListSearch` drops invalid values, also `?origin=ref`:
  `PROPOSAL_ORIGINS`); `listFilters` fills in the audience's defaults (`listDefaults`): Expert the open proposals of everyone; Key-User "Meine
  und <Abteilungen>" (scope `mine`: own proposals and those changing the session's departments),
  open and closed; Management (viewers) everyone's, open and closed. A filter set to its default
  leaves the URL. `listQuery` turns the filters into one API query: scope `mine` is `createdBy`
  widened by `orDepartment` (the session's departments), so the server answers it, and counts it,
  in one request; a department filter, also one outside the viewer's scope, narrows it further.
  `listedProposals` joins the pages in the server's order, each proposal once, with the latest
  page's `totals`; `statusTotal` counts what the status filter keeps.
- **Controls per mode:** Expert: status "Offen · n | Geschlossen · n" (segmented, the totals;
  the names alone while loading), Abteilung, Herkunft and Ziel selects. Key-User: "Meine und
  Vertrieb" | "Alle" (segmented) and the status select ("Offen und geschlossen", "Offen",
  "Geschlossen"). Management: the status and Abteilung selects. Every filter of the URL applies
  in every mode, and a filter the URL sets shows its control also in a mode that hides it (a link
  shared from Expert mode), so it can be seen and cleared.
- **Columns:** the unread dot (header "Ungelesen" for screen readers only; see the activity
  below), Nr., Vorschlag (title, its line in `text-3`, then Expert adds `proposal/<n> · <head>`
  in Plex Mono), Von
  ("Sie" for the viewer's own; display name, else the user id), Abteilungen (names, plus
  "Katalog" when it changes `catalog/`; not in Key-User mode's scope `mine`), Herkunft
  (`ORIGIN_LABELS`, keyed by `ORIGINS`), Ziel (Expert, Plex Mono), Aktualisiert (`relativeTime` of
  `lib/relative-time.ts`, the app's one "how long ago":
  "vor 20 Min.", "vor 2 Std.", "heute 09:12", "gestern", "vor 2 Tagen", "3. Nov."; the full date
  as `title`), the comment count, Status (`statusChip`: "in Prüfung", "Rückfrage" in 600 while
  `reviewState` is `changes_requested`, "übernommen" OK, "abgelehnt" and "zurückgezogen"
  neutral; "veraltet" for a stale open proposal, "Konflikt" for an open one whose merge would
  conflict, `conflict`; while the server still checks a row (`conflictPending`) the page asks again, less and less often,
  `whileConflictPending`). Footer: the total ("5 offene Vorschläge ·
  zuletzt geändert zuerst", "geschlossene" for Geschlossen, plain for both), the legend
  ("● ungelesen · veraltet: das Ziel hat sich bewegt · Konflikt: die Übernahme hätte Konflikte").
- **A row's line** (`proposal-line.ts`, texts `proposals.line.*`): from the list item's own
  fields (`ProposalListItem`: `changeSummary`, `conflict`, `changesRequest`, `closedBy`,
  `closeReason`), never a detail read (it marks the proposal read) or a thread read. Expert and
  Management mode: what it changes (`changesLine`: its first summaries joined by "; ", plus
  "und 3 weitere Änderungen"; an operation's by `summaryText`, a line of the model diff by
  `diffSummaryText`; elements by name in every mode, as the design's rows read). Key-User mode
  (`keyUserLine`): "Rückfrage von <Name> ·
  <Zeit>" while one is open ("Rückfrage der IT" at `updatedAt` when its Rückfrage was deleted),
  "übernommen · Stand <target>", "abgelehnt: „<reason>“" (redacted: "abgelehnt, die Begründung
  ist geschwärzt"), "zurückgezogen von <Name>" ("von Ihnen zurückgezogen"), else what it changes.
  A proposal with a commit of files (upload, editor, process editor `bpmn`, git push, scenario)
  carries lines of the model diff from its base to its head instead of operation summaries
  (`DiffSummary`; texts `edit.diffSummary.*`, worded as the operation summaries):
  "Schnittstelle „CRM → ERP“ hinzufügen; Prozess „Order-to-Cash“ ändern", a changed process
  step by step ("Schritt „Bonität prüfen“ in Order-to-Cash hinzufügen; Schritt „Auftrag prüfen“
  aus Order-to-Cash entfernen"; "… in „<Name>“ umbenennen"), and a value scale that differs
  after the elements (a line with a `property` instead of an element: "Werteskala
  „criticality“ hinzufügen / ändern / entfernen", "Change the value scale “criticality”";
  following the review's word "Werteskala" for a scale's block, and
  the operation summaries, which quote a property key: "Eigenschaft „lifecycle“ von … auf …
  setzen"). The names are the line's own (the
  proposal's side), the kind is the `enums:elementKind` label (`kindKeyword`); English puts the
  kind in brackets ("Add “CRM → ERP” (Interface)"), because the labels are capitalised.: the Review
  design draws these rows in free prose ("Neue Schnittstelle CRM → ERP", "Neue Aufgabe „Bonität
  prüfen“; eine Aufgabe entfernt, eine umbenannt"), and the rows beside them read operation
  summaries, so the diff lines say the same things in that wording. No line: its files change no
  element and no value scale (comments, a drawing's layout), its last commit of files predates
  change summaries, or the server could not store the
  summary of its head (it then sends none, never an older head's).
- **Links:** every title, open or closed, opens the review page at the current ref
  (`/r/$ref/review/proposals/<n>`).
- **Empty:** "Keine offenen Vorschläge" (or closed, or none at all), how proposals come about,
  and, when the list is filtered beyond the defaults, the neutral note with "Filter
  zurücksetzen" (back to the defaults).
- **Ref switcher:** a proposal ref with `RefInfo.proposal` reads `#<n> · <title>` (trigger and
  popover row, the title truncated); an unregistered proposal branch keeps its name and kind.

**One Word import** (`?import=<id>`, #564). The defaults are then all proposals, open and closed, of everyone
(`listDefaults`), and the page holds up to 100, so that all of an import can be marked. `import-merge.tsx` offers a mark on every
item with `documentsOnly` in Expert mode, asks once, and sends the marked ones until none is `waiting`. The origin reads
„Word-Import“ (`originLabel`); the filter and the audit log know only `import`, „Import“. A mark keeps the head the list showed
then (#1046): one that has moved on is not taken along, the bar and the question name it, and it can be marked anew as long as it holds nothing but documents.
Without a mark left the question closes for good. The marks stay while the page of the browser is open (`IMPORT_MARKS`), so whoever looks at one of the proposals comes back to them.
A run and its result are kept in the same place: the list that comes back shows how far it is, with its boxes locked. The key names the person (#1069), so whoever is signed in next sees nothing of it.
Before each request, the first one too, the run asks the server who is signed in (`signedInNow`): a request goes out with the session of now, also one that began in another tab. With another person or nobody it stops, and what was not sent stays marked;
it also stops when its entry is gone (`dropUserQueries` at a sign-out). The result leaves out what was accepted or declined since, and „Ergebnis ausblenden“ puts it away. „Verstanden“ puts the note on moved ones away, also for one that has no box any more.
