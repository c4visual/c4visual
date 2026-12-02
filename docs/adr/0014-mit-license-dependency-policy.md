# ADR-0014: MIT license and dependency policy

- **Status:** Accepted; amended by [ADR-0016](0016-mpl-build-time-tools.md) (MPL-2.0 build tools, CC0-1.0),
  [ADR-0018](0018-more-permissive-licenses.md) (MIT-0, Unlicense, BlueOak-1.0.0; CC-BY-4.0 data),
  [ADR-0019](0019-ofl-font-files.md) (OFL-1.1 font files) and [ADR-0027](0027-codicon-font-file.md)
  (CC-BY-4.0 codicon font file)
- **Date:** 2026-11-04

## Context

The repository is public under MIT. SMEs and consultants should be able to self-host, adapt and
redistribute it freely. Dependencies must not restrict that.

## Decision

- **C4visual stays open source under MIT.** The business model is services, implementation and
  support, not license gating.
- **Allowed dependency licenses:** MIT, Apache-2.0, BSD-2-Clause, BSD-3-Clause, ISC, 0BSD.
- **Special cases:**
  - `elkjs` (EPL-2.0): allowed as an unmodified dependency.
  - `bpmn-js` and other bpmn.io packages (bpmn.io license): allowed; **the bpmn.io watermark must
    remain visible** in the viewer and modeler.
- **Not allowed:** GPL, LGPL, AGPL, SSPL, BSL and other copyleft or source-available licenses, and
  any dependency whose license is unclear.
- Check the license whenever a dependency is added. Docker images ship a third-party notices
  file.

## Consequences

- Some components (e.g. commercial diagram toolkits such as GoJS or JointJS+) are off the table.
- License checks are part of review and CI.

## Alternatives considered

- **Open core** (premium packages under a separate license) and **proprietary**: rejected in favor of
  maximum adoption.
