# Rules

- Every key exists in both `de` and `en`, with the same interpolation params; add both in the same
  change. Keys are sorted at every level: add new keys in sorted position, never reformat files.
- German is the reference language for domain terms. Use the glossary wording (Stammdaten,
  Medienbruch, führendes System, Datengruppe, Schatten-IT, Lane). Write short, non-technical German.
  One German word per term: a BPMN lane is "Lane" everywhere, never "Bahn" (checked by
  `test/glossary.test.ts`).
- Keys are dotted and semantic (`views.landscape.title`), never the English sentence.
- A UI text that repeats a whole sentence of another key nests it with i18next's `$t(<key>)`
  instead of copying it (`proposals.review.headMissingRestore` starts with
  `$t(proposals.review.headMissing)`). Only for `ui` texts the apps render with i18next; the
  nested key must exist in the same language (checked by `test/resources.test.ts`).
- Diagnostic messages use i18next interpolation (`{{system}}`). A new code needs, in one change:
  the spec §15 row, both messages, its `diagnosticParams` entry and a fixture that raises it in
  `apps/cli/test/diagnostic-params.test.ts`.
- New DSL values: both `enums.json` and the value sets in `test/enums.test.ts`. New glossary rows:
  `docs/reference/glossary.md` and both `glossary.json`.
- No runtime logic beyond loading resources. Framework bindings (react-i18next) live in the apps.
