# Workspace currency

`classifyFiles` keeps the content of `c4visual.json` (`ClassifiedFiles.config`), and
`compileLinked` sets `CompanyModel.currency` from its `currency` member (`workspaceCurrency`:
three letters, upper-cased; absent for anything else, so `currencyOf` answers EUR). The
date-relative findings of the well-known properties (C4V-VAL-008, C4V-VAL-009) are not part of a
compile: `portfolioDateFindings(model, today)` of `@c4visual/model` computes them for a date the
caller passes in, so `compile` stays a pure function of the files.

## Fiscal year start and the default `time`

`compileLinked` reads the settings through `workspaceSettings(config)`: `currency` as above,
`workInstructionWarnings` as below and
`fiscalYearStart` (`workspaceFiscalYearStart`: a whole number from 1 to 12; anything else is
absent, so the model answers January, with no finding). After the merge `withMeasureTimes` fills a
measure's `time` with its fact's only date field when none is written.

## Warnings about missing work instructions

`workInstructionWarnings` (spec 1.7, ADR-0050) says which departments get C4V-DOC-006. It is the first setting
that changes findings.

- **Reading:** `workspaceInstructionWarnings(config)` gives the valid choices, departments as `org:<id>` and
  sorted. Everything else counts as not written, with no finding. Without a valid choice the model has no
  member, so older workspaces compile to the same model. The rule reads it with `model`'s
  `instructionWarningsOf`.
- **Writing:** `setInstructionWarnings(text, { company?, departments? })` answers the new text of
  `c4visual.json`; departments by plain id, `null` for "as the company". The server's admin route is its only
  caller. It is no edit operation (ADR-0022, update 2026-12-27).
  - It writes the member `workInstructionWarnings` anew, with the file's indentation and line ends, and leaves
    every other character. Unknown members inside it and departments that do not exist stay.
  - Each department stands on a line of its own in a file with line breaks, so a comparison shows them one by
    one. Changes to neighbouring lines on two branches still conflict in a merge.
  - Nothing to change answers the same text; `automatic` for a company that names nothing is nothing to
    change. Text that is no JSON object answers `undefined`: never rewrite such a file.
  - Of a member written twice the last one is changed, the one `JSON.parse` reads.
