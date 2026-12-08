import { selectionOf } from "@c4visual/model";
import type { BpmnLinkRule } from "./rule";

/**
 * C4V-PR-007: the `bpmn` file of a process is in the workspace but cannot be read: not well-formed
 * XML, not BPMN 2.0, it declares a `<!DOCTYPE`, its elements are nested more than 100 levels
 * deep, an element has an id the parser does not read, or the parser does not read an element
 * itself. Reported at the process id. The process then has
 * no step order, coverage or step names from BPMN, so the rules use the written order.
 *
 * `reason` is the parser's reason (`doctype`, `invalid`, `notBpmn`, `tooDeep`,
 * `unsupportedElement`, `unsupportedId`), an enum param that the
 * renderer labels with `enums:bpmnParseError.<reason>`. The parser's message is technical English
 * text and stays out of the params.
 */
export const pr007: BpmnLinkRule = {
  code: "C4V-PR-007",
  severity: "error",
  check({ process, file, bpmn }) {
    if (bpmn === undefined || bpmn.ok) return [];
    return [
      {
        code: "C4V-PR-007",
        severity: "error",
        params: { process: process.key, file, reason: bpmn.error.reason },
        target: process.key,
        source: selectionOf(process.provenance),
      },
    ];
  },
};
