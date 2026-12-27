import {
  departmentsWithInstructions,
  instructionWarningsOf,
  processesWithoutInstruction,
} from "../../analysis/work-instructions";
import { compareDiagnostics } from "../../diagnostic";
import { finding, type Rule } from "../rule";

/**
 * C4V-DOC-006 (warning): an active process on a stage of a value stream has no work instruction (spec
 * §13, ADR-0049 §8), where its department is told so (ADR-0050): by default once the department has an
 * instruction of its own, else as `workInstructionWarnings` in `c4visual.json` says. One per process, at
 * the process; `stage` is its first stage in the order of the value streams.
 */
export const doc006: Rule = {
  code: "C4V-DOC-006",
  severity: "warning",
  check(model) {
    const missing = processesWithoutInstruction(model);
    if (missing.length === 0) return [];
    const writing = departmentsWithInstructions(model);
    return missing
      .flatMap(({ process: key, stage }) => {
        const process = model.elements[key];
        if (process === undefined) return [];
        const choice = instructionWarningsOf(model, process.department);
        const told =
          choice === "always" || (choice === "automatic" && writing.has(process.department));
        return told ? [finding(doc006, process, { process: key, stage })] : [];
      })
      .sort(compareDiagnostics);
  },
};
