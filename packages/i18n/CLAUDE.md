# @c4visual/i18n

Translation resources (German + English) for the UI, diagnostics, enums and the glossary
([ADR-0011](../../docs/adr/0011-i18n-de-en.md)). Plain data plus a typed loader; no runtime
dependencies and no runtime logic beyond loading resources. Framework bindings (react-i18next) live
in the apps.

## Rules

- Every key exists in both `de` and `en`, with the same interpolation params; add both in the same
  change. Keys are sorted at every level: add new keys in sorted position, never reformat files.
- Keys are dotted and semantic (`views.landscape.title`), never the English sentence.
- German is the reference language for domain terms: use the glossary wording (Stammdaten,
  Medienbruch, führendes System, Datengruppe, Schatten-IT, Lane), short and non-technical. One German
  word per term: a BPMN lane is "Lane", never "Bahn" (`test/glossary.test.ts`).
- German addresses the user with **Sie/Ihr**, the interview included; `test/resources.test.ts`
  guards against informal pronouns, plain imperatives need manual review.
- Model-owned names, URLs and historical participant/model text stay literal, never translated; the
  locale changes only controls and deterministic texts.
- A UI text that repeats a whole sentence of another key nests it with `$t(<key>)` instead of
  copying it; only in `ui` texts the apps render with i18next, the nested key must exist in
  the same language (`test/resources.test.ts`). No cross-namespace nesting.
- A renamed label also changes the guides that name it, in English and German
  (`scripts/docs-labels.test.mjs`).
- Each `ui.json` top-level section belongs to one package or app; a new section gets a row in the
  section table of [Layout](notes/layout.md) in the same change.
- Diagnostic messages use i18next interpolation (`{{system}}`). A new code needs, in one change: the
  spec §15 row, both messages, its row in `docs/reference/diagnostics.md` (`scripts/docs.test.mjs`),
  its `diagnosticParams` entry and a fixture that raises it in
  `apps/cli/test/diagnostic-params.test.ts`.
- `diagnosticParams` is the spec of `Diagnostic.params` (`packages/model` cannot import this
  package): rules provide exactly those params plus the optional hint params; no param may be an
  i18next option name (`count`, `context`, …). Value conventions in
  [Diagnostic params](notes/diagnostic-params.md).
- Only `renderDiagnostic` of `@c4visual/diagnostic-text` reads the `diagnostics` namespace and the
  hint texts ([ADR-0029](../../docs/adr/0029-diagnostic-text-package.md)); a new hint param is
  appended there in the same change.
- New DSL values: both `enums.json` and the value sets in `test/enums.test.ts`. New glossary rows:
  `docs/reference/glossary.md` and both `glossary.json`.
- `@c4visual/i18n/editor-preview-titles` stays a separate subpath with no root re-export, so
  root-only workers do not retain UI resources.
- Tests live in `test/*.test.ts`; they read the spec and `docs/reference/glossary.md` at test time. What
  they fail on: [Tests](notes/tests.md).

## Map

```
src/
  index.ts                  loader API and key types (locales, namespaces, resources, getResources)
  diagnostic-params.ts      params per diagnostic code: the contract for rule authors
  editor-preview-titles.ts  isolated { de, en } data of ui:editor.preview.title (subpath export)
  locales/{de,en}/
    ui.json                 UI texts, one top-level section per owner
    diagnostics.json        one message per code of spec §15
    enums.json              labels of the DSL value sets and element kinds
    glossary.json           terms of docs/reference/glossary.md
test/                       diagnostics, enums, glossary, resources tests + helpers
```

## Notes

- [Layout](notes/layout.md): read before adding a file or a `ui.json` section, or changing who owns
  a section (the full section/owner table, case-twin refusals, palette element hints).
- [API](notes/api.md): read before changing an export or the three steps of rendering a diagnostic.
- [Diagnostic params](notes/diagnostic-params.md): read before adding or changing a diagnostic's
  params (element, text, step, enum and count conventions; SYN-001/003/004, PR-007, PR-009).
- [AI settings administration](notes/ai-settings-administration.md): read before changing
  `ui.admin.aiSettings.*`, the connection check texts or its audit sentence.
- [Local accounts (ADR-0038)](notes/local-accounts.md): read before changing
  `ui.admin.localAccounts.*`, `ui.account.password.*` or the sign-in's new-password texts.
- [Rules](notes/rules.md): the original rule list, condensed above.
- [Tests](notes/tests.md): read before changing a test or the interview data notice and answer
  texts (`interview.dataNotice.counting`, `interview.answer.*`).
- [Interview review evidence](notes/interview-review-evidence.md): read before changing
  `ui.interview.evidence.*` or `ui.proposals.interview.*`.
- [Interview chat and confirmation](notes/interview-chat-and-confirmation.md): read before
  changing `ui.interview.chat` or `ui.interview.confirmation`.
- [Help-reader chrome](notes/help-reader-chrome.md): read before changing `ui.shell.help` or
  the static help reader's texts.
- [Form of address](notes/form-of-address.md): read before changing German address wording
  or its guard in `resources.test.ts`.
- [Release-review vocabulary](notes/release-review-vocabulary.md): read before changing
  Key-User finding tooltips, heatmap property labels or the interview open-point captions.
- [Expert preview/link/setup polish](notes/expert-preview-link-setup-polish.md): read before
  changing `editor.preview`'s legend/large-canvas keys, `explore.element.link` or
  `account.created.oauth`.
- [Interface detail facts](notes/interface-detail-facts.md): read before changing
  `ui.explore.element.fact.interfaces`, `ui.bpmn.keyboardHint`, `ui.editor.status.tabFocus`,
  `edit.preview.ready` or `ui.scenarios.archived.*`.
