# Rules

- No IO, no Node or DOM APIs, no clock, no randomness. Callers (`workspace`, server, CLI, web
  worker) provide the `FileSet`. `scripts/architecture.test.mjs` checks `src`; `tsconfig.json` leaves out
  the Node types (tests use `test/tsconfig.json`, with them).
- Deterministic and idempotent: the same `FileSet` gives a deep-equal result, whatever the order
  of its entries. Sort before returning.
- An unknown `dslVersion` yields a single error diagnostic and no partial compile.
- Keep the API small and stable. The incremental compiler returns the same `CompileResult` as
  `compile` and must stay deep-equal to it (`test/incremental.test.ts`): it may skip work, never
  change a result. Merge, links and rules always run on the whole model (no incremental rules).
- The engine adds no rules of its own: domain rules live in `model`, syntax/linking checks in
  `dsl`, BPMN link checks in `bpmn`. The engine creates only the findings about the `FileSet`
  itself, which only it sees whole: C4V-FILE-005, because it decides whether to compile at all,
  and the layout findings C4V-FILE-006 and C4V-PR-008 (`layout-findings.ts`).
