# Demo company

`demo.ts`: `DEMO_REFUSAL_REASONS` / `DemoRefusalReason` (`not-empty`, `mirror-configured`,
`language`: this install's demo company does not have it completely) and
`DemoRefusedDetails` (strict `{ reason }`, the `details` of a refused load's `conflict`). The route
`loadDemo` (`POST /api/v1/admin/demo`) is admin, token scope `commit`, status 201, body
`LoadDemoRequest` (`{ language?: "de" | "en" }` or none, then German: #1027); it
answers `RefsResponse` (the ref list after the load). Errors: `conflict`, only the refusals before
the first write and always with `DemoRefusedDetails`; then what a step's write path answers,
with its details: `ref_changed` (also a snapshot or scenario created meanwhile, `{ ref }`),
`compile_errors`, `invalid_upload`, `payload_too_large`, `ref_not_found`. Tests:
`test/demo.test.ts`. `demoLanguages` (`GET /api/v1/admin/demo`, admin, scope `read`): the languages it can be loaded in here.

The demo beside real data (ADR-0035): `DEMO_REFS_REFUSAL_REASONS` /
`DemoRefsRefusalReason` (`demo-present`, `empty`, `language`) and `DemoRefsRefusedDetails` (strict `{ reason }`). The
route `loadDemoRefs` (`POST /api/v1/admin/demo-refs`) is admin, token scope `commit`, status 201,
the same body, answers `RefsResponse`; its only error is `conflict` with `DemoRefsRefusedDetails`. The
ref kind `demo` (`demo/<slug>`, the ref `refs/demo/<slug>`) is listed and readable like any ref;
every write schema names its kinds positively (`WritableRef`, `UploadRef`, `EditableRef`,
`ScenarioSource`, `SnapshotSource`), so none takes a demo ref.
