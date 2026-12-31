# Dependencies

> **For contributors:** an internal project record. User docs start at the [docs index](../README.md).

Which dependencies are allowed, the named exceptions, why an override exists and when it goes, and
what a version bump needs beside the bump. The licence decisions are
[ADR-0014](../adr/0014-mit-license-dependency-policy.md) and the ADRs that amend it.

## Licences

- Allowed: MIT, MIT-0, Apache-2.0, BSD-2/3-Clause, ISC, 0BSD, CC0-1.0, Unlicense, BlueOak-1.0.0
  ([ADR-0018](../adr/0018-more-permissive-licenses.md)). No GPL, LGPL, AGPL, SSPL or BSL.
- `pnpm check-licenses` enforces this in CI. The named exceptions live in `scripts/check-licenses.mjs`:

  | Exception | Condition | Decision |
  |---|---|---|
  | `elkjs` (EPL-2.0) | unmodified | [ADR-0014](../adr/0014-mit-license-dependency-policy.md) |
  | `bpmn-js` (bpmn.io license; the rest of its family is MIT) | **the bpmn.io watermark stays visible** | [ADR-0006](../adr/0006-bpmn-files-and-bpmn-js.md) |
  | `lightningcss` (MPL-2.0) | unmodified, build and test time | [ADR-0016](../adr/0016-mpl-build-time-tools.md) |
  | `caniuse-lite` (CC-BY-4.0) | build-time data | [ADR-0018](../adr/0018-more-permissive-licenses.md) |
  | `@ibm/plex-sans`, `@ibm/plex-mono` (OFL-1.1) | unmodified font files of the SPA and the VS Code extension, never code | [ADR-0019](../adr/0019-ofl-font-files.md) |

- **A file under another license inside a package** is a named entry in `scripts/embedded-licenses.mjs`:
  `codicon.ttf` in `monaco-editor` (CC-BY-4.0, unmodified, attributed;
  [ADR-0027](../adr/0027-codicon-font-file.md)) and the BPMN icon font in `bpmn-js` (OFL-1.1, ADR-0019).
  `check-licenses` fails when the file moved, and the third-party notices print its attribution.
- **Code a package has bundled itself:** the notices print every file of its `licenses/` or `dist/licenses/` folder. Look at them before adding such a
  package: its own `license` field does not name them. `unpdf` (MIT) holds pdf.js (Apache-2.0) and its decoders (MIT, BSD-2-Clause, BSD-3-Clause,
  Apache-2.0), all allowed.
- `pnpm third-party-notices --out <file> --sbom <file.cdx.json>` writes the license texts and the inventory
  of what the Docker image ships.
- **CI-only tools** run as their publisher's image, pinned by digest and never shipped
  ([ADR-0016](../adr/0016-mpl-build-time-tools.md)).
- **No `@vscode/vsce`:** its dependency `@vscode/vsce-sign` is proprietary. `apps/vscode` writes the
  `.vsix` with its own packer (fflate) and ships the bundled packages' notices in it; the release
  publishes it with plain HTTPS requests
  ([ADR-0047](../adr/0047-vscode-extension-on-the-marketplace.md)).
- **No Structurizr or LikeC4 runtime dependencies;** interop is a roadmap import and export feature.
- **Ask before adding a runtime dependency to an isomorphic package** (bundle size, browser support).

## Fonts

- Fonts load from the app's own origin only, never from a CDN. The web build fails on a font URL to
  another origin (`apps/web/vite-plugins/same-origin-fonts.ts`) and on a font file that is neither IBM
  Plex nor named in `scripts/embedded-licenses.mjs` (`apps/web/vite-plugins/font-license-guard.ts`).
- **Sample documents may hold parts of an open font:** the PDF files in `examples/knowledge-material/` embed parts of IBM
  Plex and Liberation (OFL-1.1, which allows embedding and does not extend to the document) and Tesseract's empty
  GlyphLessFont (Apache-2.0). They are no font files and never ship; `scripts/knowledge-material.test.mjs` checks the names.
- The IBM Plex packages' install telemetry is dropped: `pnpm-workspace.yaml` overrides
  `@ibm/telemetry-js` to `-` and sets `allowBuilds: false` for both packages (ADR-0019).

## The documentation site's tree

`apps/docs` builds with VitePress 1 (MIT), a dev dependency. Its tree is MIT, ISC, BSD and Apache-2.0
plus the CC0-1.0 icon set `@iconify-json/simple-icons`. The browser bundle the image ships as the help
(Vue, VitePress's client, `@vueuse`, minisearch, mark.js, focus-trap) is in the image's third-party
notices through `pnpm third-party-notices --modules apps/docs/dist/modules.json` (the Dockerfile).

## Overrides and patches

`pnpm-workspace.yaml` holds them. pnpm rewrites that file, so their reasons stand here: a new override
adds its row in the same change, and a dropped one takes its row along.

| Override | Why | Drop it when |
|---|---|---|
| `cross-spawn@<7.1.0` → `^7.1.2` | Command injection on Windows (Dependabot alert 10), through build and test tools | no dependency asks for the old range |
| `@fastify/static>glob` → `^15.0.5` | Dependabot alert 17: a folder with a name like `a[b]` hides others when `includeChildMatches` is `false`; glob 14 has no repair. The server never reaches that code (`serve: false` in `web/spa.ts`) | `@fastify/static` depends on glob ≥ 15.0.5 |
| `@ibm/telemetry-js` → `-` | Install telemetry ([Fonts](#fonts)) | never |
| `monaco-editor@0.58.0>dompurify` → `3.5.0` | Monaco 0.58.0 pins DOMPurify 3.4.17, CVE-2026-144292 | Monaco ships a fixed dependency |
| `vscode-languageclient>minimatch` → `^11.0.8` | The client (11.0.0, bundled into the `.vsix`) asks for minimatch ^10: a glob-pattern denial of service below 11.0.1, quadratic compile time and cache growth below 11.0.8 (Dependabot alerts 3, 11–13). `pnpm-lock.yaml` holds 11.0.27 since alert 14 (below 11.0.25) | the client depends on minimatch ≥ 11.0.8, together with the patch below |
| `vscode-languageserver>vscode-languageserver-protocol` → `~3.18.5` | Langium's protocol range, so one `vscode-jsonrpc` is installed and Langium's `ResponseError`s reach clients as errors, not as results (`packages/dsl/test/lsp-request-errors.test.ts` fails when the copies split) | keep it: Langium 4.5.0 and `vscode-languageserver` 11.0.2 (protocol 3.18.7) agree, the override guards against a later drift (owner, 2026-12-12) |
| `vitepress>vite` → `^6.4.4` | VitePress 1.6.4 asks for vite ^5.4 (with esbuild 0.21), whose development server has nine Dependabot alerts fixed only in 6.4.4; vite 6 builds the same site and modules and runs the site's `dev` | VitePress depends on vite ≥ 6.4.4 |

**The patch** `patches/vscode-languageclient@11.0.0.patch` (`patchedDependencies`) belongs to the
minimatch override: minimatch 11 has no `makeRe()`, so the patch checks `set.length === 0` instead, and
`apps/vscode/test/language-client-minimatch.test.ts` runs the client's glob matching on it. The
Dockerfile copies `patches/` before `pnpm fetch`. A client bump needs a new patch or none; pnpm refuses
an unused one (`ERR_PNPM_UNUSED_PATCH`), so Dependabot ignores the client and it is bumped by hand.

## Dependabot

`.github/dependabot.yml` opens weekly pull requests: npm minor and patch as one group, each major on
its own, GitHub Actions as one group, each new version after a cooldown of 3 days (none for the Node
and PostgreSQL images, whose tags are rebuilt often). Its comments hold the reason for each entry.

- **Base images** (the Dockerfile's `node:24-trixie-slim`, `compose.yaml`'s `postgres:17`, the scan's
  Trivy) are pinned by digest. The `docker` and `docker-compose` entries propose new digests weekly and
  ignore majors, which are bumped by hand (a PostgreSQL major needs a dump and restore). The Dockerfile's
  Node image has an entry of its own.
- **The PostgreSQL digest** stands in `compose.yaml`, twice in `compose.quickstart.yaml` (services
  `quickstart` and `postgres`), once in `compose.quickstart.knowledge.yaml` and in `deploy/kubernetes/base/postgres.yaml`; they move in one pull
  request. The `docker-compose` entry reads every root `compose*.yaml` and rewrites each `image:` line
  of the old digest (per dependabot-core's source); the Kubernetes base's `docker` entry shares the
  multi-ecosystem group `postgres` with it. Should one stay behind, `scripts/quick-start.test.mjs` or
  `scripts/base-images.test.mjs` fails: copy the digest by hand.
- **`vscode-languageserver`** majors are ignored: it moves with the Langium release that brings it, so no
  second copy is bundled ([editor.md](../../apps/web/notes/editor.md#integration)).
- **CI-only tools'** Dockerfiles live in `ci-images/`, not `.github/`, where GitHub refused the `docker`
  entry's pull requests. kind and its node image (`KIND` in `scripts/k8s-smoke.mjs`), dbt's adapter and
  `release.yml`'s QEMU and BuildKit images are bumped by hand.
- `.github/workflows/images.yml` rebuilds the image without cache every Monday and scans it with Trivy
  ([ci-runner.md](ci-runner.md#the-weekly-image-scan)).

## What a bump needs beside the bump

| Bump | Also |
|---|---|
| Playwright | On the private archive `pnpm ci-runner up` (the runner image installs Chromium's system packages for that version) |
| Chromium, or the runner image | Perhaps the guide screenshots (`docs/img/`, compared pixel for pixel; the README's in `docs/img/readme/`) with `pnpm e2e --retake-guides`, and the BpmnView screenshot baselines from the failed e2e job's `playwright-report` ([guide screenshots](../../apps/web/notes/compose-interview-lifecycle.md), [baselines](../../apps/web/notes/e2e.md)) |
| IBM Plex | `node scripts/text-widths.mjs advances` (`scripts/text-widths.test.mjs` fails otherwise) and `node scripts/text-widths.mjs measure` (packages/views' text-width fixture; needs Chromium) |
| `onnxruntime-node` | `pnpm check-licenses` fails until somebody has looked: its `LICENSE` and `ThirdPartyNotices.txt` of the new version into `apps/knowledge/licences/onnxruntime/`, and in `parts.json` there the version, the checksums, and the parts with their versions from its `cmake/deps.txt`. A part that is not permissive needs a decision ([ADR-0054](../adr/0054-eigen-inside-onnx-runtime.md)). Then the recording of its connections (`scripts/search-model-smoke.mjs`) |
| `vscode-languageclient` | A new patch or none ([above](#overrides-and-patches)) |
| `@types/vscode`, `engines.vscode` | Both together ([apps/vscode](../../apps/vscode/CLAUDE.md)) |
