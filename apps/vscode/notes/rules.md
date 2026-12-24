# Rules

- The package is named `c4visual-vscode`, not `@c4visual/vscode`: VS Code extension names can't be
  scoped. Publisher `c4visual`, so the extension id is `c4visual.c4visual-vscode`.
- `package.json` is both the workspace package and the extension manifest. Its texts are `%key%`
  placeholders whose texts live in `packages/i18n` (`ui:vscode.manifest.*`, root CLAUDE.md
  invariant 9); the build writes the nls files, nothing generated is committed. A new placeholder
  needs its key in both languages (test/manifest.test.ts). The brand word `C4visual` (language
  alias, command category) stays literal.
- Runtime texts come from `@c4visual/i18n` in the language `uiLocale(vscode.env.language)` picks;
  the preview's texts are the Editor design's `editor.preview.*`.
- `engines.vscode` is `^1.91.0` (what `vscode-languageclient` 11 needs); `@types/vscode` is pinned
  to that minimum (`~1.91.0`), so no newer API slips in (test). Raise both together.
- The same for Node: VS Code 1.91 runs extensions on Node 20, and the bundles' `target: "node20"`
  transpiles syntax only. So `@types/node` is pinned to `~20.x` and `lib` to `ES2023` plus
  `ES2024.String` (test; `isWellFormed`, which `packages/dsl` uses, is in Node 20's V8 11.3): no
  Node 22+ API (`fs.glob`, `process.getBuiltinModule`) and no other ES2024 built-in
  (`Object.groupBy`) in `src/` or the workspace code it bundles. The desktop's Electron 29 has a
  newer V8, but the remote server of VS Code 1.91 to 1.100 (SSH, WSL, Dev Container) is plain
  Node 20; 1.101 is the first on Node 22. Of the bundled dependencies only chevrotain 13 calls a
  built-in Node 20 lacks (`Object.groupBy`, when the server initializes), so
  `src/object-group-by.ts` supplies it, `server.ts`'s first import, and the engine minimum stays.
  `bundles.test.ts` runs both bundles with the newer built-ins removed (`test/node-20.cjs`): when a
  dependency bump fails there, supply what is missing if it is as small, else raise
  `engines.vscode` to 1.101 and drop the file. `packaging/` and `test/` share the tsconfig and keep
  to the same APIs. Raise them together with `engines.vscode`. One exception:
  `test/language-client-minimatch.test.ts` uses Node 24's `module.registerHooks` (typed in the
  file) to hand the client's own CommonJS `require("vscode")` `test/vscode-cjs-stub.cjs`; tests
  run on the repository's Node, never in VS Code.
- `vscode-languageclient`'s minimatch is overridden to `^11.0.8` and the client patched for it
  (`patches/vscode-languageclient@11.0.0.patch`, [dependencies.md](../../../docs/process/dependencies.md#overrides-and-patches)). A client bump drops the patch or makes a new one (`pnpm patch`), and
  `test/language-client-minimatch.test.ts` says whether the client still calls a method minimatch
  lacks.
- Runtime libraries (`vscode-languageclient`, `vscode-languageserver`, the workspace packages,
  React, `react-i18next`, `i18next`) are `dependencies`, build and test tools (`vite`, `fflate`,
  Tailwind, jsdom, Testing Library, the types) `devDependencies`; all of it is bundled
  or unused, nothing is installed with the extension. `monaco-editor` is a test-only
  devDependency at `apps/web`'s exact version (raise them together): its
  `editor/common/languageSelector` is VS Code's own selector matcher (`test/vscode-matcher.d.ts`
  types it).
- Same diagnostics as the server: the engine runs inside the language server; no
  extension-specific rules.
- Webview content follows VS Code's CSP rules (`previewCsp`: `default-src 'none'`; styles,
  fonts and images from the extension's own files, `cspSource`, images also `data:`; scripts by
  nonce; no `unsafe-eval`, no `unsafe-inline`); no remote resources. The webview's bundle uses no
  `eval` or `new Function` (bundles test).
- May depend on dsl, engine, workspace, views, diagram-ui, model, i18n, diagnostic-text (root
  CLAUDE.md package table); never on another app.
