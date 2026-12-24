# ADR-0033: Vite's SSR build bundles the Node apps

- **Status:** Accepted (records existing behaviour)
- **Date:** 2026-11-13
- **Fills in:** the Packaging row of [ADR-0010](0010-typescript-monorepo-stack.md) ("apps bundled")

## Context

[ADR-0010](0010-typescript-monorepo-stack.md) makes the internal packages source packages
(`exports` → `src/index.ts`, no build step) and bundles only the apps, but it left the bundler
open. The SPA (`apps/web`) is built by Vite, ADR-0010's frontend row. Bundles are also needed for
the apps that run on Node: the `c4visual` CLI and the server that the Docker image
runs, and the VS Code extension's Node bundles (the extension host's entry
point and the language server). Each picked the same approach, and each app's `CLAUDE.md`
describes it, but no ADR recorded it.

What a Node bundle has to do here:

- Inline the workspace packages, which ship TypeScript sources and JSON resources, not built
  JavaScript, and every third-party dependency, so the Docker image and the CLI need no
  `node_modules` at runtime.
- Leave Node built-ins as imports.
- Produce one file per entry. The server's engine version hashes the compile worker's bundle
  (`apps/server/src/model/engine-version.ts`), which must therefore contain the whole compiler.
- Stay readable in stack traces and keep the dependencies' license comments.

## Decision

The Node apps are bundled with **Vite's SSR build** (`build.ssr`, Rolldown underneath), the same
Vite the SPA uses. No second bundler (esbuild, tsup, webpack) is added. The settings, as on `main`
on 2026-11-13:

| Setting | `apps/cli` | `apps/server` | `apps/vscode` (Node bundles) |
|---|---|---|---|
| Config | `vite.config.ts` | `vite.config.ts` | `vite.config.ts` → `packaging/bundles.ts` (`nodeBundle`) |
| Entries → files | `src/main.ts` → `dist/c4visual.mjs` | `src/main.ts` → `dist/server.mjs`; `src/cli/hash-password.ts` → `dist/hash-password.mjs` (`--mode hash-password`); `src/model/compile-worker.ts` → `dist/compile-worker.mjs` (`--mode compile-worker`); `src/write/import-worker.ts` → `dist/import-worker.mjs` (`--mode import-worker`) | `src/extension.ts` → `dist/extension.cjs`; `src/server.ts` → `dist/server.cjs`; one Vite environment each, built in order by `builder.buildApp` |
| Format, target | ES module, `node24` | ES module, `node24` | CommonJS (`.cjs`, the extension host `require`s it), `node20` (VS Code 1.91, `engines.vscode`) |
| Dependencies | `ssr.noExternal: true`, `ssr.target: "node"`: everything inlined, Node built-ins imported | the same | `resolve.noExternal: true`; Node built-ins and `vscode` (the host's API, which exists only at runtime) stay `require` calls |
| Output | `codeSplitting: false`, `minify: false`, `sourcemap: false`, `reportCompressedSize: false`, `emptyOutDir: true`; banner `#!/usr/bin/env node` | `codeSplitting: false`, `minify: false`, `sourcemap: false`, `reportCompressedSize: false`; the first build empties `dist/`, the other three add to it; `envDir: false` | `codeSplitting: false`, `minify: false`, `sourcemap: false`, `reportCompressedSize: false`; the first bundle empties `dist/`; `envDir: false` |
| Beside the bundle | none (the example workspace is inlined with `import.meta.glob` and `?raw`) | `drizzle/` and `git-hook.mjs`, copied by the `c4visual:copy-runtime-files` plugin | the preview's browser bundle and the `.vsix` (`packaging/build.ts`) |

Rules shared by every Node bundle:

- **Everything inlined, Node built-ins imported.** Each app has a test that the bundle imports
  only Node built-ins (`apps/cli/test/bundle.test.ts`, `apps/server/test/bundle.test.ts`, and
  `apps/vscode/test/bundles.test.ts`, which also allows `vscode`).
- **One file per entry**, no code splitting.
- **Not minified**, no source maps: stack traces stay readable, and the license comments stay in
  the bundle.
- **No build-time environment:** `envDir: false` where a local `.env` could exist (server,
  extension); the server reads its configuration at runtime.
- **Tests stay off the bundle settings:** each app's `vitest.config.ts` is separate from its
  `vite.config.ts`. The server's `pnpm dev` and `pnpm start` run the sources, not the bundle.

## Consequences

- One bundler and one config language for the SPA, the CLI, the server and the VS Code extension;
  a Vite major bump (Dependabot) moves all of them together.
- The bundle tests catch a dependency that stays external by mistake.
- Bundles are larger than minified ones, which is fine for a server image, a CLI and a `.vsix`.
- A new Node app copies these settings; a deviation (another format, minification) is noted in its
  `CLAUDE.md` and recorded here as an Update section, or in a superseding ADR if it
  changes the approach.

## Alternatives considered

- **esbuild or tsup:** fast and mature, but a second bundler beside the Vite the SPA already
  needs, with its own plugin API for the JSON resources and the copied runtime files.
- **No bundle (`tsc` output plus `node_modules` in the image):** the internal packages have no
  build step (ADR-0010), so every package would need one, and the image would ship the whole
  dependency tree with its install layout.
- **webpack or plain Rollup:** more configuration for the same result; Vite's SSR build already
  wraps Rolldown.
