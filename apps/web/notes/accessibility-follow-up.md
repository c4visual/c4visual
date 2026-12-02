# Accessibility follow-up

Element detail facts include direct incoming/outgoing interface links in the existing current-ref
FactList keyboard flow; a self-loop appears once, and part interfaces stay on their part. The
Stammdaten matrix uses col/row header scopes without changing sticky cells or fills. Control
borders reuse the existing stronger neutral palette with checked >=3:1 ratios against the six
standard UI surfaces; actual native appearance remains a separate CI review.

The public English accessibility statement is docs/operate/accessibility.md, explicitly
allowlisted for installed Help: written for buyers and users, it says what was tested,
the known limits and where to report a problem, with no review history and no tracker link
besides the issue tracker. AA remains a target, not a blanket conformance or manual-AT claim.
Record actual tested build/tasks/OS/browser/AT before changing that status; do not infer
authored language from a UI default or technical identifier (the workspace's declared
`defaultLocale` is no guess).

Label in name (WCAG 2.5.3): a control whose `aria-label` replaces its visible text starts that
name with the text: the language toggle "DE / EN – Sprache wechseln: English"
(`shell.language.switchTo` with `current` and `next`), the avatar "DM – Angemeldet als …"
(`shell.account.avatar`; the menu's label keeps `signedInAs`), and the close buttons of the
palette and the file search "Esc – Befehlspalette schließen" (`shell.palette.close`,
`editor.quickOpen.close` with the `closeHint` as `key`).

Segmented controls retain aria-pressed and an inset Highlight outline in forced colors; the
standard theme geometry stays unchanged. Admin running-text links are underlined, and all audit
ref/commit links have 24px minimum targets. DOM/CSS checks are not manual screen-reader evidence.

`e2e/accessibility.spec.ts` samples DE/light and EN/dark matrix semantics, the actual forced-colors
selected outline, a real keyboard link into interface details, and the named modeler focus/Tab
exit. Four standard/forced PNGs are visual evidence only when run and inspected in CI; there is
no screen reader in this suite. Do not present collected cases or jsdom focus as native/AT passes.

Monaco exit advice names Ctrl+M on Windows/Linux and Control+Shift+M on macOS (not Cmd+M),
using the pinned 0.57 default bindings. CodeEditor applies the visible hintID only to its actual
.inputarea/native-edit-context textbox after existing sync/open/compare/update effects; the lazy
conflict/read-only comparison owns the same visible hint. Preserve other aria-describedby IDs
and remove only the owned one; find widgets/IME textareas are excluded. No observer, keyboard
handler, global Tab mode, model lifetime or URI changes are involved.

PreviewStatus keeps one polite atomic region, with role=status while it has pending/ready
content. It is silent/roleless for empty, failed or submitting states, so a stale preview does
not stand in for a submission outcome. The ready message is brief and includes actual delta
chips; authored paragraphs and interactive fields are not inside the live region. Successful
submissions focus the mounted outcome once; cancel and competing-form focus restoration remain.
Element/process/edit h1 keys have an sr-only dot delimiter without changing title geometry or
browser-tab names. Authored-field language remains unknown, never inferred from a UI setting.

The existing real editor, rebase and read-only diff cases verify actual description targets and
Linux Ctrl+M/Tab exit; the existing guided-form lifecycle verifies ready status and sent focus.
The standalone accessibility spec samples both themes/languages, actual 24px audit bounds and
the shipped English status page as HTML rather than SPA fallback. Its four named standard/
forced-color PNGs land in the `review-screenshots` artifact of a failed run (a local
`pnpm e2e` keeps them in `apps/web/test-results`). Actual native/visual/AT results
must be recorded separately; none follows from collection or DOM tests.

Outcome focus reclaims BODY only after the submitted form disappears; a newer explicit focus
choice (including returning to a process step with a retained note) is respected. Native heading
checks require the actual dot separator and allow CSS-dependent whitespace normalization.

The first actual browser run exposed two stale native expectations: company-size must
measure the semantic rowheader (and the same first system cell after it), rather than the now
first td containing maintenance. Preserve every frozen/scroll/page-overflow assertion. Native
heading names include the browser's actual spaces around the sr-only dot; require the full
name, delimiter and key. The original failed run remains evidence, not an unchanged retry.

Only the two standalone BPMN snapshots are refreshed byte-for-byte from individually reviewed
actual b40 CI images (run 43732112554). The observed delta includes stronger neutral pool/lane
boundaries AND already-existing lower-left zoom/fit controls missing from the old baselines.
BpmnView and the journey's controls/minFitZoom producer were already on main; do not misreport
this as a new control feature or a border-only image change. Old expected/actual/diff files and
archive digests remain in the handback. Pixel thresholds, text, geometry and watermark checks stay.

### Private archived scenario management

`RefSwitcher` fetches `archivedScenariosQuery` only while open for an Expert/admin, or while
the URL is a commit: then `useOpenedArchive` (`archived-scenarios.tsx`) names an archive head by
its scenario, generations and date in the switcher ("scenario/x · Archiv 2 · archiviert am …")
and, through `PageHeader`'s `usePageTitle(name, ref, refName)`, in the tab; `useRefName` names
it so in the editor's subtitle and the read-only notes of the editor and the process editor.
`openedArchive` names only an unambiguous head, with all its generations there: no
name when the archives at that commit belong to more than one scenario, or when the commit is
also a live ref's head (e.g. main's, as an audit or mirror link opens it). The ordinary
refs query and RefKind stay unchanged. `ArchivedScenarios` reuses the switcher's scenario group
and row styles: a collapsed disclosure, generation/date (legacy date unknown), immutable commit
open and original-name restore. Index loading/failure is explicit. A successful restore uses
`refCreated` and existing ref navigation; the archive remains. Name conflicts refuse in place;
a source disappearance/change refreshes private metadata and refs. `scenarioArchived` invalidates
both indexes. Dates never use a commit-date fallback. No normal/viewer/KeyUser index request.
`StateMessage.currentRef` distinguishes a missing non-main version in a nonempty install: reuse
editor missing-version/main-link wording and suppress empty-install instructions. `main` OR a
known empty refs list keeps the bootstrap/demo state, including non-main URLs. Upload/import
providers use `useMissingNonMainRef`: an enabled:false observer of the existing compiled-query
cache plus shared refs. It starts no fetch/compile and hides new header/palette entries only for
model-confirmed missing non-main refs in known nonempty installs; existing open dialogs keep
input. Original authorization/mode guards and empty-main actions remain unchanged.
Focused tests: `scenario-archives.test.tsx`, existing switcher/action/empty-main cases. Native
`writes/scenario-archives.spec.ts` uses real APIs/Git, checks two same-head generations, immutable
editor refusal and non-overwriting restore. Its `archive-scenario-list.png` lands in the
`review-screenshots` artifact of a failed run. No baseline is changed; actual PNG
inspection is required.
