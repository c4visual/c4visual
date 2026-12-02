import { compareDiagnostics } from "../../diagnostic";
import { fieldPathReach, measurePaths, pathStartsAt } from "../../field-paths";
import { measureObject } from "../../measure-data";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-KPI-004 (warning): a `time`, `by`, `where` or `unit` path of a measure that does not start
 * at the measure's data or a `partOf` ancestor of it (spec §12, spec 1.1, ADR-0040 §4). A path
 * from another object names no field of the records the measure aggregates: nobody can say which
 * of them it breaks down, filters or dates. The measure's data is the object of its `from` field
 * or the object `from` names (`measureObject`); a measure without `from` (C4V-KPI-002) and a path
 * that does not resolve (C4V-REF-001) are not checked.
 *
 * Params: `measure`, `keyword` (`time`, `by`, `where` or `unit`), `field` (the field the path ends
 * at), `start` (the object it starts at) and `data` (the measure's data).
 */
export const kpi004: Rule = {
  code: "C4V-KPI-004",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "measure")
      .flatMap((measure) => {
        const data = measureObject(model, measure);
        if (data === undefined) return [];
        return measurePaths(measure).flatMap(({ keyword, path }) => {
          const reach = fieldPathReach(model, path);
          if (reach === undefined || pathStartsAt(model, path, data.key)) return [];
          return [
            finding(kpi004, measure, {
              measure: measure.key,
              keyword,
              field: reach.end,
              start: reach.start,
              data: data.key,
            }),
          ];
        });
      })
      .sort(compareDiagnostics);
  },
};
