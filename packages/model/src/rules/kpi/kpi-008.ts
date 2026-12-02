import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import type { Measure } from "../../types/measure";
import { normalizeName } from "../loc/loc-002";
import { finding, type Rule } from "../rule";

/**
 * C4V-KPI-008 (warning): two measures with the same display name or alias in different
 * departments (spec §12, spec 1.1): two "Umsatz" that may mean two things. Names and aliases are
 * compared as C4V-LOC-002 normalizes them (case, umlauts, spaces and punctuation ignored:
 * "Netto-Umsatz" is "Nettoumsatz"); a name that normalizes to nothing is not compared. Two
 * measures of one department are not compared: they share one owner.
 *
 * One finding per measure that shares a name, at the measure: `name` is its first shared name or
 * alias as written (display name first, then aliases in source order), `otherMeasure` the other
 * measure with that name (the smallest key) and `otherDepartment` that measure's department.
 */
export const kpi008: Rule = {
  code: "C4V-KPI-008",
  severity: "warning",
  check(model) {
    const measures = elementsOfKind(model, "measure");
    const byName = new Map<string, Measure[]>();
    for (const measure of measures) {
      for (const name of namesOf(measure).keys()) {
        const named = byName.get(name);
        if (named === undefined) byName.set(name, [measure]);
        else named.push(measure);
      }
    }
    return measures
      .flatMap((measure) => {
        for (const [name, written] of namesOf(measure)) {
          // `measures` is sorted by key, so the first other one has the smallest key.
          const other = byName.get(name)?.find((o) => o.department !== measure.department);
          if (other !== undefined) {
            return [
              finding(kpi008, measure, {
                measure: measure.key,
                name: written,
                otherMeasure: other.key,
                otherDepartment: other.department,
              }),
            ];
          }
        }
        return [];
      })
      .sort(compareDiagnostics);
  },
};

/** Normalized name → the name as written, display name first, then aliases; first one wins. */
function namesOf(measure: Measure): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  for (const written of [measure.name, ...measure.aliases]) {
    const name = normalizeName(written);
    if (name !== "" && !names.has(name)) names.set(name, written);
  }
  return names;
}
