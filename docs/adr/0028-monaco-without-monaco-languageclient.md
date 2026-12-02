# ADR-0028: Monaco integration without monaco-languageclient

- **Status:** Accepted
- **Date:** 2026-11-05
- **Amends:** [ADR-0010](0010-typescript-monorepo-stack.md) (the DSL row: "Monaco +
  monaco-languageclient in the browser")

## Context

Experts have a browser editor ([ADR-0007](0007-editing-dsl-and-guided-forms.md)): Monaco
with the Langium language server ([ADR-0002](0002-own-dsl-with-langium.md)) in a Web Worker.
ADR-0010 named monaco-languageclient (TypeFox) as the bridge. Since version 2 it is built on
`@codingame/monaco-vscode-api`, which runs VS Code's workbench services in the browser.

The editor has to work within the existing rules:

- the server's Content-Security-Policy (`apps/server/src/web/security-headers.ts`): no
  `unsafe-eval`, no `wasm-unsafe-eval`, workers from the app's own origin only (no `blob:`);
- the licence policy ([ADR-0014](0014-mit-license-dependency-policy.md): no GPL or LGPL);
- an initial bundle without editor code, and an editor that loads in reasonable time from a
  self-hosted server;
- tests that run without a browser where possible (CI on shared runners,
  [ADR-0020](0020-self-hosted-ci-runners.md)).

The spike (branch `spike/258-monaco`) built both options on a lazy route, served by
`apps/server` under the production CSP, with the Langium server in a module worker. It checked
diagnostics, completion, a definition in another file and the German UI in Playwright. Full numbers
are on the issue:

| | (a) monaco-languageclient 11.0.3 on @codingame/monaco-vscode-api 37.6.1 | (b) monaco-editor 0.57.0 + thin client |
|---|---|---|
| CSP | passes, with workarounds (own `getWorker`, own worker for `LcWorker`) | passes with `getWorker` |
| Licences | **fails:** `jschardet` (LGPL-2.1+) is a dependency of monaco-vscode-api and ships in the build | passes (all MIT) |
| gzip on first open (editor + workers) | 2,846 KiB in 32 files | 1,307 KiB in 12 files |
| `dist/` | 52.0 MB, 337 assets (14 language packs, TextMate wasm, extension host, service worker) | 10.1 MB, 66 assets |
| Without a browser | no (jsdom: about 39 s import, then `initialize` fails) | the protocol client runs in Vitest against the real server |

## Decision

- The browser editor uses **monaco-editor** (Microsoft, MIT), the standalone ESM build, without
  monaco-languageclient and without `@codingame/monaco-vscode-*`.
- A **thin LSP client of our own** connects it to the language server worker over
  `vscode-languageserver-protocol` / `vscode-jsonrpc` (browser message reader and writer on the
  worker). It has two parts. The protocol half (document sync, requests, published diagnostics)
  has no Monaco and no DOM imports. The Monaco half maps LSP results to Monaco providers and markers.
  It implements only the features the editor stories need.
- Workers are files: Monaco's editor worker is a Vite `?worker` import returned from
  `MonacoEnvironment.getWorker`, never `getWorkerUrl`, which makes Monaco bootstrap the worker from
  a `blob:` URL. The language server is
  `new Worker(new URL("…worker.ts", import.meta.url), { type: "module" })`.
- Highlighting comes from Langium's generated Monarch grammar (TextMate needs oniguruma, which
  needs `wasm-unsafe-eval`).
- German UI: monaco-editor's own message file (`monaco-editor/nls/lang/de`), loaded before the
  Monaco modules. Changing the language reloads the editor.

## Consequences

- No LGPL code in the build, and less than half the download. The editor chunk graph and both
  workers are each a few files that the bundle guard (editor-bundle-guard) can budget.
- We own a small client (about 300 lines in the spike). Each new LSP feature (hover, references,
  rename, code actions) is a mapping we write and test ourselves. Monaco's own provider API and
  LSP both stay stable, so the mappings are plain functions with unit tests.
- The protocol half is tested in Vitest against the real language server over in-memory streams,
  without a browser. Monaco itself is covered by the E2E suite, and jsdom tests stub the surface.
- Cross-file navigation is ours too: Monaco's `registerEditorOpener` opens another file's model in
  the editor (the file tree and tabs decide what that means).
- No VS Code workbench features (extension host, settings UI, TextMate themes). The editor is a
  code editor inside the app, styled from the `--c4v-*` tokens.
- The codicon font that Monaco ships is CC-BY-4.0 upstream (`@vscode/codicons`). It is to be
  allowed separately (ADR-0027, adr-codicon-licence); `monaco-editor` is added only after
  ADR-0027 is accepted. Monaco stays either way.
- monaco-editor follows VS Code's monthly releases. A Monaco upgrade re-runs the editor E2E suite
  under the CSP.

## Alternatives considered

- **monaco-languageclient (ADR-0010's choice):** it fails the licence policy through `jschardet`
  (LGPL-2.1+) in `@codingame/monaco-vscode-api`. It is also more than twice the size, needs CSP
  workarounds, and cannot be tested without a browser. Removing `jschardet` with an override would
  break the files service that loads it. It would also patch a dependency we do not own.
- **Microsoft's `MonacoLspClient`** (in monaco-editor 0.57): only reachable through the main
  entry, which also loads every bundled language and the TypeScript, CSS, HTML and JSON services.
  It is young and not separately versioned. We can revisit it once it is its own package.
- **CodeMirror 6 with an LSP client:** smaller, but a different editor from the one ADR-0007 and
  the roadmap name. It would need the maintainer's decision and its own ADR.
