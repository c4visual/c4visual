# Rules

- Depends only on zod (4.x) and `packages/model`. No Fastify, no React, no DOM or Node APIs.
- Routes live under `/api/v1`; breaking changes need a new version prefix.
- Every route descriptor states its required role (`viewer`, `keyuser`, `expert`, `admin`, or
  `public` for no session, or explicit identity-only `authenticated`) and its token scope (`tokenScope`: `read`, `propose`, `commit`, or
  `none` for session only, ADR-0024). The server enforces both generically; the web app uses
  `roleAllows` to hide unavailable actions.
- The ref is part of the path (`/api/v1/refs/:ref/…`, URL-encoded: `scenario%2Ferp-2027`), so
  responses are cacheable per commit. Every per-ref answer carries its `commit`.
- One error shape everywhere: `ApiError { code, message, details? }` with stable `code`s from
  `API_ERROR_CODES`. Never rename or reuse a code; add new ones at the end.
- **Don't re-model model types in zod.** zod can't infer the template-literal `ElementIndex`, and
  a copy would drift. Model payloads are `z.custom<T>()` with a shallow check (`CompanyModelSchema`,
  `ModelElementSchema`, `DiagnosticSchema`, `ModelDiffSchema`); model value types too
  (`ElementKeySchema`, `OrgKeySchema`, `SeveritySchema`, `DiagnosticCodeSchema`).
- No view route (the cheap, reversible default): the web
  app and the VS Code extension derive and lay out views themselves (`@c4visual/views`), so
  the contract has no `ViewParams`, `ViewQuery`, `ViewResponse` or view-graph placeholder, and no
  copy of the views' value sets (see apps/server/CLAUDE.md). `audience.ts`
  keeps `AUDIENCES` / `Audience`, the user preference's values (`keyuser`; the web app maps it to
  the views' `keyUser`).
