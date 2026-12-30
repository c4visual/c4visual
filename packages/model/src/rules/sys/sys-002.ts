import { compareDiagnostics } from "../../diagnostic";
import { systemUsers } from "../../usage";
import { finding, type Rule } from "../rule";

/**
 * C4V-SYS-002 (info): system not used by any role, actor, department or process (spec §15).
 * Using a part (`uses erp.pps`, `system erp.pps` in a step) uses its system; see `systemUsers`.
 * A process that is archived does not use it. Being an interface endpoint, middleware or leading system is not usage.
 */
export const sys002: Rule = {
  code: "C4V-SYS-002",
  severity: "info",
  check(model) {
    return systemUsers(model)
      .filter(({ users }) => users.length === 0)
      .flatMap(({ system }) => {
        const element = model.elements[system];
        return element === undefined ? [] : [finding(sys002, element, { system })];
      })
      .sort(compareDiagnostics);
  },
};
