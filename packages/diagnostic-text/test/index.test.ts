import * as diagnosticText from "@c4visual/diagnostic-text";
import { expect, test } from "vitest";

// mcp, cli, web and server build on this API. Changing the list is fine, but deliberate: update
// packages/diagnostic-text/CLAUDE.md in the same change.
test("the package exports exactly the documented runtime API", () => {
  expect(Object.keys(diagnosticText).sort()).toEqual([
    "STEP_PARAMS",
    "diagnosticTexts",
    "dslPath",
    "messageParams",
    "renderDiagnostic",
    "renderDiagnosticWith",
  ]);
});
