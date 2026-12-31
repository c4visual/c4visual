# @c4visual/engine

The pure compile pipeline: `compile(fileSet) → Promise<CompileResult>`
([architecture overview §4](../../docs/architecture/overview.md#4-compile-pipeline-packagesengine)),
`createCompiler()` (the same pipeline kept up to date incrementally) and `applyOperations`, which
plans, applies and compiles a batch of edit operations
([ADR-0022](../../docs/adr/0022-semantic-edit-operations.md)). It orchestrates `dsl`, `model` and
`bpmn`; it never does IO, never adds domain rules of its own and never plans an edit itself.

## Run

- `pnpm --filter @c4visual/engine exec vitest run -u`: update the golden snapshot, deliberately,
  never blindly.

## Rules

- No IO, no Node or DOM APIs, no clock, no randomness; callers (`workspace`, server, CLI, web
  worker) provide the `FileSet`. `scripts/architecture.test.mjs` checks `src`; `tsconfig.json` leaves out
  the Node types (tests use `test/tsconfig.json`, with them).
- Deterministic and idempotent: the same `FileSet` gives a deep-equal result whatever the order of
  its entries, and the result round-trips through JSON. Sort before returning. `CompileStats` hold
  counts only, no timings.
- An unknown `dslVersion` yields a single error diagnostic (C4V-FILE-005) and no partial compile.
- Keep the API small and stable. `test/index.test.ts` pins the main entry's runtime exports: a
  change there is deliberate and updates [Public API](notes/public-api.md).
- The incremental compiler returns the same `CompileResult` as `compile` and must stay deep-equal
  to it (`test/incremental.test.ts`): it may skip work, never change a result. Merge, links and
  rules always run on the whole model (no incremental rules).
- The engine adds no rules: domain rules live in `model`, syntax/linking checks in `dsl`, BPMN link
  checks in `bpmn`. It creates only the findings about the `FileSet` as a whole: C4V-FILE-005 and
  the layout findings C4V-FILE-006 and C4V-PR-008 (`layout-findings.ts`).
- `applyOperations` plans nothing itself: `dsl` plans each operation (the engine passes the BPMN
  step order as a hint, since `dsl` reads no BPMN), the engine applies, relinks, compiles once and
  diffs with `diagnosticsDelta` of `model`. All or nothing; a planner bug throws.
- Interview context (`ApplyOptions.interview`, the department) is trusted server session context,
  never client request fields; there is no caller-created-path allowlist, and a file existing in an
  overlay is no proof of draft ownership. Ordinary worker requests strip it.
- `@c4visual/engine/classify` is the lightweight path-only entry: it must not import the DSL root
  or evaluate Langium (it uses `@c4visual/dsl/source-files`); `test/light-classify.test.ts` checks
  that boundary.
- Date-relative findings (C4V-VAL-008, C4V-VAL-009) are never part of a compile; `compile` stays a
  pure function of the files (ADR-0009).
- Process drafts write neither git nor SQL and call no provider; scope is not authorization (the
  server authorizes every final planned path), and server code must not import this engine runtime
  on its main thread (it goes through the worker bridge).
- `planHash` is SHA-256 written out in `plan-hash.ts` (Web Crypto is async and missing outside
  secure contexts); keep it free of Node dependencies.
- Tests live in `test/*.test.ts` with small `FileSet` fixtures (`test/helpers.ts`); only tests read
  files (`node:fs`). The golden test compiles `examples/muster-fertigung` and asserts exactly
  the diagnostics its README lists: change the example, README and snapshot together.
  `test/spec-example.test.ts` compiles the example of spec §17, `test/spec-example-1-2.test.ts`
  the one of spec §18, `test/spec-example-1-3.test.ts` and `test/spec-example-1-4.test.ts` the one of
  §19, `test/spec-example-1-5.test.ts` the one of §20 and `test/spec-example-1-6.test.ts` the one of §21
  (its `markdown` blocks are the documents' texts) with zero diagnostics: a language change
  that adds a finding there updates the spec's example in the same change.
- `test/demo-layer.ts` and the server's demo loader share the patch reader;
  `apps/server/test/demo-patch-reader.test.ts` fails when they disagree: change them
  together.
- A slow test does less work: compile or plan once in `beforeAll` and check one thing per case,
 instead of a higher timeout.

## Map

```
src/
  index.ts                       main entry
  classify.ts                    classifyFile, FileKind, WORKSPACE_CONFIG_FILE (also the /classify entry)
  workspace-config.ts            checkDslVersion, SUPPORTED_DSL_VERSIONS (C4V-FILE-005), workspaceSettings
  starter-workspace.ts           starterWorkspace: c4visual.json and the company
  scaffold.ts                    scaffoldFiles, identifierOf: a new workspace
  compile.ts                     compile, CompileResult, CompileStats; classifyFiles, compileLinked
  compiler.ts                    createCompiler (incremental compile)
  step-names.ts                  BPMN flow-node names for unnamed steps (internal)
  step-sequences.ts              BPMN order and lanes per process (internal)
  layout-findings.ts             C4V-FILE-006, C4V-PR-008 (internal)
  apply-operations.ts            applyOperations and its result types; composeRenames
  exchange-texts.ts              exchangeTexts: a workspace with other words (#1027)
  operation-summary.ts           summarizeOperation
  plan-hash.ts                   planHashOf, sha256Hex
  process-draft.ts               planProcessDraft, planProcessDiagram, validateProcessDraftResult
  process-diagram-description.ts DSL-only linear intent for planProcessDiagram (internal)
```

## Notes

- [Owns](notes/owns.md): read before changing what the engine is responsible for (file
  classification, the `dslVersion` check, the shared Langium workspace, orchestration, `FileSet`).
- [Rules](notes/rules.md): the package's original rules section, in full.
- [Public API](notes/public-api.md): read before changing any export: `compile`, `CompileResult`,
  `createCompiler`/`Compiler`/`CompilerChange`, `applyOperations`/`ApplyOptions`/`ApplyResult`,
  `plannedDeclarations`,
  `planHashOf`, `summarizeOperation`, `classifyFile`, `checkDslVersion`, `starterWorkspace`,
  `closestAllowedValue`.
- [Structured process drafts](notes/structured-process-drafts.md): read before changing
  `planProcessDraft`, `planProcessDiagram`, `validateProcessDraftResult`, draft paths, limits,
  ownership and open points.
- [Behavior](notes/behavior.md): read before changing the pipeline order, C4V-FILE-005/006 and
  C4V-PR-008 details, BPMN step names and sequences, applying operations and lazy hints, summaries,
  `planHash` or the incremental compile.
- [Layout](notes/layout.md): the source files and what each exports.
- [Tests](notes/tests.md): read before changing the golden, demo-layer, determinism, incremental,
  apply-operations or process-draft tests.
- [Workspace currency](notes/workspace-currency.md): read before changing how
  `c4visual.json`'s `currency` reaches `CompanyModel.currency`.
