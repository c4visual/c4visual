# ADR-0018: MIT-0, Unlicense and BlueOak-1.0.0 allowed; CC-BY-4.0 for build-time data

- **Status:** Accepted; amended by
  [ADR-0027](0027-codicon-font-file.md) (CC-BY-4.0 for Monaco's codicon font file)
- **Date:** 2026-11-05
- **Amends:** [ADR-0014](0014-mit-license-dependency-policy.md); follows the build-time reasoning of
  [ADR-0016](0016-mpl-build-time-tools.md)

## Context

The web app stack of ADR-0010 and the test setup shared by `apps/web` and
`packages/diagram-ui` (Vitest with jsdom) pull in packages whose licenses are not on the
ADR-0014 list:

| Package | License | Comes from | Ships? |
|---|---|---|---|
| `isbot` | Unlicense | `@tanstack/react-router` (runtime dependency) | yes, with the SPA |
| `@csstools/color-helpers`, `@csstools/css-syntax-patches-for-csstree` | MIT-0 | `jsdom` | no, tests only |
| `lru-cache` 11 | BlueOak-1.0.0 | `jsdom` | no, tests only |
| `caniuse-lite` | CC-BY-4.0 | `browserslist` via `@babel/core`, used by `@tanstack/router-plugin` and `@tanstack/router-cli` | no, build only |

MIT-0 is MIT without the attribution condition. The Unlicense is a public-domain dedication, like
CC0-1.0 (ADR-0016). BlueOak-1.0.0 is an OSI-approved permissive license (use, change and
distribute, keep the notice, with an explicit patent grant). All three are more permissive than,
or as permissive as, the licenses ADR-0014 allows, and none of them restricts how C4visual is
licensed or redistributed.

CC-BY-4.0 is a content license. `caniuse-lite` is browser-support data that `browserslist` reads
at build time; neither the data nor the package is part of anything we ship.

## Decision

- **MIT-0, Unlicense and BlueOak-1.0.0 join the general allowlist** of
  `scripts/check-licenses.mjs`, for runtime and development dependencies alike.
- **CC-BY-4.0 is allowed for `caniuse-lite` only**, as a named exception: build-time data, not
  bundled. Any other CC-BY package, or `caniuse-lite` ending up in a shipped bundle, needs its own
  decision.
- The third-party notices file (ADR-0014) lists shipped dependencies with these licenses as it
  does MIT ones.

## Consequences

- TanStack Router (ADR-0010) and jsdom-based component tests pass `pnpm check-licenses`.
- Reviewers check that `caniuse-lite` stays a build-time dependency.

## Alternatives considered

- **Named exceptions for each package:** keeps the allowlist short, but these licenses are as
  permissive as MIT; a growing list of per-package exceptions for them adds review noise without
  protecting anything.
- **happy-dom instead of jsdom:** avoids MIT-0 and BlueOak in tests, but the stories sharing the
  test setup agreed on jsdom, and `isbot` and `caniuse-lite` remain.
- **Code-based routes without the router plugin:** avoids `caniuse-lite`, but loses file-based
  routes and automatic code splitting.
