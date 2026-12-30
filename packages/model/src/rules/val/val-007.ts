import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { PORTFOLIO_CODES, portfolioValue } from "../../portfolio";
import { systemsUsedByProcesses } from "../../usage";
import { finding, type Rule } from "../rule";

/**
 * C4V-VAL-007 (info): a system whose `lifecycle` property is `end_of_life` while at least one
 * step of a process in use still runs on it or on one of its parts (spec §5). Off for systems without the
 * key, and when the workspace declares its own `propertyScale lifecycle` without that value.
 * The date-relative findings of the well-known properties are no rules: see
 * `portfolioDateFindings`.
 */
export const val007: Rule = {
  code: PORTFOLIO_CODES.endOfLifeInUse,
  severity: "info",
  check(model) {
    const inUse = systemsUsedByProcesses(model);
    return elementsOfKind(model, "system")
      .filter(
        (system) =>
          inUse.has(system.key) && portfolioValue(model, system, "lifecycle") === "end_of_life",
      )
      .map((system) => finding(val007, system, { system: system.key }))
      .sort(compareDiagnostics);
  },
};
