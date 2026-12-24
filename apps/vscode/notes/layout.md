# Layout

```
package.json               the extension manifest and the workspace package in one (see Rules)
language-configuration.json  comments, brackets and pairs of .c4v (as the web editor's Monaco config)
media/icon.png             the Marketplace icon (ADR-0047; notes/build-and-package.md)
src/
  index.ts                 LANGUAGE_ID, COMMANDS, BUNDLE_PATHS: the names manifest, code and packaging share
  extension.ts             activate/deactivate: a LanguageClient per checkout root (dist/server.cjs, IPC), commands,
                           the preview's requests per client (previewSource) and its checkout (clientFor)
  checkout-clients.ts      CheckoutClients (a client per root, refresh/restart/stopAll), watchCheckoutRoots
  client-options.ts        findCheckoutRoots, nestedRoots, checkoutClientOptions(root, language, roots, ignoreCase?),
                           clientName(root), FILE_EVENT_PATTERNS, CREATE_DELETE_PATTERN
  uri-converters.ts        uriConverters(root, nested, ignoreCase?): file:///<root>/<path> <-> c4visual:/<path>,
                           checkoutPath(root, uri, nested?, ignoreCase?)
  nested-roots.ts          ownedPatterns(nested, ignoreCase): the selector globs outside nested roots; otherNames,
                           isInNestedRoot, caseVariants, PATHS_IGNORE_CASE
  protocol.ts              client + server: WORKSPACE_SCHEME, isSkippedFolder, UPDATE_DEBOUNCE_MS, ServerInitOptions,
                           readInitOptions;
                           the preview's DECLARATION_AT_REQUEST, declarationKey, VIEW_REQUEST, ViewParams,
                           readCollapsed, toggledGroups, PreviewGraph, MODEL_CHANGED_NOTIFICATION,
                           PREVIEW_AUDIENCE, CHECKOUT_REF
  server.ts                the server process: startCheckoutLanguageServer on the Node connection
  object-group-by.ts       Object.groupBy where Node 20 lacks it (chevrotain needs it; rules.md)
  language-server.ts       startCheckoutLanguageServer(connection): FolderWorkspace, createCompiler, LSP
  checkout-file-system.ts  CheckoutFileSystem (the checkout in memory for Langium), checkoutUriPath
  language-texts.ts        hover labels, rename refusals, quick-fix titles, unreadable files and diagnostic texts
                           from packages/i18n
  preview-views.ts         server: PreviewViews (c4v/view: previewTarget, deriveView, layoutView), qualifiedName
  preview.ts               "C4visual: Vorschau öffnen": Preview, one webview panel beside the editor
  preview-session.ts       PreviewSession: followed and pinned declaration, collapsed groups per declaration,
                           newest answers only (no vscode)
  preview-messages.ts      extension <-> webview: PreviewState, HostMessage, WebviewMessage, isDarkTheme
  preview-html.ts          the preview's page and CSP (pure, tested)
  locale.ts                uiLocale(vscode.env.language): de for every de variant, else en
  webview/                 the preview's browser bundle: main.tsx (entry), start-preview.tsx (startPreview,
                           previewI18n), preview-app.tsx (PreviewApp), main.css (Tailwind + theme.css)
packaging/
  bundles.ts               bundleConfig: the three Vite environments and the builder's buildApp
  build.ts                 writeVsix after the builds, buildVsix(outDir) for tests, VSIX_BUDGET_BYTES;
                           generatedGrammar, shippedGrammar
  changelog.ts             extensionChangelog: the root CHANGELOG.md's release sections, links absolute
  grammar.ts               extensionGrammar: the generated TextMate grammar + text block and integer rules
  nls.ts                   manifestNls(locale): package.nls*.json from ui:vscode.manifest of packages/i18n
  vsix.ts                  packVsix: our own .vsix writer (fflate), shippedManifest, the XML parts
vite.config.ts             pnpm build: bundleConfig with writeVsix into dist/
vitest.config.ts           globalSetup test/vsix.setup.ts builds the .vsix once; vscode -> test/vscode-stub.ts
                           (the webview's test chooses jsdom in the file and imports test/dom-stubs.ts)
```
