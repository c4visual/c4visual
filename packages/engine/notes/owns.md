# Owns

- **File classification** (config, catalog, department, BPMN, ignored) by path
  ([spec §3](../../../docs/reference/language-specification.md#3-files-and-workspace-layout)).
- **The `dslVersion` check** on `c4visual.json` (C4V-FILE-005).
- **One shared Langium workspace per compile,** so cross-file references resolve; the incremental
  compiler keeps one across changes (a `dsl` workspace session).
- **Orchestration:** parse → link → build (`dsl`) → merge (`model`) → BPMN step names, linking and
  step order (`bpmn`) → domain rules (`model`) → sorted result.
- **Edit orchestration** (`applyOperations`): `dsl` plans each operation (with the BPMN step order
  as a hint, since `dsl` does not read BPMN), the engine applies, relinks, compiles once and diffs
  the findings (`diagnosticsDelta` of `model`). It plans nothing itself.
- **`FileSet`:** POSIX paths relative to the workspace root → UTF-8 content, including
  `c4visual.json` (the `FileSet` type of `@c4visual/model`).
