# Well-known properties (spec §5)

- `propertyValueDiagnostics` (`src/property-values.ts`) also checks the well-known properties of
  `@c4visual/model`: for a key that is well-known on the block's kind (`wellKnownKindOf`: system,
  module, interface, capability, asset, process: `lifecycle` and `lifecycle_until`, spec 1.3) and has no declared scale, a malformed date or number is
  C4V-VAL-005 (`{ value, property, valueFormat }`) and a value outside the built-in values
  C4V-VAL-006 (`{ value, property, expected }`, `suggestion` from the values and aliases); both
  warnings at the value, targeting the element. A declared scale of the key keeps C4V-VAL-003 as
  the only check. The function no longer returns early without scales.
- Completion (`src/lsp/completion.ts`): at a key inside `properties`, the well-known keys of the
  block's kind that the block does not set yet, in table order; at the value of a value key, its
  values as quoted strings (the first catalog `propertyScale` of the key when one is declared,
  else the built-in values). Free keys, dates, numbers and other kinds get nothing; the walk stops at the `properties` block's
  own element, so a step's `properties` inside a process offer nothing.
  `test/well-known-properties.test.ts` covers both.
