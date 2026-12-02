# Workspace currency

`classifyFiles` keeps the content of `c4visual.json` (`ClassifiedFiles.config`), and
`compileLinked` sets `CompanyModel.currency` from its `currency` member (`workspaceCurrency`:
three letters, upper-cased; absent for anything else, so `currencyOf` answers EUR). The
date-relative findings of the well-known properties (C4V-VAL-008, C4V-VAL-009) are not part of a
compile: `portfolioDateFindings(model, today)` of `@c4visual/model` computes them for a date the
caller passes in, so `compile` stays a pure function of the files.

## Fiscal year start and the default `time`

`compileLinked` reads both settings through `workspaceSettings(config)`: `currency` as above and
`fiscalYearStart` (`workspaceFiscalYearStart`: a whole number from 1 to 12; anything else is
absent, so the model answers January, with no finding). After the merge `withMeasureTimes` fills a
measure's `time` with its fact's only date field when none is written.
