# Compose interview lifecycle

The ordinary `pnpm e2e` stack remains keyless and runs the existing `setup`, `chromium` and
`writes` projects. `e2e/interview-ai-availability.spec.ts` uses the actual admin API/page, without
interception, to check missing-key availability and usable configuration. History links are not
confused with permission to create or send an AI turn.

The explicit second test composition is:

```sh
node scripts/e2e.mjs --interview-mock --no-build --project c4visual-e2e-interview --image c4visual:e2e --port 4344 -- --project interview
```

Use a story-specific project/image/ports locally. It reserves the app port, the OIDC port below
and the mock HTTP port above; verify all three are free and belong only to that disposable run.
The `interview` project depends only on the ordinary upload/OIDC setup and runs its mutating
lifecycle serially with the original test/expect budgets. It is excluded from ordinary read-only
specs. CI runs the ordinary suite first and this second composition with its already-built image.
The user's demo is never a test target.

The demo load is a third composition, because "Beispielunternehmen laden" needs a
repository without refs and the `setup` project uploads the example into the empty `main`:

```sh
node scripts/e2e.mjs --demo --no-build --project c4visual-e2e-demo --image c4visual:e2e --port 4348 -- --project guides
```

`--demo` sets `C4V_E2E_DEMO=1`, which alone defines the `demo` project (no dependencies, one
worker, no stored session: the spec signs the local admin in itself) and the `guides` project
after it (the guide screenshots, below); the read-only `chromium` project ignores `demo/**` and
`guides/**`. `--demo` and `--interview-mock` refuse each other, but the `--demo` stack has the
stand-in AI too, on the port above its own, with the AI switched off as after an install: `demo-case/ai-drafts.spec.ts` and the
guide pictures of the drafts turn it on (#581). CI runs it last, after the public
demo, from the same image, with `--project guides` (which runs `demo` first): its picture
comparison is what fails most often, so nothing functional comes after it.

The public demo (ADR-0037) is a fourth composition: `compose.yaml` alone, started as a
public demo (`C4V_PUBLIC_DEMO=true` with the local admin's flag) and without the mock IdP, which
the mode refuses:

```sh
node scripts/e2e.mjs --public-demo --no-build --project c4visual-e2e-public-demo --image c4visual:e2e --port 4352 -- --project public-demo
```

`--public-demo` sets `C4V_E2E_PUBLIC_DEMO=1`, which alone defines the `public-demo` project (one
worker, `e2e/public-demo/**`); the read-only `chromium` project ignores `public-demo/**`. It
refuses `--demo` and `--interview-mock`. CI runs it after the interview composition, before the guides, from the same image
(see "Public demo" above).

**Guide screenshots.** `e2e/guides/guide-screenshots.spec.ts` (project `guides`, one
worker, after `demo` on the demo company it loaded) signs the local admin in once per language
(`beforeAll`, the session saved in `e2e/.auth/guides-<locale>.json`; `test.use({ locale })`: the
browser language picks the UI language; `colorScheme: "light"`) and takes, one test per screen,
viewport screenshots (the suite's 1440×900 viewport) of the views the user guides show: `landscape`, `process-journey`,
`master-data-matrix`, `data-model`, `capability-map`, `compare-snapshot` (Vergleichen on
`snapshot/ist-2026-q3`) and, for the physical layer, `data-sources` (Architektur › Datenquellen, the one
screen in Expert mode, `showMode` without storing it), `lineage` (the Monatsbericht's „Herkunft der
Zahlen“) and `system-dependents` (the BI platform's „Was hängt an diesem System?“ compared with
`scenario/soll-2027`, the panel scrolled to the middle of the window), the process map's
`process-map`, `process-map-selected`, `process-map-present` and `process-map-status` (coloured by
„Status“, the browser preference set before the load) in Key-User mode, and the 0.4.0 app data
`value-stream-review` (the Maschinenauftrag's maturity panel with an AI review, scrolled until the
review stays at the top) and `process-comments` (Order-to-Cash's „Kommentare“ with its
„Statusverlauf“), which the demo company does not hold: `e2e/support/guide-fixtures.ts` answers
them (`page.route`, checked against the contract) on a fixed clock (`page.clock`,
`GUIDE_NOW`), so no image names the day it was taken or the demo load's commit (#443), and
`linked-step` (the goods receipt's step with its linked process, ADR-0048, in Key-User mode, the
flow scrolled to the top so the marked step and the whole card show); otherwise in
Management mode (so the
two landscape screens show the overview of
collapsed groups), the pointer at (0, 0), compared pixel for pixel (`maxDiffPixels: 0`; Playwright's per-pixel colour `threshold` of 0.2 stays). The runner image draws a screen
the same way on every run: across five runs on main no pixel differed, while the former 1 % share
(12,960 pixels) let a second filter row and stronger control borders
(1,568 to 5,742 pixels per screen) pass, and the guides went stale.
Every guide assertion also retains its real image as `<name>-<locale>-actual.png` in that
case's `test-results` and attaches it by the same snapshot name, after the unchanged assertion
whether it passed or failed, so a changed screen's new file is always at hand.
CI uploads those PNGs (one pattern, `guides-*/*-actual.png`: a new screen needs no line in
`ci.yml`) as `guide-screenshots` (kept 5 days) immediately after the guide step when it failed: a passing step's images equal the committed files, compared pixel
for pixel. The full failure report (`playwright-report`) also holds them.
The project's `snapshotPathTemplate` puts them in `docs/img/<name>-<locale>.png` (dots in
a name become dashes), which `viewing.md`, `viewing.de.md`, `tour*.md` and `scenarios.md` embed.
The demo's commits carry the time of the load, which the landscape header names („Ist-Stand vom
…“): the spec answers `GET /api/v1/refs` with a fixed `committedAt` (`page.route`), or the files
would go stale every day. Like the BpmnView baselines, only CI compares them (`ignoreSnapshots:
!ci`), on the runner image's Chromium and fonts: any UI change that shows on a guide screen fails the
e2e job.

**Take them again** with `pnpm e2e --retake-guides` before pushing an intended UI change; look at
the pictures it lists before committing them. It starts the `--demo` stack and runs the project in
Playwright's own Linux image (`scripts/retake-guides.mjs`: Ubuntu 26.04 and amd64 as on GitHub's
runner, the browsers of the installed Playwright version, plus the runner's fallback font
`fonts-dejavu-core`), on a copy of the checkout, and replaces in `docs/img/` only the pictures CI's
comparison would refuse. On an unchanged checkout it changes none, and a replaced or deleted file
comes back byte for byte (measured on 2026-12-24, about 2.5 minutes with the image built). It needs
Docker, the network, 2.5 GB for the Playwright image and, beside another session, a `--project`,
`--image` and `--port` of its own; `-- --grep <title>` takes some. Without Docker, copy the
`-actual.png` files of the failed job's artifact `guide-screenshots` over the files in
`docs/img/`, without the `-actual`. A new screenshot: a `shoot` step in the spec and the
image in the guides (de and en, `scripts/docs.test.mjs` resolves the links); the command writes the
new file, while a CI run without it fails with "A snapshot doesn't exist".

**README screenshots.** The README's hero image and the new shots of its "Look
and feel" gallery come from the same project and the same comparison:
`e2e/guides/readme-screenshots.spec.ts` (`hero` at 1600×1569, light, with the overview's business
band collapsed, the window ending just below the diagram's panel so the whole overview shows;
`system-context`, the MES's L2 at 1600 wide without the details sheet, the canvas fitted to the
whole context so its names are readable, the window grown to the diagram's panel;
`master-data-matrix` at 2080×900 (columns are as wide as their headings need, so 1920 no longer holds every leading system) with „Nur führende Systeme“ (`?leadingOnly=true`), wide enough
that every column stands beside the others (the spec asserts no sideways scroll), so the picture
ends on a whole column; `editor-dark`, the editor on `versand_export.c4v` line 41 in dark theme,
Expert mode, without focus) and `e2e/guides/readme-sent-proposal.spec.ts` (the Key user of
Vertrieb, the local account `vertrieb` (Julia Schneider, the quick start's person) that the admin
creates, fills the "tool that is missing" form in My area, `my-area-form` at 2560 wide, a
full-screen QHD window where the cards wrap into two rows (the seven cards no longer fit in one) and the panel stands in the second, from the page's top down to the end of the panel, and
sends it; the admin opens its review page in Expert mode, `proposal-review`).
Both diagram shots press the canvas's fit-view control first and wait until the viewport stays
put (`fitDiagram`); a shot whose diagram or form would end below the window gets a taller window
(`growWindowTo`), never a scrolled page. English only, compared pixel for pixel with
`docs/img/readme/<name>.png` (`toHaveScreenshot(["readme", "<name>.png"])` under the
same `snapshotPathTemplate`), each retaining `readme-<name>-actual.png`; CI uploads those six
in `guide-screenshots` too. Helpers shared with the guides' spec live in `e2e/support/guides.ts`
(`fixCommittedAt`, `signInLocalAdmin`, `showMode`, `fixCommitIds`, `fitDiagram`, `growWindowTo`,
`shootReadme`). Rules that keep them stable: the Expert and Key user modes are answered by a
route on `GET /api/v1/me/preferences` (`showMode`), so the admin's stored mode stays Management
for the guides; the demo's commit ids, which depend on the load time like its commit times, are
replaced on the screen with the stand-in `4e8b1f7`, which looks like a real id (`fixCommitIds`);
the review page's age is fixed by the browser clock 20 minutes after the proposal's `createdAt`
("created 20 min ago"); and the proposal is sent in its own file, which runs last (files in
alphabetical order, one worker; a serial group inside a file runs before its other tests), so no
other screen shows its "Review" badge. The demo company's comments are domain comments, never
test notes such as "Expected finding …", since the editor shot shows its source. The
gallery also shows three of the guides' own files (`process-journey-en`, `capability-map-de`,
`compare-snapshot-en`). The interview assistant is not among them: it needs the AI mock's stack
(`--interview-mock`), not the demo's.

Regenerate them with the guides: `pnpm e2e --retake-guides`, above (CI compares them in the step "Load the
demo company into an empty install, then check the guides' screenshots" of the job e2e); a
changed screen fails it, and the artifact `guide-screenshots` holds its
`readme-<name>-actual.png`. Size (CI runner): the
six files take 1,116,789 bytes, about 1.1 MB (hero 1600×1569 144 KB, system-context 1600×1232
102 KB, master-data-matrix 2080×900 112 KB, editor-dark 1440×900 185 KB, my-area-form
2560×2984 436 KB, proposal-review 1440×900 129 KB). Playwright already writes them at zlib's
highest level: a lossless re-deflate saves nothing (measured on every guide file), and a lossy
palette reduction would break the pixel-for-pixel comparison, so they are committed as
Playwright writes them.

`e2e/compose.interview.yaml` adds only a test command and a plain Node HTTP fixture. The runner
encodes tracked `support/interview-provider-preload.mjs` as a Node `--import` data URL before the
unchanged production `server.mjs`. No fixture path is shipped in the product image or mounted from
a host, and no production endpoint/configuration/provider abstraction is added. The preload
requires the exact fictional test key, rewrites only the fixed Anthropic messages/count POST URLs
to its owned loopback peer, and refuses unexpected Anthropic targets without remote fallback.
Unrelated OIDC requests remain unchanged. The mock serves native SDK count JSON and streaming
message/tool events. A following scripted tool result must show that the previous real tool was
accepted; scripted output cannot fake an accepted draft. Its request journal contains only this
fictional test conversation, never real API keys.
The local `pnpm demo` layers the same composition: its seed (`scripts/demo-seed.mjs`)
programs the fixture with one interview of the Einkauf KeyUser, sends it as a proposal and then
restores the AI settings (off), so no real key is used and the used-up script meets nobody.

`e2e/interview/lifecycle.spec.ts` drives actual role-less OIDC login, invitation, Begin/writer,
plain-text Send, native SDK tools, real worker validation/BPMN, PostgreSQL/Git and human consent.
The example's existing Order-to-Cash stays intact; the new six-task process and role use run-unique
IDs. The foreign Logistik performer remains a stated open point and department fallback lane,
without inventing an own role. Only the intentional lost submit delivery is intercepted: the POST
is first forwarded to the real server and its real response is then dropped. Confirmation,
submission/retry and review DTOs are not fabricated. AI is disabled after the accepted draft to
exercise deterministic human finish, with an explicit UI takeover of the still-live writer lease.
After the first turn an admin presses "Verbindung prüfen" once: the real route and the
bundled SDK send one token count to the stand-in provider, the page answers "Verbindung in
Ordnung", the script's cursor does not move, the usage counters stay and the audit log has the
check. It runs after the turn's exact request list is asserted, since the stand-in records every
request, and once only: the install admits one check per 10 seconds.

The acceptance mapping prepared by the spec is:

| Interview workflow | Real path asserted |
|---|---|
| Invited role-less Vertrieb contributor submits without new errors, with linked Order-to-Cash BPMN | Composer → native SDK/count HTTP → structured draft tools → worker/preview → explicit consent/submit → actual proposal/main files |
| Other departments cannot be changed; propose ends at submit | Schema-valid foreign operation, actual workspace denials, session-required token failures, post-submit append/draft refusal and scoped text-only Rückfrage reply |
| Missing key / disabled AI offers no generation entry while admin configuration remains usable | Keyless ordinary-stack page/API checks; disabled mock-stack settings and provider-free accepted-draft confirmation/submission |
| Expert review/amend/merge and closure | Real proposal thread/reply, Monaco amendment and merge, scoped post-close denial, enduring minimal receipt and actual interview/merge audit |
| Revocation and duplicate/lost submit response | Separate real cancelled invitation, no further count/generation, original-payload retry and identical canonical receipt |
| DE/EN and licensed diagram rendering | German real draft/watermark and English dark narrow scoped reply; existing separate designs cover the broader theme/layout combinations |

These are scripted-provider integration checks, not a measurement of real-model quality or of
the quality gates' thresholds. Keep actual run results and any fixture/product failure classification in
the issue/PR evidence; source preparation alone does not establish that these criteria passed.
