# API

| Export | Purpose |
|---|---|
| `locales`, `Locale`, `isLocale(value)` | `"de" \| "en"`; narrow user/browser/workspace settings |
| `namespaces`, `Namespace` | `diagnostics`, `enums`, `glossary`, `ui` |
| `resources` | `{ [locale]: { [namespace]: … } }`, the shape `i18next.init({ resources })` expects |
| `getResources(locale, namespace)` | One namespace, typed by the German resources |
| `editorPreviewTitles` (`@c4visual/i18n/editor-preview-titles`) | Isolated plain `{ de, en }` data from `ui:editor.preview.title`; no root runtime re-export, so root-only workers do not retain UI resources and the host avoids diagnostic/glossary namespaces |
| `ResourceKey<N>`, `KeyPath<T>` | Dotted keys of a namespace (`ResourceKey<"ui">` has `"nav.landscape"`) |
| `diagnosticParams`, `DiagnosticCode`, `DiagnosticParams<C>` | Params per code; typed params of one code |
| `diagnosticKeyParams`, `DiagnosticParamValue` | Params holding element keys; `string \| number \| readonly string[]` |

Render a diagnostic with `renderDiagnostic` of `@c4visual/diagnostic-text`
([ADR-0029](../../../docs/adr/0029-diagnostic-text-package.md)), the one renderer; nothing else reads
the `diagnostics` namespace or the hint texts. It does three steps:

1. Resolve every param in `diagnosticKeyParams` (a key or a list of keys) to the display name
   (Management, KeyUser) or the DSL path (Expert).
2. Join list params with `", "`, and `cycle` (C4V-ORG-001) with `" → "`. Put in the label
   `enums:<set>.<value>` for every enum param (`diagnosticEnumParams`); an unknown value stays.
3. Interpolate `diagnostics:<code>` with the params. If `params.suggestion` is set, append
   `ui:diagnostics.didYouMean` with `suggestion`; if `params.manualInterfaces` is set
   (C4V-PR-003, resolved and joined like any key list), append
   `ui:diagnostics.manualHandover` with `manualInterfaces`; for two or more interfaces
   `ui:diagnostics.manualHandoverMany` instead, each name in `ui:diagnostics.manualHandoverName`
   (the locale's quotation marks), joined with `", "`.

A new hint param is appended by that package, in the same change.
