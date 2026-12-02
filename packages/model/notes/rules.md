# Rules

- Pure TypeScript: no Langium, no DOM, no Node APIs, no IO, no runtime dependencies.
- Plain, JSON-serializable data (`readonly` types + functions). No behavior-carrying classes; no
  `Map`/`Set` in serialized output (use sorted arrays or records).
- **Deterministic:** sort every output collection by key (`compareElementKeys`, never
  `localeCompare`). Rules return diagnostics sorted with `compareDiagnostics` (file, range, code, …).
- **Keys** are `<namespace>:<path>` (`element:erp.pps`, `data:material.dispo`,
  `role:vertrieb.innendienst`). URLs, comments and permissions depend on them; changing the format
  needs an ADR.
- **One rule per module:** `src/rules/<area>/<area>-<nnn>.ts` (`rules/sys/sys-001.ts`) exports one
  `Rule` `{ code, severity, check(model) }` named after the code (`sys001`) and is listed in
  `RULES` (`src/rules/index.ts`, one line per rule). Build findings with `finding(rule, element,
  params)` (`rules/rule.ts`). Codes are stable; never reuse or renumber. A new code is added to
  spec §15 and `packages/i18n` (`diagnostics.<code>`) in the same change, with a fixture that
  raises it in `apps/cli/test/diagnostic-params.test.ts`.
- **Params** use the names of `packages/i18n` (`diagnostic-params.ts`). Params naming elements
  carry keys (`element:erp`, `data:material.dispo`), never display names; lists are
  `readonly string[]`. The app renders keys to names.
- Diagnostics carry `code`, `severity`, `params`, `target` (element key) and `source` (file +
  range), never pre-formatted text.
- Module → system collapsing (used by lineage and journey) lives in one helper; don't
  re-implement it per rule.
