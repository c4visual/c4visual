import * as bpmn from "@c4visual/bpmn";
import { expect, test } from "vitest";

// Changing the list is fine, but deliberate: update packages/bpmn/CLAUDE.md ("Public API").
test("the package exports exactly the documented runtime API", () => {
  expect(Object.keys(bpmn).sort()).toEqual([
    "bpmnFilePaths",
    "bpmnLinkRules",
    "bpmnSemanticsEqual",
    "bpmnUnlistedChanges",
    "checkBpmnLinks",
    "diffBpmn",
    "exchangeNames",
    "flowGraph",
    "generateBpmn",
    "parseBpmn",
    "parseBpmnFiles",
    "processBranches",
    "processCoverage",
    "stepOrder",
    "unknownLinkIds",
  ]);
});
