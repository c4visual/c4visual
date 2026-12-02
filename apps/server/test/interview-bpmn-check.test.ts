import { parseBpmnFiles } from "@c4visual/bpmn";
import { compile } from "@c4visual/engine";
import { allElements, type FileSet } from "@c4visual/model";
import { expect, test } from "vitest";
import { bpmnCheck } from "../src/ai/eval/interview-workflow.ts";
import type { IdentityMatch } from "../src/ai/eval/score-matching.ts";

const DSL = "departments/sales/sales.c4v",
  BPMN_PATH = "departments/sales/processes/fulfil.bpmn";
const BASE = {
  "c4visual.json": '{"dslVersion":"0"}',
  "catalog/org.c4v": 'company demo "Demo" {}',
  "catalog/systems.c4v": 'system crm "CRM" {owner sales}',
};
const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Defs" targetNamespace="urn:test">
  <bpmn:process id="Process_Fulfil" isExecutable="false">
    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Task_Capture" name="Capture order" />
    <bpmn:endEvent id="End" />
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Task_Capture" />
    <bpmn:sequenceFlow id="F2" sourceRef="Task_Capture" targetRef="End" />
  </bpmn:process>
</bpmn:definitions>
`;
const WITH_BPMN = `process fulfil "Fulfil order" {
    bpmn "processes/fulfil.bpmn"
    step Task_Capture { system crm }
  }`;
const DSL_ONLY = `process fulfil "Fulfil order" { step capture "Capture order" { system crm } }`;
const PICK = `process pick "Pick" { step pick "Pick goods" { system crm } }`;

const tree = (processes: readonly string[], bpmn: boolean): FileSet =>
  new Map(
    Object.entries({
      ...BASE,
      [DSL]: `department sales "Sales" {\n  ${processes.join("\n  ")}\n}`,
      ...(bpmn ? { [BPMN_PATH]: BPMN } : {}),
    }),
  );

async function run(expectedFiles: FileSet, actualFiles: FileSet) {
  const [expected, actual] = await Promise.all([compile(expectedFiles), compile(actualFiles)]);
  const actualKeys = new Set<string>(allElements(actual.model).map((e) => e.key));
  // The scorer's identity matching, by equal key: enough for these one-process fixtures.
  const matches: IdentityMatch[] = allElements(expected.model)
    .filter((e) => e.kind === "process" && actualKeys.has(e.key))
    .map((e) => ({ expected: e.key, actual: e.key, method: "key" }));
  return bpmnCheck({
    department: "org:sales",
    expected,
    actual,
    actualBpmn: await parseBpmnFiles(actualFiles, actualFiles.has(BPMN_PATH) ? [BPMN_PATH] : []),
    matches,
  });
}

test("an expected BPMN process the actual result omits is missing, not not-applicable", async () => {
  expect(await run(tree([WITH_BPMN], true), tree([], false))).toMatchObject({
    status: "failed",
    reason: "missing_or_incomplete_bpmn",
    evidence: {
      processes: [],
      expected: [{ process: "process:fulfil", bpmnFile: BPMN_PATH, actual: null }],
      missing: ["process:fulfil"],
    },
  });
});

test("an expected BPMN process produced DSL-only is missing", async () => {
  expect(await run(tree([WITH_BPMN], true), tree([DSL_ONLY], false))).toMatchObject({
    status: "failed",
    reason: "missing_or_incomplete_bpmn",
    evidence: { dslOnly: ["process:fulfil"], missing: ["process:fulfil"] },
  });
});

test("DSL-only processes with a DSL-only expectation require no BPMN on either side", async () => {
  expect(await run(tree([DSL_ONLY], false), tree([DSL_ONLY], false))).toEqual({
    status: "not_run",
    reason: "no_referenced_bpmn",
    evidence: {
      processes: ["process:fulfil"],
      referenced: [],
      dslOnly: ["process:fulfil"],
      expected: [],
      missing: [],
      coverage: [],
    },
  });
});

test("a DSL-only process does not become missing because another process references BPMN", async () => {
  expect(await run(tree([WITH_BPMN, PICK], true), tree([WITH_BPMN, PICK], true))).toMatchObject({
    status: "verified",
    evidence: {
      referenced: ["process:fulfil"],
      dslOnly: ["process:pick"],
      missing: [],
      coverage: [{ process: "process:fulfil", total: 1, unmapped: [] }],
    },
  });
});
