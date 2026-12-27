# Build and package (`pnpm --filter c4visual-vscode build`)

- `vite build --configLoader runner` (the module runner loads the config, so the packaging can
  import the workspace packages' TypeScript sources) runs three Vite environments in order
  (`packaging/bundles.ts`): `extension` → `dist/extension.cjs` and `server` → `dist/server.cjs`
  (SSR builds as CommonJS for the extension host and its Node child process, every dependency
  inlined, only Node built-ins and `vscode` left as `require`, target `node20`, not minified), then
  `webview` → `dist/webview/main.js` and `main.css` (fixed names, no HTML: the extension writes
  the page with its CSP nonce) and IBM Plex's 21 woff2 files under their own names (`base: "./"`
  makes the style sheet's `url()`s relative; `assetsInlineLimit: 0`, no `data:` font). The webview
  build runs `@tailwindcss/vite` on `src/webview/main.css`. Then `writeVsix` writes `@c4visual/dsl/textmate` (the generated
  TextMate grammar) through `extensionGrammar` to `dist/c4visual.tmLanguage.json` and
  writes `dist/c4visual-vscode-<version>.vsix`.
- **The grammar:** Langium's generated TextMate grammar knows comments, keywords and
  `"…"` only: a `"""` text block came out as three strings (a `"` inside ended one), and `INT`
  had no scope. `packaging/grammar.ts` (`extensionGrammar`) adds two rules to what the build
  ships, the generated file under `packages/dsl/src/generated/` stays as Langium writes it (root
  CLAUDE.md): `string.quoted.triple.c4visual` (`"""` to the first `"""`, across lines, no
  escapes, as the `TEXT_BLOCK` terminal) right before the `"…"` rule, since TextMate takes the
  first rule that matches at a position, as the lexer takes `TEXT_BLOCK` before `STRING`; and
  `constant.numeric.integer.c4visual` (`[0-9]+`, so an id's digits stay out). It refuses a
  generated grammar without exactly one `string.quoted.double.c4visual` rule or with one of the
  two scopes already: a Langium change the step has to follow (drop it once Langium writes both).
- **Our own `.vsix` writer, no `@vscode/vsce`** (ADR-0014: its dependency `@vscode/vsce-sign` is
  proprietary). A `.vsix` is a zip: `extension.vsixmanifest`
  (identity, engine, license asset and the listing, as vsce writes it: tags from the keywords,
  the language ids and `__ext_c4v`, at most 30; the `Links.*` properties from `repository`,
  `bugs` and `homepage`; `Branding.Color`/`Theme` from `galleryBanner`; `<Icon>` and the asset
  `Microsoft.VisualStudio.Services.Icons.Default` for `media/icon.png`, the asset
  `Microsoft.VisualStudio.Services.Content.Changelog` for `CHANGELOG.md`; ADR-0047),
  `[Content_Types].xml` (one type per file extension; an unknown extension is refused, so the
  table grows deliberately; `.woff2` for the preview's fonts) and `extension/…`: `package.json` (`shippedManifest`: without
  `private`, `type`, `exports`, `scripts`, `dependencies`, `devDependencies`), `package.nls.json`
  (en) and `package.nls.de.json` (de), `language-configuration.json`, `media/icon.png` (`.png`
  in the content types), `CHANGELOG.md` (see below), `LICENSE.txt` (the repository's LICENSE), `THIRD-PARTY-NOTICES.txt` and the files in `dist/` (all of `dist/webview/`). Deterministic: sorted
  entries and a fixed time stamp.
- **No `node_modules` in the `.vsix`:** everything the extension runs is bundled; `packVsix`
  refuses such a path. The `.vsix` stays below `VSIX_BUDGET_BYTES` (2.75 MiB, raised from 2.5 MiB when the texts of the web app, bundled in the server and in the webview, passed it with #568, from 2.25 MiB when the declaration templates pushed the language server past it, before that from 2 MiB; about 1.8 MB with the preview:
  ELK in the server, React and React Flow in the webview, IBM Plex): a story that bundles more
  raises it in the same change and says why. The host uses `editorPreviewTitles` of
  `@c4visual/i18n/editor-preview-titles` for its panel title, rather than `getResources`:
  the isolated entry keeps its UI projection out of root-only compiler workers; requesting the whole
  resource map there retained diagnostic and glossary texts the host never reads. The language
  server and webview still load their full resources. The host build projects the exact resolved
  `editor-preview-titles.ts` leaf entry to its two canonical localized strings
  (`previewTitleData`): large JSON imports otherwise remain opaque JSON.parse blobs and
  retain web-only import text. The transform runs only for the `extension` environment; the
  fallback source module, all preview logic, minification and the budget stay unchanged.
  `test/bundles.test.ts` checks both titles and absence of unused web-only text.
- **Notices:** `THIRD-PARTY-NOTICES.txt` lists the npm packages whose modules the bundles contain
  (Rolldown's `moduleIds`, and the source files of emitted assets, so IBM Plex's OFL-1.1 fonts
  (ADR-0019) are listed too → `bundleNotices` of `scripts/license-notices.mjs`, the helper that the
  Docker image's `scripts/third-party-notices.mjs` shares and the CLI bundle uses too).
  The workspace's own packages are covered by LICENSE. `scripts/sbom.mjs` also writes
  `c4visual-vscode.cdx.json` inside the `.vsix` and beside it in `dist/`, from the
  exact same module set. `test/vsix.test.ts` checks inventory equality, the sidecar and the
  unchanged package budget. `apps/vscode/turbo.json` names the root files these builds read.
- **CI artifact:** on `main` the `verify` job of `.github/workflows/ci.yml` runs this
  build after every check and uploads `dist/*.vsix` as the artifact `c4visual-vscode` (7 days).
  `scripts/ci.test.mjs` pins those steps and reads the package name, the `build` script and
  `DIST_DIR`: change them together. How Experts get, install and use it:
  [the Expert tools guide, "VS Code"](../../../docs/model/expert-tools.md#3-vs-code); how admins
  roll it out: [git-and-mirror.md, "VS Code extension"](../../../docs/operate/git-and-mirror.md#vs-code-extension).
  The manual real-VS-Code smoke: [manual smoke](manual-smoke-in-a-real-vs-code.md).
- **Marketplace (ADR-0047):** a stable release's `.vsix` (the release asset, checked against the
  signed `SHA256SUMS`) goes to the Visual Studio Marketplace from `release.yml`'s job
  `extension` (`scripts/publish-extension.mjs`, plain HTTPS, Trusted Publishing, no vsce). The
  listing comes from the `.vsix` alone, so every release updates it: change it in
  `package.json`, `README.md`, `media/icon.png` or the root `CHANGELOG.md`.
  The icon is the favicon's paths (`apps/web/public/favicon.svg`) in the light `brand-mark`
  `#0891a3` on a transparent 256 × 256 square, viewBox widened by 50 units on every side
  (`126 118 1002 1002`), drawn in Chromium; a logo change redraws it the same way.
- **`CHANGELOG.md`:** the Marketplace's Changelog tab. `packaging/changelog.ts`
  (`extensionChangelog`) writes it at build time from the root `CHANGELOG.md`: a short heading,
  then the release sections from the first `## [x.y.z]` heading on (the file's template preamble,
  the Unreleased section and HTML comments such as the release template at the end left out),
  every relative link, inline or a reference definition, made an absolute GitHub link on `main`
  (an anchor of the file itself into `CHANGELOG.md#…`), the rule of the README's links.
  Deterministic; the root file is a turbo input of `build` and `test` (`apps/vscode/turbo.json`).
  About 15 KB compressed in the `.vsix`.
- **`README.md`:** `apps/vscode/README.md` ships unchanged as `extension/README.md`
  and is the details page of the Marketplace and the one VS Code shows after "Install from
  VSIX…" (VS Code reads the extension folder's `README.md`; `extension.vsixmanifest` names it as the asset
  `Microsoft.VisualStudio.Services.Content.Details`, as vsce does). English (ADR-0011: Expert docs);
  its links are absolute GitHub URLs on `main` (a release tag later), since a relative link
  leads nowhere inside VS Code, and an image would have to be an `https` PNG or JPEG (the
  Marketplace refuses SVG images; `test/manifest.test.ts` checks both). `scripts/docs.test.mjs` checks that its link into the docs names a
  heading of the page it opens; `test/vsix.test.ts` that the file ships.
