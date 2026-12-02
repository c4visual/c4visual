# ADR-0029: Diagnostic text in its own package

- **Status:** Accepted
- **Date:** 2026-11-05
- **Amends:** the architecture map of [ADR-0010](0010-typescript-monorepo-stack.md) (root
  `CLAUDE.md`); follows [ADR-0011](0011-i18n-de-en.md) (diagnostics carry a code and params, the
  text comes from `packages/i18n`)

## Context

A diagnostic carries a stable code and params, never text (ADR-0011). Turning it into a sentence
takes a few steps: resolve the element keys among the params to what the reader sees (display
names for Management and KeyUsers, DSL paths for Experts), resolve step ids, join lists (`cycle`
with arrows), interpolate `diagnostics:<code>`, and append the hint texts `ui:diagnostics.didYouMean`
(a `suggestion`) and `ui:diagnostics.manualHandover` (`manualInterfaces` on C4V-PR-003).

Three copies of these steps grew: `packages/mcp` (`format/diagnostics.ts`), `apps/cli`
(`report.ts`) and `apps/web` (`features/diagnostics/render.ts`, through i18next). They drifted:
only the web resolved step ids, and none appended `manualHandover` once C4V-PR-003 gained the hint.
More readers need the same text: the server's git push report and the browser language
worker. They need one implementation.

None of the existing packages is a good home:

- `packages/i18n` is plain data plus a typed loader, with no logic (its `CLAUDE.md`).
- `packages/model` holds the `Diagnostic` type but cannot import `packages/i18n`.
- `packages/views` (view graphs and ELK layout), `packages/mcp` (MCP tools), `packages/api-contract`
  (zod schemas) and `packages/engine` (the compile pipeline) each have another job, and none of
  them is a dependency of all of mcp, cli, web and server.

## Decision

- **New isomorphic package `packages/diagnostic-text`** (`@c4visual/diagnostic-text`). It depends on
  `packages/model` (types, `parseElementKey`) and `packages/i18n` (resources,
  `diagnosticKeyParams`) only, has no runtime dependencies of its own and, like `model`, `dsl`,
  `bpmn`, `engine` and `views`, uses no Node or DOM APIs.
- It owns **`renderDiagnostic(diagnostic, locale, resolveKey, options?)`**, the one renderer of
  diagnostic text. The caller says how element keys read (`resolveKey`; `dslPath` for Experts and
  the CLI) and, optionally, step ids (`resolveStep`); the package does the rest from the
  `packages/i18n` resources. `messageParams` exposes the resolved interpolation values.
- **Texts can come from outside.** `diagnosticTexts(locale)` collects what a message is made of
  (the `diagnostics` templates and the two hint texts) as plain data, and
  `renderDiagnosticWith(diagnostic, texts, resolveKey, options?)` renders over it;
  `renderDiagnostic` is the two combined. A browser worker (the web's working-copy worker)
  gets the texts from its page and calls only `renderDiagnosticWith`, so its bundle leaves the
  resources of both locales out. It is still the same renderer, not a second one.
- `packages/mcp`, `apps/cli`, `apps/web` and `apps/server` may depend on it. Nothing else reads the
  `diagnostics` namespace or the hint texts; `scripts/diagnostic-renderer.test.mjs` checks that.
- The web renders diagnostic text with it too, not with i18next: the resources are the same
  objects i18next is initialised with, so the text is identical, and the language comes from the
  current locale.

## Consequences

- A new hint param or a new joining rule changes one file, and every channel shows it at once.
- `packages/i18n` stays plain data; its `CLAUDE.md` points rule authors and apps to this package.
- One more package in the monorepo (package.json, tsconfig, `CLAUDE.md`, a row in the
  architecture map). The transit chain of `turbo.json` covers it without changes.
- Tests that mark i18next resources to find hard-coded strings in the web cannot mark diagnostic
  messages any more; they compare them with the shared renderer's output instead.

## Alternatives considered

- **Renderer in `packages/i18n`:** the natural owner of the templates, but it would end the rule
  that i18n is data only, and every consumer of the resources would load rendering logic.
- **Renderer in `packages/model` with the templates passed in:** model cannot import i18n, so every
  caller would still look up templates and hint texts itself: the duplication this ADR removes.
- **Renderer in `packages/views` or `packages/mcp`:** wrong responsibility; the server would depend
  on views (and elkjs) or the web on the MCP package to render a sentence.
- **Keep three renderers and test them against each other:** keeps the drift risk and the triple
  change for every new hint.
