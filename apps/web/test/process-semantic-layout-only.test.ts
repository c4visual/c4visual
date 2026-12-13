/**
 * Changes that `diffBpmn` does not list are no layout (#436): a throwing link event that leads
 * to another catching one, a branch's label, a boundary event moved to another task. The save
 * dialog (`diagramChanges`) and the review (`processChanges`) decide alike, say "other changes"
 * instead of "only the layout", and still call shapes moved on the canvas layout-only.
 */
import { type BpmnDocument, parseBpmn } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { diagramChanges } from "../src/features/process-edit/save";
import { processChanges } from "../src/features/proposals/process-changes";

interface Variant {
  readonly link?: string;
  readonly label?: string;
  readonly attachedTo?: string;
  readonly x?: number;
}

function diagram(variant: Variant = {}): string {
  const { link = "A", label = "", attachedTo = "Approve", x = 100 } = variant;
  const shape = (id: string, left: number) =>
    `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="${left}" y="100" width="100" height="80" /></bpmndi:BPMNShape>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
    <bpmn:startEvent id="Start" name="Start" />
    <bpmn:exclusiveGateway id="Gate" name="Ok?" />
    <bpmn:task id="Approve" name="Approve" />
    <bpmn:task id="Pay" name="Pay" />
    <bpmn:intermediateThrowEvent id="Throw" name="Weiter"><bpmn:linkEventDefinition id="Def_T" name="${link}" /></bpmn:intermediateThrowEvent>
    <bpmn:intermediateCatchEvent id="Catch" name="Weiter"><bpmn:linkEventDefinition id="Def_C" name="A" /></bpmn:intermediateCatchEvent>
    <bpmn:boundaryEvent id="Timer" attachedToRef="${attachedTo}"><bpmn:timerEventDefinition id="Def_Timer" /></bpmn:boundaryEvent>
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start" targetRef="Gate" />
    <bpmn:sequenceFlow id="Flow_2"${label === "" ? "" : ` name="${label}"`} sourceRef="Gate" targetRef="Approve" />
    <bpmn:sequenceFlow id="Flow_3" sourceRef="Gate" targetRef="Throw" />
    <bpmn:sequenceFlow id="Flow_4" sourceRef="Catch" targetRef="Pay" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_1"><bpmndi:BPMNPlane id="Plane_1" bpmnElement="Process_1">${shape("Approve", x)}${shape("Pay", 400)}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
}

async function documentOf(variant: Variant = {}): Promise<BpmnDocument> {
  const parsed = await parseBpmn(diagram(variant));
  if (!parsed.ok) throw new Error("does not parse");
  return parsed.document;
}

describe("changes diffBpmn does not list are no layout, on both screens", () => {
  test.each([
    ["a link event that leads elsewhere", { link: "B" }],
    ["a branch label", { label: "Approved" }],
    ["a boundary event on another task", { attachedTo: "Pay" }],
  ] as const)("%s: other changes, never „only the layout“", async (_name, variant) => {
    const before = await documentOf();
    const after = await documentOf(variant);
    const saved = diagramChanges(before, after);
    expect([saved.layoutOnly, saved.unlisted]).toEqual([false, true]);
    const reviewed = processChanges(before, after, undefined, true);
    expect([reviewed.layoutOnly, reviewed.unlisted]).toEqual([false, true]);
  });

  test("control: shapes moved alone are layout on both screens", async () => {
    const before = await documentOf();
    const after = await documentOf({ x: 160 });
    const saved = diagramChanges(before, after);
    expect([saved.layoutOnly, saved.unlisted]).toEqual([true, false]);
    const reviewed = processChanges(before, after, undefined, true);
    expect([reviewed.layoutOnly, reviewed.unlisted]).toEqual([true, false]);
  });
});
