import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { fieldPathReach } from "../../field-paths";
import { compareElementKeys, type DataKey } from "../../keys";
import { measureFact } from "../../measure-data";
import { type CompanyModel, elementsOfKind } from "../../model";
import { canonicalMapping, tableColumns } from "../../schema-mappings";
import { tableRole } from "../../table-roles";
import type { DataPath, Measure } from "../../types/measure";
import { finding, type Rule } from "../rule";

/**
 * The most measures one fact table is reported for (the first by key), so a hostile file with
 * many fact tables and many measures over one fact cannot make the findings quadratic.
 */
export const MAX_SRC011_MEASURES_PER_TABLE = 64;

/**
 * C4V-SRC-011 (warning, spec §8, spec 1.2, ADR-0042 §2, §4, §8): a DWH fact table has no column
 * for the `time` field of a measure over its data, so the measure cannot be reported over time
 * from it and the date dimension cannot be joined (the fact date is the column that maps the
 * measure's `time`). A fact table (`tableRole` `fact`) is checked for each measure whose fact
 * (`measureFact`) is transaction data the table `holds` directly (a header is not covered by its
 * lines' fact table) and whose `time` path resolves: one of its columns without `references` must
 * map the same field path, compared in the canonical form (`canonicalMapping`, a mapping's
 * identity). A `references` column (`DATE_KEY`) maps a role, never the date's value (ADR-0042
 * §2): the date column stands beside it (`INVOICE_DATE`). A measure without `time` (C4V-KPI-007)
 * is not checked. At most `MAX_SRC011_MEASURES_PER_TABLE` measures per table, the first by key.
 *
 * Params: `table`, `measure` (interview parity leaves the finding out with the department's KPI)
 * and `field` (the time field, the canonical end of `time`). One finding per table and measure,
 * at the table.
 */
export const src011: Rule = {
  code: "C4V-SRC-011",
  severity: "warning",
  check(model) {
    const timesByFact = measureTimesByFact(model);
    const found: Diagnostic[] = [];
    for (const table of elementsOfKind(model, "table")) {
      if (tableRole(model, table) !== "fact") continue;
      const times = [...new Set<DataKey>(table.holds)]
        .flatMap((data) => timesByFact.get(data) ?? [])
        .sort((a, b) => compareElementKeys(a.measure.key, b.measure.key))
        .slice(0, MAX_SRC011_MEASURES_PER_TABLE);
      if (times.length === 0) continue;
      const mapped = new Set<string>();
      for (const column of tableColumns(model, table)) {
        if (column.references !== undefined || column.maps === undefined) continue;
        if (fieldPathReach(model, column.maps) === undefined) continue;
        mapped.add(pathIdentity(canonicalMapping(model, column.maps)));
      }
      for (const { measure, time } of times) {
        const field = time.at(-1);
        if (field === undefined || mapped.has(pathIdentity(time))) continue;
        found.push(finding(src011, table, { table: table.key, measure: measure.key, field }));
      }
    }
    return found.sort(compareDiagnostics);
  },
};

interface MeasureTime {
  readonly measure: Measure;
  /** The measure's `time` path in its canonical form. */
  readonly time: DataPath;
}

/**
 * The measures whose `time` path resolves, with that path in canonical form, by the transaction
 * data they are over; each list by measure key and at most `MAX_SRC011_MEASURES_PER_TABLE` long
 * (a table never reports more).
 */
function measureTimesByFact(model: CompanyModel): Map<DataKey, MeasureTime[]> {
  const byFact = new Map<DataKey, MeasureTime[]>();
  for (const measure of elementsOfKind(model, "measure")) {
    if (measure.time === undefined || fieldPathReach(model, measure.time) === undefined) continue;
    const fact = measureFact(model, measure);
    if (fact === undefined) continue;
    const entry = { measure, time: canonicalMapping(model, measure.time) };
    const list = byFact.get(fact.key);
    if (list === undefined) byFact.set(fact.key, [entry]);
    else list.push(entry);
  }
  for (const [fact, list] of byFact) {
    list.sort((a, b) => compareElementKeys(a.measure.key, b.measure.key));
    byFact.set(fact, list.slice(0, MAX_SRC011_MEASURES_PER_TABLE));
  }
  return byFact;
}

/** A field path as one comparable string (field keys contain no blank). */
function pathIdentity(path: DataPath): string {
  return path.join(" ");
}
