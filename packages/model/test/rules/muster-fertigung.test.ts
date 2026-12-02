import { compareDiagnostics, type Diagnostic } from "@c4visual/model";
import { expect, test } from "vitest";
import { cap001 } from "../../src/rules/cap/cap-001";
import { ot001 } from "../../src/rules/ot/ot-001";
import { pr003 } from "../../src/rules/pr/pr-003";
import { pr005 } from "../../src/rules/pr/pr-005";
import { pr006 } from "../../src/rules/pr/pr-006";
import { musterMaschinenbau, O2C_SEQUENCE } from "../fixtures/muster-fertigung";

// The example README's expected diagnostics, restricted to the codes of this package's process,
// OT and capability rules. The engine's golden test checks the full list on the real files.
test("the example yields exactly its expected PR, OT and CAP findings", () => {
  const m = musterMaschinenbau();
  const context = { stepSequences: { "process:o2c": O2C_SEQUENCE } };
  const diagnostics: Diagnostic[] = [
    ...pr003.check(m, context),
    ...pr005.check(m, context),
    ...pr006.check(m),
    ...ot001.check(m),
    ...cap001.check(m),
  ].sort(compareDiagnostics);
  expect(diagnostics.map((d) => [d.severity, d.code, d.target])).toEqual([
    ["info", "C4V-CAP-001", "capability:qualitaetspruefung"],
    ["warning", "C4V-OT-001", "interface:sps_erp_direkt"],
    ["warning", "C4V-PR-003", "process:o2c"],
  ]);
});
