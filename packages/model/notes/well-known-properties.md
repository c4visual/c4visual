# Well-known properties (spec §5, ADR-0009 update 2026-11-14)

`src/portfolio.ts` is the one table of the well-known property keys: `WELL_KNOWN_PROPERTIES`
(`{ key, type: value | date | integer | number | text, kinds, values?, aliases? }`, in reading
order; `WELL_KNOWN_PROPERTY_KEYS`, `WellKnownPropertyKey`). They stay `properties` (strings): no
type of the model changes.

- `wellKnownProperty(key, kind?)`: the row when the key is well-known on that element kind;
  elsewhere the key is a free property. `wellKnownValue(property, text)`: what the text means
  (the built-in value with aliases resolved, a well-formed date or number), `undefined` when it
  does not fit; it never looks at scales. `isIsoDate`, `monthsBefore` (calendar months, the day
  clamped) are the date arithmetic: strings only, no `Date`.
- `portfolioFields(model, element)`: the fields a reader shows, in table order, each
  `{ key, type, raw, value? }`; `value` is absent for malformed text and under a declared
  `propertyScale` of the key (the company's own words win). `portfolioValue(model, element, key)`
  is the text to group, filter and compare by; `portfolioValueOrder(model, key)` the order of a
  value key's values (the scale's, else the built-in ones).
- `currencyOf(model)`: `CompanyModel.currency` (optional, from `c4visual.json`, set by the
  engine; `currencyCode` validates three letters) or `DEFAULT_CURRENCY` (EUR).
- **Findings.** `PORTFOLIO_CODES` names the five codes. C4V-VAL-005 and C4V-VAL-006 are checks of
  `dsl` (they need the value's range). C4V-VAL-007 is the rule `rules/val/val-007.ts` (a system
  with `lifecycle` `end_of_life` in `systemsUsedByProcesses`, which leaves out archived processes, as
  `systemUsers` does for C4V-SYS-002: it has them apart in `archived`, for whoever shows them).
  C4V-VAL-009 appears 90 days before the last day to give notice (#784). C4V-VAL-008 and C4V-VAL-009 depend
  on the day and are **no rules**: `portfolioDateFindings(model, today)` takes the reference date
  (`YYYY-MM-DD`, a `RangeError` otherwise) and returns `Diagnostic`s sorted with
  `compareDiagnostics`. Nothing in this package reads a clock; callers pass the date (the CLI's
  `--today`, the web app's `useToday`).
