import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { compareElementKeys, type ProcessKey } from "../../keys";
import { activeProcesses, isArchivedProcess } from "../../portfolio";
import { selectionOf } from "../../source";
import type { ProcessStep } from "../../types/process";
import type { Rule } from "../rule";

/**
 * C4V-PR-011 (warning, spec §13, spec 1.5, ADR-0048 §5): a step of an active process `calls` an
 * archived one (`lifecycle` `end_of_life`). One finding per archived process called, at the calling
 * process, shown at the first step (in written order) that calls it; an archived process's own
 * calls give none.
 */
export const pr011: Rule = {
  code: "C4V-PR-011",
  severity: "warning",
  check(model) {
    return activeProcesses(model)
      .flatMap((process) => {
        const firstSteps = new Map<ProcessKey, ProcessStep>();
        for (const step of process.steps) {
          if (step.calls === undefined || firstSteps.has(step.calls)) continue;
          const called = model.elements[step.calls];
          if (called?.kind === "process" && isArchivedProcess(model, called)) {
            firstSteps.set(step.calls, step);
          }
        }
        return [...firstSteps]
          .sort(([a], [b]) => compareElementKeys(a, b))
          .map(
            ([calledProcess, step]): Diagnostic => ({
              code: pr011.code,
              severity: pr011.severity,
              params: { process: process.key, calledProcess },
              target: process.key,
              source: selectionOf(step.provenance),
            }),
          );
      })
      .sort(compareDiagnostics);
  },
};
