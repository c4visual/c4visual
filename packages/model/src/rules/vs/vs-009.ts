import { compareDiagnostics } from "../../diagnostic";
import { compareElementKeys } from "../../keys";
import { activeProcesses, isArchivedProcess } from "../../portfolio";
import { finding, type Rule } from "../rule";

/**
 * C4V-VS-009 (warning): an active process names an archived one (`lifecycle` `end_of_life`,
 * ADR-0009 update 2026-12-06) in `triggers` (spec §13, spec 1.3). The archived process is no
 * follow-up: the hand-off ends there. One finding per archived process named, at the active
 * process; an archived process's own `triggers` give none.
 */
export const vs009: Rule = {
  code: "C4V-VS-009",
  severity: "warning",
  check(model) {
    return activeProcesses(model)
      .flatMap((process) =>
        [...new Set(process.triggers)]
          .filter((key) => {
            const followUp = model.elements[key];
            return followUp !== undefined && isArchivedProcess(model, followUp);
          })
          .sort(compareElementKeys)
          .map((followUp) => finding(vs009, process, { process: process.key, followUp })),
      )
      .sort(compareDiagnostics);
  },
};
