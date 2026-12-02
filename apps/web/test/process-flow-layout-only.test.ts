/**
 * A diagram whose sequence flows were reconnected (the order of its steps changed) is
 * not "only the layout". Task ids and names stay; Start → Approve → Pay → End becomes
 * Start → Pay → Approve → End by reconnecting the three flows (bpmn-js keeps a flow's id when an
 * end is dragged to another shape). `diffBpmn` reports the reconnections; the save dialog
 * (`diagramChanges`) and the review (`processChanges`) must not call this layout-only.
 */
import { type BpmnDocument, diffBpmn, parseBpmn } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { diagramChanges } from "../src/features/process-edit/save";
import { processChanges } from "../src/features/proposals/process-changes";

function diagram(flows: readonly (readonly [string, string, string])[]): string {
  const nodes = ["Start", "Approve", "Pay", "End"];
  const incoming = (id: string) =>
    flows
      .filter(([, , target]) => target === id)
      .map(([flow]) => `<bpmn:incoming>${flow}</bpmn:incoming>`);
  const outgoing = (id: string) =>
    flows
      .filter(([, source]) => source === id)
      .map(([flow]) => `<bpmn:outgoing>${flow}</bpmn:outgoing>`);
  const element = (id: string) => {
    const tag = id === "Start" ? "startEvent" : id === "End" ? "endEvent" : "task";
    return `<bpmn:${tag} id="${id}" name="${id}">${incoming(id).join("")}${outgoing(id).join("")}</bpmn:${tag}>`;
  };
  const shapes = nodes
    .map(
      (id, index) =>
        `<bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="${100 + index * 150}" y="100" width="100" height="80" /></bpmndi:BPMNShape>`,
    )
    .join("");
  const edges = flows
    .map(
      ([flow]) =>
        `<bpmndi:BPMNEdge id="${flow}_di" bpmnElement="${flow}"><di:waypoint x="0" y="0" /><di:waypoint x="1" y="1" /></bpmndi:BPMNEdge>`,
    )
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:process id="Process_1" isExecutable="false">
    ${nodes.map(element).join("\n    ")}
    ${flows.map(([id, source, target]) => `<bpmn:sequenceFlow id="${id}" sourceRef="${source}" targetRef="${target}" />`).join("\n    ")}
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_1"><bpmndi:BPMNPlane id="Plane_1" bpmnElement="Process_1">${shapes}${edges}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
}

/** Start → Approve → Pay → End. */
const BEFORE = diagram([
  ["Flow_1", "Start", "Approve"],
  ["Flow_2", "Approve", "Pay"],
  ["Flow_3", "Pay", "End"],
]);
/** Start → Pay → Approve → End: the same flow ids, reconnected. */
const AFTER = diagram([
  ["Flow_1", "Start", "Pay"],
  ["Flow_2", "Pay", "Approve"],
  ["Flow_3", "Approve", "End"],
]);

async function documents(): Promise<readonly [BpmnDocument, BpmnDocument]> {
  const before = await parseBpmn(BEFORE);
  const after = await parseBpmn(AFTER);
  if (!before.ok || !after.ok) throw new Error("does not parse");
  return [before.document, after.document];
}

describe("a reconnected flow (the step order changed) is not layout-only", () => {
  test("diffBpmn sees the reconnections; task ids and names are unchanged", async () => {
    const [before, after] = await documents();
    const diff = diffBpmn(before, after);
    expect(diff.flowNodes.added).toEqual([]);
    expect(diff.flowNodes.removed).toEqual([]);
    expect(diff.flowNodes.renamed).toEqual([]);
    expect(diff.flowNodes.retyped).toEqual([]);
    expect(diff.flowNodes.moved).toEqual([]);
    expect(diff.sequenceFlows.reconnected.map((flow) => flow.id)).toEqual([
      "Flow_1",
      "Flow_2",
      "Flow_3",
    ]);
  });

  test("the save dialog (ÄNDERUNGEN AM DIAGRAMM) does not say only the layout changed", async () => {
    const [before, after] = await documents();
    const changes = diagramChanges(before, after);
    // save-dialog.tsx: layoutOnly renders processEdit.saveDialog.diagramLayout,
    // "Nur die Anordnung im Diagramm hat sich geändert."; flows renders diagramFlows instead.
    expect(changes.layoutOnly).toBe(false);
    expect(changes.flows.map((flow) => [flow.id, flow.source.id, flow.target.id])).toEqual([
      ["Flow_1", "Start", "Pay"],
      ["Flow_2", "Pay", "Approve"],
      ["Flow_3", "Approve", "End"],
    ]);
  });

  test("the review (Änderungen im Ablauf) does not say only the layout changed", async () => {
    const [before, after] = await documents();
    const changes = processChanges(before, after, undefined, true);
    // process-changes-panel.tsx: layoutOnly renders processEdit.saveDialog.diagramLayout; flows
    // renders diagramFlows instead.
    expect(changes.layoutOnly).toBe(false);
    expect(changes.flows.map((flow) => flow.change)).toEqual([
      "reconnected",
      "reconnected",
      "reconnected",
    ]);
    expect(changes.elements).toEqual({});
  });

  test("control: only the shapes moved is still layout-only", async () => {
    const [before] = await documents();
    const moved = await parseBpmn(BEFORE.replace('x="100" y="100"', 'x="120" y="140"'));
    if (!moved.ok) throw new Error("does not parse");
    expect(diagramChanges(before, moved.document).layoutOnly).toBe(true);
    expect(processChanges(before, moved.document, undefined, true).layoutOnly).toBe(true);
  });
});
