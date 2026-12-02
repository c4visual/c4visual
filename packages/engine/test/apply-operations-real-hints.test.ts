import { applyOperations, compile } from "@c4visual/engine";
import type { EditOperation, FileSet } from "@c4visual/model";
import { expect, test } from "vitest";
import { fileSet, reordered } from "./helpers";

// No module mocks: exercise the real BPMN parser/order, engine hints and linkStep CST insertion.
// The two ready branches deliberately disagree in XML order, lexical id order and DI x position.
const DSL = "departments/sales/sales.c4v";
const BPMN = "departments/sales/processes/draft.bpmn";
const XML = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"
  xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI"
  xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Definitions" targetNamespace="urn:test">
  <bpmn:process id="Process">
    <bpmn:startEvent id="Start" />
    <bpmn:task id="Task_First" name="Erfassen" />
    <bpmn:exclusiveGateway id="Split" />
    <bpmn:task id="Task_A_Right" name="Rechter Zweig" />
    <bpmn:task id="Task_Z_Left" name="Linker Zweig" />
    <bpmn:exclusiveGateway id="Join" />
    <bpmn:task id="Task_Last" name="Abschließen" />
    <bpmn:endEvent id="End" />
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Task_First" />
    <bpmn:sequenceFlow id="F2" sourceRef="Task_First" targetRef="Split" />
    <bpmn:sequenceFlow id="F3" sourceRef="Split" targetRef="Task_A_Right" />
    <bpmn:sequenceFlow id="F4" sourceRef="Split" targetRef="Task_Z_Left" />
    <bpmn:sequenceFlow id="F5" sourceRef="Task_A_Right" targetRef="Join" />
    <bpmn:sequenceFlow id="F6" sourceRef="Task_Z_Left" targetRef="Join" />
    <bpmn:sequenceFlow id="F7" sourceRef="Join" targetRef="Task_Last" />
    <bpmn:sequenceFlow id="F8" sourceRef="Task_Last" targetRef="End" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram">
    <bpmndi:BPMNPlane id="Plane" bpmnElement="Process">
      <bpmndi:BPMNShape id="Shape_Left" bpmnElement="Task_Z_Left">
        <dc:Bounds x="200" y="100" width="100" height="80" />
      </bpmndi:BPMNShape>
      <bpmndi:BPMNShape id="Shape_Right" bpmnElement="Task_A_Right">
        <dc:Bounds x="400" y="200" width="100" height="80" />
      </bpmndi:BPMNShape>
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;
const EXPECTED = ["Task_First", "Task_Z_Left", "Task_A_Right", "Task_Last"];
const operations: readonly EditOperation[] = [
  // Link the right branch first: a later operation must insert the left branch before it.
  { op: "linkStep", process: "process:draft", step: "Task_A_Right", manual: true },
  { op: "linkStep", process: "process:draft", step: "Task_Z_Left", manual: true },
];

function workspace(bpmnPresent: boolean): FileSet {
  return fileSet({
    "catalog/org.c4v": 'company example "Example" {}',
    [DSL]: [
      "// Keep this comment and the existing step declarations.",
      'department sales "Sales" {',
      '  process draft "Draft" {',
      '    bpmn "processes/draft.bpmn"',
      '    step Task_First "Erfassen" { manual } // first stays',
      '    step Task_Last "Abschließen" { manual } // last stays',
      "  }",
      "}",
      "",
    ].join("\n"),
    ...(bpmnPresent ? { [BPMN]: XML } : {}),
  });
}

test.each(["workspace", "extraChanges"] as const)(
  "real linkStep inserts missing steps in BPMN display order from %s",
  async (source) => {
    const files = workspace(source === "workspace");
    const original = new Map(files);
    const options = {
      // Findings delta is not under test; spare a second compile of the input fixture.
      base: { diagnostics: [] },
      ...(source === "extraChanges"
        ? { extraChanges: { upsert: [{ path: BPMN, content: XML }], delete: [] } }
        : {}),
    };
    const result = await applyOperations(files, operations, options);
    if (!result.ok) throw new Error(JSON.stringify(result));
    const text = result.files.get(DSL);
    expect([...(text ?? "").matchAll(/^[ \t]*step (\w+)/gm)].map((match) => match[1])).toEqual(
      EXPECTED,
    );
    expect(text).toContain('step Task_First "Erfassen" { manual } // first stays');
    expect(text).toContain('step Task_Last "Abschließen" { manual } // last stays');
    expect(text).toContain("// Keep this comment");
    const process = result.result.model.elements["process:draft"];
    expect(process?.kind === "process" && process.steps.map(({ id }) => id)).toEqual(EXPECTED);
    expect(result.result.stepSequences["process:draft"]?.order).toEqual([
      "Start",
      "Task_First",
      "Split",
      "Task_Z_Left",
      "Task_A_Right",
      "Join",
      "Task_Last",
      "End",
    ]);
    expect(result.result.bpmnCoverage).toMatchObject([
      { process: "process:draft", total: 4, mapped: EXPECTED },
    ]);
    expect(result.result.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
    expect(result.edits).toHaveLength(2);
    expect(result.edits.every((edit) => edit.files.every(({ file }) => file === DSL))).toBe(true);
    const final = new Map([...files, ...result.files]);
    expect(final.get(BPMN)).toBe(XML);
    expect(result.files.has(BPMN)).toBe(source === "extraChanges");
    expect(files).toEqual(original);
    expect(result.result).toStrictEqual(await compile(final));
    expect(await applyOperations(reordered(files), operations, options)).toStrictEqual(result);
  },
);
