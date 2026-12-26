# @c4visual/diagnostic-text

The one renderer of diagnostic messages ([ADR-0029](../../docs/adr/0029-diagnostic-text-package.md)). `packages/mcp`, `apps/cli`, `apps/web` and `apps/server` call it; they only say how element
keys (and step ids) read for their audience. Isomorphic: no Node or DOM APIs, no IO, no runtime
dependencies besides `@c4visual/model` and `@c4visual/i18n`.

## Public API

Everything is exported from `src/index.ts`; `test/index.test.ts` pins the runtime exports.

| Export | Purpose |
|---|---|
| `renderDiagnostic(diagnostic, locale, resolveKey, options?)` | The message in `"de"` or `"en"` |
| `renderDiagnosticWith(diagnostic, texts, resolveKey, options?)` | The same over `DiagnosticTexts` the caller holds (a browser worker, from its page) |
| `diagnosticTexts(locale)` | `DiagnosticTexts`: the `diagnostics` templates, `didYouMean`, `manualHandover`, `manualHandoverMany`, `manualHandoverName` and `enums` (only the sets `diagnosticEnumParams` names), plain data |
| `messageParams(diagnostic, resolveKey, options?)` | The interpolation values, every param as text (enum params as their value) |
| `dslPath(key)` | `element:erp.pps` → `erp.pps`; other text as it is (the Expert and CLI `resolveKey`) |
| `STEP_PARAMS` | `fromStep`, `step`, `toStep`: params holding step ids |
| `ResolveKey`, `ResolveStep`, `RenderDiagnosticOptions`, `RenderableDiagnostic`, `DiagnosticTexts` | Types |

```ts
renderDiagnostic(diagnostic, "de", dslPath);                                  // Expert, CLI
renderDiagnostic(diagnostic, locale, (key) => displayName(model, key));       // MCP
renderDiagnostic(diagnostic, locale, labels.element, { resolveStep: labels.step }); // web
renderDiagnosticWith(diagnostic, render.texts, labels.element, { resolveStep: labels.step }); // web worker
```

`renderDiagnostic(d, locale, …)` is `renderDiagnosticWith(d, diagnosticTexts(locale), …)`. Only
`diagnosticTexts` reads the resources, so a bundle that calls `renderDiagnosticWith` alone leaves
the resources of both locales out: the web's working-copy worker gets its texts from the page
(`apps/web/CLAUDE.md`, "Working copy") and stays within its gzip budget.

## What it does

1. Every param in `diagnosticKeyParams` (a key or a list of keys) goes through `resolveKey`; step
   params (`STEP_PARAMS`) through `options.resolveStep(process, step)`, where `process` is the
   diagnostic's `process` param, else its target (default: the id as it is). Text params and
   numbers stay as they are, except `id`: C4V-ID-001 passes the duplicate declaration's key, which
   is printed as its DSL path for every reader (`element:erp` → `erp`).
2. Lists are joined with `", "`, `cycle` (C4V-ORG-001) with `" → "`. Every enum param of
   `diagnosticEnumParams` (`packages/i18n`) becomes its label `enums:<set>.<value>` from
   `DiagnosticTexts.enums` (the `reason` of C4V-PR-007: `enums:bpmnParseError`); a value the
   set does not have stays as it is. The label's own placeholders are filled first (the `file` of
   C4V-DOC-001).
3. `diagnostics:<code>` is interpolated (`{{param}}`); an unknown code renders as the code, a
   placeholder without its param stays as written.
4. Hints are appended, separated by a space: `ui:diagnostics.didYouMean` when `suggestion` is a
   string, then `ui:diagnostics.manualHandover` when `manualInterfaces` (C4V-PR-003) lists
   one interface, or `ui:diagnostics.manualHandoverMany` when it lists several: each name in
   `ui:diagnostics.manualHandoverName` (the locale's quotation marks), joined with `", "`.

`resolveKey` is also called for keys that do not resolve (REF errors), so it needs a fallback,
typically `dslPath`.

## Rules

- Nothing outside this package and `packages/i18n` reads the `diagnostics` namespace or the hint
  texts (`didYouMean`, `manualHandover`); `scripts/diagnostic-renderer.test.mjs` fails otherwise.
  A new hint param of `packages/i18n` is appended here, in the same change.
- Pure and deterministic: same diagnostic, locale and resolvers → same text. No i18next: the web
  renders with the resources i18next is initialised with, so the text is the same.

## Tests

`test/render.test.ts`: key and step resolution, joining, both hints in de and en, enum params
(every C4V-PR-007 reason in de and en, unknown values), unknown codes, missing params, no
prototype lookups. Each consumer has a test that its messages come from here
(`packages/mcp/test/format-diagnostics.test.ts`, `apps/cli/test/report.test.ts`,
`apps/web/test/diagnostics-render.test.ts`).
