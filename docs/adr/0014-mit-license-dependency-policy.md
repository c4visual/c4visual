# ADR-0014: MIT license and dependency policy

- **Status:** Accepted; amended by [ADR-0016](0016-mpl-build-time-tools.md) (MPL-2.0 build tools, CC0-1.0),
  [ADR-0018](0018-more-permissive-licenses.md) (MIT-0, Unlicense, BlueOak-1.0.0; CC-BY-4.0 data),
  [ADR-0019](0019-ofl-font-files.md) (OFL-1.1 font files), [ADR-0027](0027-codicon-font-file.md)
  (CC-BY-4.0 codicon font file) and [ADR-0054](0054-eigen-inside-onnx-runtime.md) (Eigen inside ONNX Runtime)
- **Date:** 2026-11-04
- **Updated:** 2026-12-28, model files, and texts a company brings in
  ([update](#update-2026-12-28-model-files-and-texts-from-outside)); and one named exception, Eigen inside the
  library that runs the model ([ADR-0054](0054-eigen-inside-onnx-runtime.md))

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
- **A model file that ships** follows the same list as code
  ([update 2026-12-28](#update-2026-12-28-model-files-and-texts-from-outside)).
- Check the license whenever a dependency is added. Docker images ship a third-party notices
  file.

## Consequences

- Some components (e.g. commercial diagram toolkits such as GoJS or JointJS+) are off the table.
- License checks are part of review and CI.

## Alternatives considered

- **Open core** (premium packages under a separate license) and **proprietary**: rejected in favor of
  maximum adoption.

## Update 2026-12-28 (model files and texts from outside)

[ADR-0053](0053-knowledge-base-about-the-systems.md), #657. The policy spoke of dependencies only. Search by
meaning, for which the measurements of #658 decided, will ship the file of a small model, and the knowledge base holds texts of others.

- **A model file that ships needs a licence of the list above,** for its weights and its word list as well as for the code that
  runs it. A licence that restricts the use, the field or the size of the company is not on the list, whatever the model calls
  itself.
- **It is handled like a dependency:** fetched when the image is built, from a fixed place and by checksum, named in the
  third-party notices and the list of components. It is never fetched by a running install.
- **The model that ships** is `Snowflake/snowflake-arctic-embed-m-v2.0` ([ADR-0053 §11](0053-knowledge-base-about-the-systems.md#11-what-the-measurements-decided)),
  Apache-2.0 for its weights and its word list, unmodified, in the image of the knowledge container only. The build takes both files from the release
  `search-model-1` of this repository and compares them with the checksums in the Dockerfile.
- **Texts a company brings in are no dependency.** C4visual ships none of them, and the company answers for its right to keep a
  copy (ADR-0053 §6). Whatever the project ships as an example is invented.
