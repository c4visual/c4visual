import { isCoreProcess, processHandOffs } from "../../analysis/process-handoffs";
import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { activeProcesses } from "../../portfolio";
import { finding, type Rule } from "../rule";

/**
 * C4V-VS-006 (info): a core process (`category core`, or none) placed on no value stream, while
 * the workspace declares at least one (spec §13, spec 1.3, the adoption rule). At the process.
 */
export const vs006: Rule = {
  code: "C4V-VS-006",
  severity: "info",
  check(model) {
    if (elementsOfKind(model, "valueStream").length === 0) return [];
    const handOffs = processHandOffs(model);
    return activeProcesses(model)
      .filter(
        (process) => isCoreProcess(process) && (handOffs[process.key]?.places.length ?? 0) === 0,
      )
      .map((process) => finding(vs006, process, { process: process.key }))
      .sort(compareDiagnostics);
  },
};
