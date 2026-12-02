import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/** C4V-IF-001 (warning): interface carries no data, `carries` is missing (spec §9). */
export const if001: Rule = {
  code: "C4V-IF-001",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "interface")
      .filter((item) => item.carries.length === 0)
      .map((item) => finding(if001, item, { interface: item.key }))
      .sort(compareDiagnostics);
  },
};
