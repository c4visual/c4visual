import { processCallers } from "../../analysis/process-calls";
import {
  isCoreProcess,
  placedThroughCaller,
  processHandOffs,
} from "../../analysis/process-handoffs";
import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { activeProcesses } from "../../portfolio";
import { finding, type Rule } from "../rule";

/**
 * C4V-VS-006 (info): a core process (`category core`, or none) placed on no value stream, while
 * the workspace declares at least one (spec §13, spec 1.3, the adoption rule). Silent for a
 * process that an active process with a stage calls (spec 1.5, ADR-0048 §4). At the process.
 */
export const vs006: Rule = {
  code: "C4V-VS-006",
  severity: "info",
  check(model) {
    if (elementsOfKind(model, "valueStream").length === 0) return [];
    const handOffs = processHandOffs(model);
    const callers = processCallers(model);
    return activeProcesses(model)
      .filter(
        (process) =>
          isCoreProcess(process) &&
          (handOffs[process.key]?.places.length ?? 0) === 0 &&
          !placedThroughCaller(handOffs, callers, process.key),
      )
      .map((process) => finding(vs006, process, { process: process.key }))
      .sort(compareDiagnostics);
  },
};
