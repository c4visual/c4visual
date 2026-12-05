import { compareDiagnostics } from "../../diagnostic";
import { compareElementKeys } from "../../keys";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-VS-007 (warning): a process that names the same process in `triggers` and in `notTriggers`
 * (spec §13, spec 1.3); `triggers` counts. One finding per such process, at the declaring process;
 * a process naming itself is C4V-VS-003 instead.
 */
export const vs007: Rule = {
  code: "C4V-VS-007",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "process")
      .flatMap((process) =>
        [...new Set(process.notTriggers)]
          .filter((key) => key !== process.key && process.triggers.includes(key))
          .sort(compareElementKeys)
          .map((followUp) => finding(vs007, process, { process: process.key, followUp })),
      )
      .sort(compareDiagnostics);
  },
};
