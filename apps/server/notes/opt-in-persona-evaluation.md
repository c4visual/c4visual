# Opt-in persona evaluation

`pnpm eval-interview --help` describes the private source-only runner under `ai/eval/persona-*`.
No production route/bundle imports it. All live cost/model/token/turn/time arguments are explicit;
CI and missing acknowledgement refuse before reading the one named key variable, and so does a
`--max-turns` below a selected persona's answer count (one participant turn per answer). Require clean
versioned source (no changed tracked file, and no untracked or ignored file in the fixture folder,
which the fixture reader reads from the working tree: `sourceDirty`) and the actual installed locked SDK; never discover a demo/installation key or
run a paid evaluation while implementing/tests. Concrete SDK/local-HTTP injection is test-only.

The owned serial PGlite/Git/app runtime uses real authenticated routes, worker plans, ledger and
canonical submission proof. It is not cross-process PostgreSQL evidence. Three independent runs
per persona keep every outcome, raw category matching and null-aware statistics. An abort (the
`--max-minutes` timer, SIGINT) also while a persona's base is installed and compiled marks the
remaining runs `batch_cancelled` and still writes the final report. Golden files are
scorer-only and unchanged; an empty target-folder scaffold plus remaining shared facts/inherited
baseline diagnostics is explicit. Natural-language persona cards remain separately authored.

Reports exclude credentials/cookies/transcripts/native blocks and retain source/compiler/SDK/
fixture/persona/requested-and-returned-model/prompt hashes and actual applied settings. Unknown
usage and admission charges never become invented zero actual spend or currency. Keep scripted
provider mode, no-net-effect denominator and unsupported semantics visible. The live quality
evidence is measured (`interview-quality-evidence.md`); the cost notice (`PERSONA_COST_NOTICE`)
says that a run measures its own live quality and changes with that evidence. Since `interview-personas/3` each run keeps `modelCalls`
(`ai/eval/persona-calls.ts`, read from the durable provider history before the runtime is
deleted): per call the advertised tool names, outcomes, refusal codes and only stable-code
reasons and field paths, never text, tool input or result data. `--focus AREA` (repeatable) sets that interview focus on every invitation of the batch (`focus` in the report,
`interview-personas/5`).

`--resume REPORT_JSON` (`ai/eval/persona-resume.ts`, #262) continues a batch that ended early (two
live batches ended in native crashes of Node) from the `report.json` it rewrote after each run:
only a report of the same report version, provider mode, settings, focus, source and tool
versions, fixture and personas is accepted, checked before the key is read. Measured and stopped
runs are kept (with the controls of personas whose runs all ended); every `not_run` slot runs
again into a new output folder. The kept runs' charged and reserved tokens, plus one
`--interview-tokens` when the report still had `pending` runs (the run in flight was never
recorded), count against `--total-tokens`; the report says so in `resumed`.
