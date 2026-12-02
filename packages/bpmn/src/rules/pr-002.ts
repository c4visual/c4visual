import { compareDiagnostics, type Diagnostic, type Provenance, selectionOf } from "@c4visual/model";
import { unknownLinkIds } from "../unknown-link-ids";
import type { BpmnLinkRule } from "./rule";

/**
 * C4V-PR-002: a `step` id is not a flow node of the BPMN file, or a `lane` id is neither a lane
 * nor a participant (pool) of it (`unknownLinkIds`). Reported at each declaration of the id.
 */
export const pr002: BpmnLinkRule = {
  code: "C4V-PR-002",
  severity: "error",
  check({ process, file, bpmn }) {
    if (!bpmn?.ok) return [];
    const unknown = unknownLinkIds(process, bpmn.document);
    const steps = new Set(unknown.steps);
    const lanes = new Set(unknown.lanes);
    const diagnostic = (bpmnId: string, provenance: Provenance): Diagnostic => ({
      code: "C4V-PR-002",
      severity: "error",
      params: { process: process.key, bpmnId, file },
      target: process.key,
      source: selectionOf(provenance),
    });
    return [
      ...process.lanes
        .filter((lane) => lanes.has(lane.id))
        .map((lane) => diagnostic(lane.id, lane.provenance)),
      ...process.steps
        .filter((step) => steps.has(step.id))
        .map((step) => diagnostic(step.id, step.provenance)),
    ].sort(compareDiagnostics);
  },
};
