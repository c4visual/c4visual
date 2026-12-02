/**
 * C4V-PR-006 (spec §13, §15): a step of a process without BPMN has no name. Without a BPMN file
 * the step list is all there is, so every step needs a display name (`step bestellen "Bestellung
 * anlegen"`). A blank name counts as none.
 */

import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { type CompanyModel, elementsOfKind } from "../../model";
import { selectionOf } from "../../source";
import type { Rule } from "../rule";

export const pr006: Rule = {
  code: "C4V-PR-006",
  severity: "error",
  check(model: CompanyModel): readonly Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    for (const process of elementsOfKind(model, "process")) {
      if (process.bpmnFile !== undefined) continue;
      for (const step of process.steps) {
        if (step.name !== undefined && step.name.trim() !== "") continue;
        diagnostics.push({
          code: pr006.code,
          severity: pr006.severity,
          params: { process: process.key, step: step.id },
          target: process.key,
          source: selectionOf(step.provenance),
        });
      }
    }
    return diagnostics.sort(compareDiagnostics);
  },
};
