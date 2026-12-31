# Beispielunternehmen laden

The demo load of an empty install (no
design). `StateMessage` takes `offerDemo` (only the landscape passes it): with the empty
landscape's text (`explore.state.noModel`, unchanged) `PanelMessage` gets an `action` under the
text, `DemoLoadAction`, a secondary button "Beispielunternehmen laden" that renders only while
`offersDemo` holds: an admin (`ROUTES.loadDemo.role`) and a known, empty ref list ("while the
repository has no refs"). It shows in every mode, Management (the admin's default) included: it
loads an install, it is no architecture edit entry like "Hochladen". Others see the text
unchanged. The dialog (`DemoLoadDialog`, 520px, the confirm dialogs' header, body and footer):
title "Beispielunternehmen laden?", description "Lädt Muster Antriebstechnik mit einem Snapshot und
einem Szenario.", the neutral note (`DialogNote`) "Für Testinstallationen. Die Daten bleiben
dauerhaft in der Historie; neu beginnen geht nur mit neuen Volumes."; "Abbrechen" and the primary
"Laden", which reads "Wird geladen …" while `POST /api/v1/admin/demo` runs (both disabled, the
dialog does not close meanwhile). After the 201 the answer's refs go into `refsQuery`, every query
is invalidated, the dialog closes and the landscape of `main` shows (navigated to only from another
ref; on `main` the URL stays). A refusal or failure is the dialog's error note (`DialogNote` with
`role="alert"`, the neutral look of every dialog refusal): `demoProblem` maps `conflict` with
`DemoRefusedDetails` to `notEmpty` or `mirrorConfigured`, `forbidden` to `forbidden`, and everything
else to `failed`, which says the steps before it stay; then the queries are read again
(`demoMayHaveWritten`). Only a concurrent write (`ref_changed`, `ref_not_found`) or no answer can
leave earlier steps behind: `compile_errors`, `invalid_upload` and `payload_too_large` come before
any write (the server checks every step first) and still show `failed`, which holds there
because nothing was loaded. Texts:
`explore.demo.*`. Tests: `test/demo-load.test.tsx` (the rules; button for admins of an empty
install only, not for viewers, keyusers, experts, a repository with refs or another page; the
dialog's texts and width; the load onto the landscape; "Wird geladen …"; both refusals and a
failed step as the error note; English). E2E: `e2e/demo/demo-load.spec.ts`, the Playwright
project `demo`, defined only with `C4V_E2E_DEMO=1` (`pnpm e2e --demo`), on a stack of its own (see
E2E); the guide screenshots (project `guides`) are taken of the demo company it loads.

**The language (#1027):** both dialogs ask "Sprache des Beispielunternehmens" when `GET /api/v1/admin/demo` names more than one (`features/demo/demo-language.tsx`), with the interface's language chosen
beforehand, and send it with the load. With one language they ask nothing and name that one. "Laden" waits until the languages are known, five seconds at most; without an answer it says that German is loaded, and loads as before. A language that went
missing meanwhile is `explore.demo.errors.language`. Tests in `test/demo-load.test.tsx` and `test/demo-refs-load.test.tsx`.

**The demo beside real data** ([ADR-0035](../../../docs/adr/0035-read-only-demo-refs.md)):
the ref switcher lists the read-only demo refs (`demo/*`, `RefInfo.kind` `demo`) last, under
"Demo" (`REF_GROUPS`), as plain rows without row actions; their kind reads "Demo
(schreibgeschützt)" (`ref.demo`, also in the trigger and the landscape header). Admins get a
footer button "Beispielunternehmen daneben laden" (`scenarios.switcher.loadDemo`, first in the
footer) while `offersDemoRefs` holds: `ROUTES.loadDemoRefs.role`, a known ref list that is not
empty (an empty install has the empty landscape's action) and holds no demo ref. It opens
`DemoRefsLoadDialog` (`features/demo/demo-refs-load-dialog.tsx`), laid out as
"Beispielunternehmen laden?": title "Beispielunternehmen daneben laden?", the description naming
the three refs, the note that the company's refs stay as they are and the demo is read-only,
never mirrored or cloned and stays; "Abbrechen" and "Laden" ("Wird geladen …" while
`POST /api/v1/admin/demo-refs` runs). After the 201 the answer's refs go into `refsQuery` and the
landscape of `demo/main` opens; a refusal (`demo-present`), `forbidden` or any failure is the
error note (`demoRefsProblem`), and the ref list is read again; nothing is written on a failure
(one ref transaction). The editor and the process editor open a demo ref read-only with the reason
`demo` (`fixedRefReason` in `lib/refs.ts`, `editor.readOnly.demo`, `processEdit.readOnly.demo`); the edit panel,
"Hochladen" and the snapshot action already name their kinds positively. Texts:
`explore.demo.beside.*`. Tests: `test/demo-refs-load.test.tsx`.

**Eigenes Unternehmen anlegen** (the demo load's action and 520px
dialog, no design). The empty landscape's `action` is
one `flex flex-wrap gap-2` row: `DemoLoadAction`, then `StartWorkspaceAction`
(`features/start/`), a secondary button "Eigenes Unternehmen anlegen" that renders only while
`offersOwnStart` holds: the role of `commitChanges` (Experts and admins) and a known ref list
without `main` (a `main` without a commit is no ref; demo refs do not count). In every mode, as
the demo load. The dialog (`StartWorkspaceDialog`, 520px, the demo dialog's header, body and
footer, as a `<form>`): title "Eigenes Unternehmen anlegen?", the description of the four files,
the field "Name des Unternehmens" (the scenario dialogs' `INPUT`/`LABEL`; prefilled with the
branding's name, else empty; under it a 13px hint, or the field error `nameEmpty`/`nameTooLong`
(`EDIT_LIMITS.name`) once something was typed or a submit was tried, `companyNameProblem`), the
neutral note on what comes next, then "Abbrechen" and the primary "Anlegen" ("Wird angelegt …"
while it runs; the dialog does not close meanwhile). "Anlegen" loads `@c4visual/engine` on demand
(a dynamic import: `scaffoldFiles` compiles, so Langium stays out of the initial download, see
Bundle guard), builds the scaffold with the UI language as `defaultLocale` and the comments
`scaffold.template.*` (fallback name `scaffold.companyName`), and sends `commitChanges` on `main`
with `expectedParent: null`, the four files as upserts and origin `editor` (ADR-0021: no new
route, no new origin; the server's gate compiles it). After the 201 every query is invalidated,
the dialog closes and the landscape of `main` shows. A refusal is the error note
(`startProblem`: `ref_changed` is `started`, "main hat inzwischen einen ersten Stand", `forbidden`,
else `failed`, which says nothing was saved: the commit is one compare-and-swap). Texts:
`explore.start.*`. Tests: `test/start-workspace.test.tsx` (the rules; the button beside the
demo's for admins and alone for Experts, not for viewers, KeyUsers or a `main` with a commit; the
dialog's width, the empty name, the commit's body and files, which compile without a finding;
`ref_changed`; English with a keyword name).
