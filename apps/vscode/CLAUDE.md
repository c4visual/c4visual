# apps/vscode

VS Code extension for `.c4v` files: language server, syntax highlighting and preview on a local
checkout of a company repo (or `examples/`), with no server connection: the skeleton and
packaging, the language server, the preview and the `.vsix`, which each stable release
publishes on the Visual Studio Marketplace
([ADR-0047](../../docs/adr/0047-vscode-extension-on-the-marketplace.md)). Quick fixes are the dsl's code actions. It never imports another app,
adds no extension-specific rules and runs no workspace code.

## Run

- `pnpm --filter c4visual-vscode build`: three Vite environments (`extension`, `server`, `webview`)
  into `dist/`, then the grammar and `dist/c4visual-vscode-<version>.vsix`.
- Packaged extension-host smoke and the wider manual checks:
  [notes/manual-smoke-in-a-real-vs-code.md](notes/manual-smoke-in-a-real-vs-code.md).

## Rules

- Package name `c4visual-vscode` (extension names can't be scoped), publisher `c4visual`, id
  `c4visual.c4visual-vscode`.
- `package.json` is both workspace package and extension manifest; its texts are `%key%`
  placeholders from `packages/i18n` (`ui:vscode.manifest.*`, root invariant 9). The build writes the
  nls files; nothing generated is committed. A new placeholder needs its key in both languages
  (`test/manifest.test.ts`). The brand word `C4visual` stays literal.
- Runtime texts come from `@c4visual/i18n` in `uiLocale(vscode.env.language)`; the preview's are
  the Editor design's `editor.preview.*`. The host takes its panel title from
  `@c4visual/i18n/editor-preview-titles`, not `getResources`.
- `engines.vscode` `^1.91.0` (what `vscode-languageclient` 11 needs) with `@types/vscode` pinned to
  `~1.91.0`: raise both together (test).
- Node 20 (VS Code 1.91's): `@types/node` `~20.x`, `lib` `ES2023` + `ES2024.String`, bundles
  `target: "node20"` (syntax only). No Node 22+ API (`fs.glob`, `process.getBuiltinModule`) and no
  other ES2024 built-in (`Object.groupBy`) in `src/`, the bundled workspace code, `packaging/` or
  `test/`; raise with `engines.vscode`. Chevrotain needs `Object.groupBy`: `src/object-group-by.ts`
  supplies it; `test/node-20.cjs` runs the bundles without what Node 20 lacks. Only exception: `test/language-client-minimatch.test.ts`
  uses Node 24's `module.registerHooks` (tests run on the repo's Node, never in VS Code).
- `vscode-languageclient`'s minimatch is overridden to `^11.0.1` and the client patched
  (`patches/vscode-languageclient@11.0.0.patch`). A client bump drops the patch or makes a
  new one (`pnpm patch`); `test/language-client-minimatch.test.ts` tells whether it is still needed.
- Runtime libraries (`vscode-languageclient`, `vscode-languageserver`, workspace packages, React,
  `react-i18next`, `i18next`) are `dependencies`; build and test tools are `devDependencies`; all
  is bundled or unused, nothing installs with the extension. `monaco-editor` is a test-only
  devDependency at `apps/web`'s exact version (raise together; VS Code's selector matcher).
- Same diagnostics as the server: the engine runs inside the language server, no
  extension-specific rules. Messages through `renderDiagnosticWith` (ADR-0029).
- May depend on dsl, engine, workspace, views, diagram-ui, model, i18n, diagnostic-text; never on
  another app (the server is written after the web worker's language server, not imported).
- Webview CSP (`previewCsp`): `default-src 'none'`; styles, fonts, images from `cspSource` (images
  also `data:`); scripts by nonce; no `unsafe-eval`, no `unsafe-inline`, no remote resources; the
  bundle uses no `eval` or `new Function` (bundles test).
- No `@vscode/vsce` (ADR-0014: `@vscode/vsce-sign` is proprietary): our own `.vsix` writer,
  deterministic (sorted entries, fixed time stamp). `[Content_Types].xml` refuses an unknown file
  extension, so the table grows deliberately. No registry tool either: `release.yml`'s job
  `extension` uploads the release's `.vsix` with `scripts/publish-extension.mjs` (plain HTTPS,
  ADR-0047).
- The Marketplace listing is `package.json` (icon `media/icon.png`, ≥ 128 px PNG, repository,
  homepage, bugs, categories, keywords, `galleryBanner`), `README.md` and the Changelog tab
  (`extensionChangelog`: the root `CHANGELOG.md` from its first `## [x.y.z]` on, links absolute;
  a turbo input of build and test); `vsixManifestXml` writes
  it as vsce does (tags ≤ 30 with `__ext_c4v`, `Links.*`, `Branding.*`, the icon asset);
  `test/manifest.test.ts` checks the metadata. The version stays the release's.
- No `node_modules` in the `.vsix` (`packVsix` refuses). It stays below `VSIX_BUDGET_BYTES`
  (2.5 MiB: the declaration templates (`@c4visual/dsl/templates`) are part of the bundled language server): a story that bundles more raises it in the same change and says why.
- The generated grammar in `packages/dsl/src/generated/` stays as Langium writes it;
  `extensionGrammar` adds the `"""` and integer rules at build time and refuses a generated
  grammar that changed shape: follow Langium, drop the step once Langium writes both.
- Notices: `THIRD-PARTY-NOTICES.txt` lists exactly the bundled npm packages (`bundleNotices` of
  `scripts/license-notices.mjs`); the SBOM `c4visual-vscode.cdx.json` comes from the same
  module set. `apps/vscode/turbo.json` names the root files the builds read.
- CI: `scripts/ci.test.mjs` pins the `verify` job's build and upload steps and reads
  the package name, the `build` script and `DIST_DIR`: change them together.
- `README.md` ships unchanged as the details page of VS Code and the Marketplace; English, links
  and images as absolute `https` URLs (no SVG image), GitHub links on `main`
  (`scripts/docs.test.mjs` checks the docs link's heading, `test/manifest.test.ts` the URLs).
- Workspace trust: `untrustedWorkspaces: { supported: true }`, `virtualWorkspaces: false`
  (`test/manifest.test.ts` pins `capabilities`). A feature that runs workspace code or reads a
  setting naming a program switches to `"limited"` with `restrictedConfigurations` or a trust check
  in the same change.
- The language server registers no file watcher of its own (`fileWatchers: []`); the client
  owns the watchers under its root.
- Tests: Vitest only, in `test/`; `test/vsix.setup.ts` builds the `.vsix` once per run;
  `vscode` is aliased to `test/vscode-stub.ts`. Compare bundle bytes with `Buffer.equals`, never a
  deep `toEqual`; a slow file boots one server and lays out each view once.

## Map

```
package.json, language-configuration.json   manifest + workspace package; .c4v comments/brackets
media/icon.png           the Marketplace icon (the favicon's paths, 256 × 256)
src/index.ts             LANGUAGE_ID, COMMANDS, BUNDLE_PATHS shared by manifest, code, packaging
src/extension.ts         activate/deactivate: a LanguageClient per checkout root, commands, preview wiring
src/checkout-clients.ts  CheckoutClients (refresh/restart/stopAll), watchCheckoutRoots
src/client-options.ts    roots, nested roots, client options, file-event patterns
src/uri-converters.ts    file:///<root>/<path> <-> c4visual:/<path>
src/nested-roots.ts      selector globs outside nested roots, case variants
src/protocol.ts          shared client/server names: scheme, init options, preview requests and types
src/server.ts            server process entry
src/object-group-by.ts   Object.groupBy for Node 20 (chevrotain)
src/language-server.ts   startCheckoutLanguageServer: FolderWorkspace, compiler, LSP
src/checkout-file-system.ts  the checkout in memory for Langium
src/language-texts.ts    hover, rename, quick-fix, unreadable-file and diagnostic texts from i18n
src/preview*.ts          preview panel, session, server-side views, messages, page + CSP
src/locale.ts            uiLocale
src/webview/             the preview's browser bundle (React, Tailwind, theme.css)
packaging/               bundles.ts, build.ts (writeVsix, budget), changelog.ts, grammar.ts, nls.ts, vsix.ts (packVsix)
vite.config.ts, vitest.config.ts   build; test setup and the vscode stub alias
```

## Notes

- [Layout](notes/layout.md): read before adding, moving or renaming a file in `src/`, `packaging/` or the configs.
- [Build and package](notes/build-and-package.md): read before changing the Vite environments, the grammar step, the `.vsix` writer, the budget, notices/SBOM, the CI artifact or `README.md`.
- [Language server on a checkout](notes/language-server-on-a-checkout.md): read before changing roots and their watchers, nested roots, URI converters, client options, case handling or the server's compile loop and texts.
- [Preview](notes/preview.md): read before changing following and pinning, `c4v/view`, collapsed groups, the extension/webview messages, the page or the theme.
- [Manual smoke in a real VS Code](notes/manual-smoke-in-a-real-vs-code.md): read before a release or when a feature it checks changes.
- [Workspace trust and virtual workspaces](notes/workspace-trust-and-virtual-workspaces.md): read before changing `capabilities` or adding anything that runs workspace code or reads a program setting.
- [Rules](notes/rules.md): the full wording of the package rules above.
- [Tests](notes/tests.md): read before changing or adding a test file; what each test file covers.
