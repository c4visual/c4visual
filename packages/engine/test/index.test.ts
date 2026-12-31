import * as engine from "@c4visual/engine";
import { expect, test } from "vitest";

// Changing the list is fine, but deliberate: update packages/engine/CLAUDE.md ("Public API").
test("the package exports exactly the documented runtime API", () => {
  expect(Object.keys(engine).sort()).toEqual([
    "FILE_KINDS",
    "SCAFFOLD_VALUE_STREAMS_FILE",
    "STARTER_ORGANIZATION_FILE",
    "SUPPORTED_DSL_VERSIONS",
    "UNSUPPORTED_DSL_VERSION",
    "WORKSPACE_CONFIG_FILE",
    "applyOperations",
    "checkDslVersion",
    "classifyFile",
    "closestAllowedValue",
    "compile",
    "createCompiler",
    "exchangeTexts",
    "identifierOf",
    "planHashOf",
    "planProcessDiagram",
    "planProcessDraft",
    "plannedDeclarations",
    "scaffoldFiles",
    "setInstructionWarnings",
    "starterWorkspace",
    "summarizeOperation",
    "validateProcessDraftResult",
  ]);
});
