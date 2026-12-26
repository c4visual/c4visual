import { documentsByElement } from "../../analysis/documents";
import { processHandOffs } from "../../analysis/process-handoffs";
import { compareDiagnostics } from "../../diagnostic";
import type { ProcessKey } from "../../keys";
import { activeProcesses } from "../../portfolio";
import { finding, type Rule } from "../rule";

/**
 * C4V-DOC-006 (warning): an active process on a stage of a value stream has no work instruction (spec
 * §13, spec 1.6, ADR-0049 §8), whatever its category. One per process, at the process; `stage` is its
 * first stage in the order of the value streams. A `work_instruction` that describes the process or one
 * of its steps answers it, and so does one of a process that a step calls directly. A document with a
 * finding of its own (a missing file, a step that is gone) still answers: one mistake, one finding.
 */
export const doc006: Rule = {
  code: "C4V-DOC-006",
  severity: "warning",
  check(model) {
    const handOffs = processHandOffs(model);
    const placed = activeProcesses(model).flatMap((process) => {
      const [first] = handOffs[process.key]?.places ?? [];
      return first === undefined ? [] : [{ process, stage: first.stage }];
    });
    if (placed.length === 0) return [];
    const documents = documentsByElement(model);
    const instructed = (key: ProcessKey): boolean =>
      (documents[key] ?? []).some(
        ({ document }) => model.elements[document]?.documentKind === "work_instruction",
      );
    return placed
      .filter(
        ({ process }) =>
          !instructed(process.key) &&
          !process.steps.some(({ calls }) => calls !== undefined && instructed(calls)),
      )
      .map(({ process, stage }) => finding(doc006, process, { process: process.key, stage }))
      .sort(compareDiagnostics);
  },
};
