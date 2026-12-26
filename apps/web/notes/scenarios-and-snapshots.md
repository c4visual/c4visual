# Scenarios and snapshots

The ScenarioRefs and Scenario designs (docs/design/README.md "Szenarien und Snapshots").

- **Ref switcher** (`components/shell/ref-switcher.tsx`): a popover (role `dialog`, "Stand
  wählen", 520px, the dropdown menu's look) instead of a menu, because snapshot rows hold
  buttons. Groups IST-STAND, SZENARIEN, SNAPSHOTS, VORSCHLÄGE (`REF_GROUPS`, the design's order,
  not the API's); within a group the API's order (`compareRefs` of `@c4visual/api-contract`:
  proposals by number, #2, compared by digits so no number loses precision;
  a ref created here is sorted in with it, `refCreated`); each row's own button (`aria-current` on the ref shown, which also has the
  `accent-tint` row and a check) opens the same page at that ref, with the page's own search
  params (`?view=busMatrix`, the editor's `?file=`, the process editor's `?task=`, filters) and
  without `compare` (`useRefNavigation` updates the search with a function, since an object
  replaces it whole; `test/ref-switcher.test.tsx`). Kinds read "Ist-Stand",
  "Soll" (`ref.toBe`, the design's word; the landscape's subtitle keeps `ref.scenario`), "Stand",
  "Änderungsvorschlag". A snapshot row shows the tag's date and author (`RefInfo.snapshot`,
  "30. Sept. 2026 · Sabine Krüger"), its note, and "Vergleichen": the landscape of the ref shown
  with `?compare=<snapshot>&changes=true&changeList=true` (`compareTarget`; on that snapshot
  itself `main`'s): the scenario diff view's direct comparison, "Änderungen zeigen" on and the side
  list open (see Scenario diff view).
- **Who:** Experts and admins (`canManageRefs`, ADR-0008; the server checks again) get "Szenario
  anlegen" and "Snapshot anlegen" in the footer, "Szenario daraus anlegen" on snapshot rows and
  "Archivieren" on scenario rows; Key-Users and viewers see only "Vergleichen". "Snapshot
  anlegen" shows only on `main` or a scenario (`snapshotSource`: the snapshot is taken of the
  ref shown).
- **Create dialogs** (`create-ref-dialogs.tsx`): the name previews its slug as typed
  (`refSlugOf`: umlauts transliterated, other accents dropped, runs of other characters one `-`,
  at most 64 characters) in "Endgültiger Name: `scenario/<slug>`" (`scenario/…` while empty); a
  name without letters or digits, one the ref list already has, or a `conflict` answer is the
  field's error (the editor's file dialogs). "Szenario anlegen" has the Ausgangsstand as two native
  radios drawn as choice buttons (`choiceClass`) plus the snapshot select, preselected from
  "Szenario daraus anlegen"; it posts `createScenario`. "Snapshot anlegen" posts `createSnapshot`
  with the trimmed note (left out when empty) and shows the neutral "Ein Snapshot kann nicht
  geändert oder gelöscht werden." The answer's `RefInfo` joins the ref list (`refCreated`) and the
  switcher opens the new ref on the same page.
- **Archive** (`archive-scenario-dialog.tsx`): "Szenario archivieren?" asks for the open
  proposals that target the scenario (`openTargetProposalsQuery`: `status=open&target=…`);
  while there are any, a neutral note names them with "Vorschlag öffnen" and "Archivieren" is
  disabled with "Offener Vorschlag #8" beside it. A `proposal_open` answer adds its numbers;
  `ref_changed`, `ref_not_found`, `conflict` and the rest are neutral notes (`writeProblem`,
  `scenarios.errors.*`); `conflict` reads "the archive name was just taken, please try again",
  true both before and after the generation check (a retry then takes the next generation); `ref_busy` (a git
  push to the scenario held it past the archive's wait) reads "a git push to this scenario
  is still running, please try again in a few seconds" (`scenarios.errors.busy`). Archived, the scenario leaves the ref list
  (`scenarioArchived`), and the ref shown switches to `main` when it was the archived one.
- **Fork notice** (`fork-notice.tsx`): `PageHeader` renders `ScenarioForkNotice` after itself, so
  every page at `scenario/*` has it under its header: the read-only note's look, "**main hat sich
  seit dem Abzweig geändert (N Commits).**", N = `baseCommitsSinceFork` of
  `compareQuery("main", ref)` (fork mode, key `["ref", ref, "compare", "main", "fork"]`, shared
  with the scenario diff view). Absent at 0, `null`, while loading, on failure and on other refs (no request).
- **"Gegenänderung vorschlagen"** (ADR-0023 update 2026-11-15; `counter-change.ts` without
  React, `counter-change-dialog.tsx`): a merged proposal's header offers it as a secondary button
  to Experts and admins in Expert mode (`offersCounterChange`; it is the only header action of a
  merged proposal). The 520px dialog, built from "Als Vorschlag für main"'s: Titel prefilled
  "Gegenänderung zu #n: <title>" (`counterChangeTitle`, cut by `proposalTitle` to
  `PROPOSAL_TITLE_MAX`, the one constant in `editor/save.ts`; only the number while the
  title is redacted), Beschreibung, the meta line naming the merge commit, the target and its head
  (Plex Mono) and that later changes stay, then the preview's files (`counterChangePreviewQuery`,
  never cached) with the review's "neu"/"geändert"/"gelöscht" chips. Disabled with a 12px reason:
  "Konflikt mit späteren Änderungen" (a neutral note names the files and says to make it by hand),
  "Nichts zurückzunehmen", "Offene Gegenänderung #n" (a note with "Vorschlag öffnen"). A neutral note
  (`data-counter-omitted`) names the texts of documents it leaves as they are because the app cannot
  store their earlier version (`CounterChangePreview.omitted`, ADR-0049); with nothing else to take
  back the reason is "Nichts, was sich zurückschreiben lässt".
  "Vorschlag anlegen" posts `createCounterChange` with the preview's `targetHead` and opens the new
  proposal's review page at its target, after reading the proposals and the ref list again; while
  it runs, "Abbrechen", Escape and the overlay do not close the dialog. `ref_changed`, `merge_conflict`, `no-changes` and
  `proposal_open` read the preview again (`counterChangeProblem`); new errors are listed
  (`NewErrorList`); the rest is a note (`proposals.counterChange.errors.*`). The new proposal's
  header names the original in place of its origin, "Gegenänderung zu #n" (a link; the i18n tag is
  `<proposal>`, since `<link>` is a void HTML tag to the Trans parser); the original's closing note
  lists its counter-changes (`CounterChangeLine`, before "Schwärzen"). Tests:
  `test/proposal-counter-change.test.tsx`, `test/proposal-counter-change-rules.test.ts`.
- **"Als Vorschlag für main"** (`propose-scenario-dialog.tsx`): scenario
  rows get a 36px "Als Vorschlag für main" before "Archivieren" (`canManageRefs`). The 520px
  dialog: Titel prefilled "Szenario <slug>" (an empty one is the field's error), Beschreibung
  (left out when empty), the meta line "N Änderungen aus `scenario/<slug>`, Stand `<commit>`. Das
  Szenario bleibt bestehen." (N = `changeCount` and the head of `compareQuery("main", ref)`, the
  chip's query; ref and commit in Plex Mono), and while proposals target the scenario
  (`openTargetProposalsQuery`) the neutral note "Offene Vorschläge #8 für dieses Szenario sind
  nicht enthalten.". "Vorschlag anlegen" posts `proposeScenario` with `expectedHead` (the meta
  line's head) and opens the new proposal's review page at `main`. Disabled with a 12px reason:
  "Offener Vorschlag #n" while a proposal from the scenario is open (`scenarioProposalQuery` or a
  `proposal_open` answer; a neutral note with "Vorschlag öffnen"), "Keine Änderungen gegenüber
  main" at the merge base (`nothingToPropose`) or after 422 `no-changes`. `ref_changed`,
  `ref_not_found`, `unrelated_histories`, `forbidden` and the rest are a neutral note
  (`proposeProblem`, `scenarios.propose.errors.*`); `ref_changed` reloads the count and the head.
- **Scenario note** (`scenario-proposal-note.tsx`): `PageHeader` renders `ScenarioProposalNote`
  after the fork notice: the newest proposal of the current scenario (`scenarioProposalQuery`,
  `GET /api/v1/scenarios/:slug/proposal`, under `PROPOSALS_QUERY_KEY`), the read-only note
  (`Note`): "Vorschlag #n für main ist offen." with "Vorschlag öffnen" for everyone, "Mit
  Vorschlag #n in main übernommen." with "Archivieren" (the archive dialog) for Experts and
  admins; nothing after a decline or a withdraw (`scenarioNoteOf`). The review header's origin
  item of a proposal with `source` reads "aus `scenario/<slug>`" (`proposals.review.meta.fromScenario`).
  Texts `scenarios.propose.*`, `scenarios.proposalNote.*`, `scenarios.switcher.propose`. Tests:
  `test/scenario-propose.test.tsx`.
- **"Vorschlag nachziehen"** (`scenario-follow.ts`; design reference "Szenario-Abgleich
 "): for Experts and admins in Expert mode (`canFollow`, the refresh button's rule) the open
  note reads `ScenarioProposal.follow`: `behind` adds "Das Szenario hat Änderungen, die der
  Vorschlag noch nicht enthält." and a secondary "Vorschlag nachziehen" before "Vorschlag
  öffnen", which posts `followScenarioProposal` with both heads the note judged
  (`followRequest`) and, inside the mutation, invalidates the scenario's queries, the proposals
  and the proposal ref (`scenarioRefreshed` plus `refQueryKey("proposal/<n>")`); `diverged`
  adds the line why it cannot follow, without a button; `current` and every other reader see the
  note as before. A refusal is a `role="alert"` line under the note (`followProblem`,
  `scenarios.proposalNote.followProblem.*`); `ref_changed`, `proposal_changed`,
  `proposal_diverged`, `invalid_changes` and a gone scenario or proposal reload the note. Tests:
  `test/scenario-follow.test.tsx`.
- **"Aus main aktualisieren"** (ADR-0023 update 2026-11-12;
  `scenarioRefreshAction`): at the notice's end a secondary 36px "Aus main aktualisieren" for
  Experts and admins in Expert mode; Key-User mode, and viewers and Key-Users in Expert mode, read
  "Ein Experte muss das Szenario aktualisieren." after the sentence; Management mode keeps the
  notice as it is. A press reads `scenarioConflictsQuery(ref, slug)` fresh (`GET …/refresh`, key
  `["ref", ref, "refresh-conflicts"]`): without conflicts it sends `refreshScenario` at once with
  that answer's heads (`expectedHead`, `expectedMainHead`; "Wird aktualisiert …"), with some it
  opens `RefreshDialog` with `scenarioRefreshSubject` ("Szenario <slug> aus main aktualisieren",
  the gate from `scenarioRefreshPreviewQuery`, `take: "proposal"` keeps the scenario's side). A
  success runs `scenarioRefreshed` (the scenario's and `main`'s ref keys, the ref list, the
  proposals), so the count drops to 0 and the notice goes. Refusals (`scenarioRefreshProblem`): a
  moved head, nothing to bring in, a conflict meanwhile, a gone ref or no shared history read
  `scenarios.refresh.problem.*` and reload; refused resolutions, rights and network
  read as for a proposal and stay, and so do new errors, with the scenario's own text and the
  list of the errors under it (`scenarios.refresh.problem.compileErrors`, `NewErrorList`);
  the note is the bordered neutral one under the notice
  (`data-refresh-notice`). A conflict refusal of the button's refresh opens the dialog instead.
  Refusals in a conflict dialog keep unsaved resolutions. A moved head checks the new heads and
  lets the author carry their choices forward. The open dialog remains mounted when the fork
  count disappears.
- **"Aktualisieren aus …"** (ADR-0023 update 2026-11-14;
  `features/scenarios/refresh-scenario-dialog.tsx`): the first row button of a scenario in the
  ref switcher for Experts and admins (`canManageRefs`, every mode, as the row's other buttons).
  The 520px dialog "Szenario <slug> aktualisieren" picks the "Quelle" (`scenarioRefreshSources`:
  `main`, then the other scenarios) and runs `useScenarioRefresh(ref, slug, from, onRefreshed)`,
  the fork notice's hook: `scenarioConflictsQuery(ref, slug, from)` (`?from=` only for a scenario,
  key `["ref", ref, "refresh-conflicts", from]`), `scenarioRefreshRequest(send, from)` (`from` only
  when not `main`) and `scenarioRefreshProblem(error, from)`. A conflict hides the dialog and opens
  `RefreshDialog` with `scenarioRefreshSubject(ref, slug, title, from)`; its "Abbrechen" comes back.
  A refusal is the dialog's neutral note (`data-refresh-notice`; new errors listed under its
  text) while the source picked is the one it names; a moved
  head reads `scenarios.refresh.from.moved`. Texts `scenarios.refresh.from.*`. Tests:
  `test/scenario-refresh-from.test.tsx`.
- **Texts:** `scenarios.*` (switcher, create, scenario, snapshot, archive, errors, forkNotice,
  refresh, changes) and `ref.toBe`. **Tests:** `test/scenario-actions.test.tsx` (who sees what, the rows de/en,
  "Vergleichen", both create dialogs with slug, prefill, field errors and the landing, archive
  with its refusal, the notice with and without commits, `refSlugOf`),
  `test/scenario-refresh.test.tsx` ("Aus main aktualisieren": who sees the button or the line,
  the clean refresh, the conflict dialog de/en and its resolution, refusals, the rules) and
  `test/ref-switcher.test.tsx` (groups, labels, picking, states).
