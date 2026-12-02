import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-IF-002 (info): manual interface, `protocol manual` (spec §9): a person moves the data, so it
 * is a candidate for automation. The `trigger` does not matter.
 */
export const if002: Rule = {
  code: "C4V-IF-002",
  severity: "info",
  check(model) {
    return elementsOfKind(model, "interface")
      .filter((item) => item.protocol === "manual")
      .map((item) => finding(if002, item, { interface: item.key }))
      .sort(compareDiagnostics);
  },
};
