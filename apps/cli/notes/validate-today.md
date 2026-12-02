# `validate --today`

`validate` adds the date-relative findings of the well-known properties
(`portfolioDateFindings`, C4V-VAL-008 and C4V-VAL-009) to the compile's diagnostics, for
`--today <YYYY-MM-DD>` or, without it, the local date of `CliIo.now` (the system clock in
`processIo`; `runCli` of the tests fixes it to 2026-11-14 unless a test passes `now`). The
`--json` document names the date as `today`. `build`, `diff` and `mcp` print the compile alone.
`test/today.test.ts` covers the option; `test/bundle.test.ts` runs the built CLI with the real
clock, so the example's dates must not fall due (examples/CLAUDE.md).
