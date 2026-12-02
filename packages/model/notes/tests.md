# Tests

- One test file per rule (`test/rules/<area>/<area>-<nnn>.test.ts`), with tiny hand-built
  fixtures. `test/builders.ts` builds models without
  the DSL: `model(system("erp"), module("erp.pps"), group("material.dispo", { leading: "erp" }))`.
  Builders take ids and dot paths, references in the namespace of their position (or full keys),
  options named like the DSL keywords, and `local: true` for department-local elements
  (`system("einkauf.tool", { local: true })`). `partialModel(file, ...)` builds merge inputs.
- Analyses are tested on hand-built models and through the engine's golden test on
  `examples/muster-fertigung`.
