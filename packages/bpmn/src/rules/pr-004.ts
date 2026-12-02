import { selectionOf } from "@c4visual/model";
import { processCoverage } from "../coverage";
import type { BpmnLinkRule } from "./rule";

/** C4V-PR-004: BPMN tasks without a step mapping (coverage below 100 %), one per process. */
export const pr004: BpmnLinkRule = {
  code: "C4V-PR-004",
  severity: "info",
  check({ process, bpmn }) {
    if (!bpmn?.ok) return [];
    const coverage = processCoverage(process, bpmn.document);
    if (coverage.unmapped.length === 0) return [];
    return [
      {
        code: "C4V-PR-004",
        severity: "info",
        params: {
          process: process.key,
          unmapped: coverage.unmapped.length,
          total: coverage.total,
        },
        target: process.key,
        source: selectionOf(process.provenance),
      },
    ];
  },
};
