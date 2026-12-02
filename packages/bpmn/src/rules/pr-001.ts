import { selectionOf } from "@c4visual/model";
import type { BpmnLinkRule } from "./rule";

/** C4V-PR-001: the `bpmn` file of a process is not in the workspace. */
export const pr001: BpmnLinkRule = {
  code: "C4V-PR-001",
  severity: "error",
  check({ process, file, bpmn }) {
    if (bpmn !== undefined) return [];
    return [
      {
        code: "C4V-PR-001",
        severity: "error",
        params: { process: process.key, file },
        target: process.key,
        source: selectionOf(process.provenance),
      },
    ];
  },
};
