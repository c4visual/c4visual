import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-IF-003 (error): interface source and target are the same element (spec §9). Only the very
 * same key counts: `erp -> erp.pps` connects a system to one of its parts and is allowed.
 */
export const if003: Rule = {
  code: "C4V-IF-003",
  severity: "error",
  check(model) {
    return elementsOfKind(model, "interface")
      .filter((item) => item.source === item.target)
      .map((item) => finding(if003, item, { interface: item.key, element: item.source }))
      .sort(compareDiagnostics);
  },
};
