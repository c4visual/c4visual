import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-VS-003 (warning): a process that names itself in `triggers` or `notTriggers` (spec §13,
 * spec 1.3); the entry is ignored. One finding per statement keyword, at the process.
 */
export const vs003: Rule = {
  code: "C4V-VS-003",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "process")
      .flatMap((process) =>
        (["triggers", "notTriggers"] as const)
          .filter((keyword) => process[keyword].includes(process.key))
          .map((keyword) => finding(vs003, process, { process: process.key, keyword })),
      )
      .sort(compareDiagnostics);
  },
};
