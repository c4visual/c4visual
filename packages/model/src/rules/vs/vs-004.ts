import { processHandOffs } from "../../analysis/process-handoffs";
import { compareDiagnostics } from "../../diagnostic";
import { activeProcesses } from "../../portfolio";
import { finding, type Rule } from "../rule";

/**
 * C4V-VS-004 (info): a hand-off hint (spec §13, spec 1.3, ADR-0043 §4): a step of the process
 * writes transaction data that a step of `followUp` reads, both on a common value stream with
 * `followUp`'s stage not before the process's, neither management nor support, neither reachable
 * from the other along `triggers`, no `notTriggers` declines it, and no step of either calls the
 * other (`calls`, spec 1.5). At the handing process, one per follow-up (at most 64 per process).
 * Needs a value stream: silent without one.
 */
export const vs004: Rule = {
  code: "C4V-VS-004",
  severity: "info",
  check(model) {
    const handOffs = processHandOffs(model);
    return activeProcesses(model)
      .flatMap((process) =>
        (handOffs[process.key]?.hints ?? []).map((hint) =>
          finding(vs004, process, {
            process: process.key,
            followUp: hint.process,
            data: hint.data,
          }),
        ),
      )
      .sort(compareDiagnostics);
  },
};
