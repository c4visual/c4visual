import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-SYS-001 (warning): internal system without `owner` (spec §7). `external` systems need no
 * owner; `local` systems default to the declaring department, so they never lack one.
 */
export const sys001: Rule = {
  code: "C4V-SYS-001",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "system")
      .filter((system) => !system.external && system.owner === undefined)
      .map((system) => finding(sys001, system, { system: system.key }))
      .sort(compareDiagnostics);
  },
};
