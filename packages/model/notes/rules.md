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
- **Cycles** (C4V-ORG-001, C4V-MD-007, C4V-KPI-005, C4V-PR-010, C4V-SRC-006) share `rules/cycles.ts`: Tarjan's
  components and the bounded shortest-cycle search for graphs (`cyclicComponents`,
  `componentCycles`, `keysOnCycles` for a rule), one walk per chain for `partOf` (`chainCycles`, `rotation`). A `cycle` param
  holds at most `MAX_CYCLE_KEYS` (64) keys (spec §15); each member's search takes at most
  `MAX_CYCLE_SEARCH_STEPS` (1024) steps and falls back to the forced start of every cycle through
  the member (`forcedPath`: along members with one successor in the component), so work and output
  stay linear in the file whatever the shape of the cycle. A
  member's `cycle` depends only on the cycles through it, never on the rest of its component (no
  budget shared between members, no walk rooted elsewhere). The "no new errors" gate does not
  compare the param `cycle` at all, whatever the code (`diagnostics-delta.ts`, ADR-0021 update
  2026-12-02), so a new cycle rule names its path `cycle` and needs no list:
  fixing one cycle or renaming a member leaves the others' findings (`test/rules/cycles.test.ts`,
  the gate cases in `test/rules/kpi/kpi-005.test.ts`).
