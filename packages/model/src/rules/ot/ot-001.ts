/**
 * C4V-OT-001 (spec §11, §15): an OT element (asset or system at ISA-95 level ≤ 2) connected
 * directly to a level-4 system, bypassing level 3 and the zone boundary. Levels default by system
 * category (spec §7) and asset kind (spec §11); parts count with their system's level. A
 * middleware at level 3 makes the connection indirect. Found by the OT boundary analysis.
 */

import { otBoundary } from "../../analysis/ot-boundary";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import type { CompanyModel } from "../../model";
import { selectionOf } from "../../source";
import type { Rule } from "../rule";

export const ot001: Rule = {
  code: "C4V-OT-001",
  severity: "warning",
  check(model: CompanyModel): readonly Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    for (const crossing of otBoundary(model)) {
      const bypass = crossing.bypass;
      const declaration = model.elements[crossing.interface];
      if (bypass === undefined || declaration === undefined) continue;
      diagnostics.push({
        code: ot001.code,
        severity: ot001.severity,
        params: {
          interface: crossing.interface,
          element: bypass.element,
          level: bypass.level,
          system: bypass.system,
        },
        target: crossing.interface,
        source: selectionOf(declaration.provenance),
      });
    }
    return diagnostics.sort(compareDiagnostics);
  },
};
