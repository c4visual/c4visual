import {
  type ProcessDescription,
  type ProcessDescriptionIssue,
  validateProcessDescription,
} from "@c4visual/model";
import { layoutDraft } from "./generate-layout";
import type { BpmnBounds } from "./types";

export type BpmnGenerationResult =
  | { readonly ok: true; readonly xml: string }
  | { readonly ok: false; readonly issues: readonly ProcessDescriptionIssue[] };

/** All authored attributes are escaped. Task links/open points are intentionally not XML input. */
function attribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
/** Synthetic ids never shadow supplied ids, including truncated-prefix collisions. No random ids. */
function allocator(value: ProcessDescription): (prefix: string, id: string) => string {
  const taken = new Set([
    value.id,
    value.pool.id,
    ...value.lanes.map(({ id }) => id),
    ...value.nodes.map(({ id }) => id),
    ...value.flows.map(({ id }) => id),
  ]);
  return (prefix, id) => {
    const base = `${prefix}_${id}`.slice(0, 100);
    let result = base;
    for (let suffix = 2; taken.has(result); suffix++) {
      const tail = `_${suffix}`;
      result = `${base.slice(0, 100 - tail.length)}${tail}`;
    }
    taken.add(result);
    return result;
  };
}
/**
 * New diagrams only. Structurally invalid typed input is refused with no partial XML.
 * `callActivities`: the ids of the tasks to draw as call activities, those whose step names the
 * process that describes it (ADR-0048). Only the element's tag differs.
 */
export function generateBpmn(
  description: ProcessDescription,
  callActivities: ReadonlySet<string> = new Set(),
): BpmnGenerationResult {
  const issues = validateProcessDescription(description);
  if (issues.length > 0) return { ok: false, issues };
  const layout = layoutDraft(description);
  const allocate = allocator(description);
  const definitions = allocate("Definitions", description.id);
  const collaboration = allocate("Collaboration", description.id);
  const laneSet = allocate("LaneSet", description.id);
  const diagram = allocate("Diagram", description.id);
  const plane = allocate("Plane", description.id);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="${definitions}" targetNamespace="urn:c4visual:interview" exporter="C4visual">`,
    `  <bpmn:collaboration id="${collaboration}">`,
    `    <bpmn:participant id="${description.pool.id}" name="${attribute(description.name)}" processRef="${description.id}" />`,
    "  </bpmn:collaboration>",
    `  <bpmn:process id="${description.id}" name="${attribute(description.name)}" isExecutable="false">`,
    `    <bpmn:laneSet id="${laneSet}">`,
  ];
  for (const lane of description.lanes) {
    lines.push(`      <bpmn:lane id="${lane.id}" name="${attribute(lane.name)}">`);
    for (const node of description.nodes)
      if (node.lane === lane.id)
        lines.push(`        <bpmn:flowNodeRef>${node.id}</bpmn:flowNodeRef>`);
    lines.push("      </bpmn:lane>");
  }
  lines.push("    </bpmn:laneSet>");
  const labels = new Map<string, string>();
  for (const node of description.nodes) {
    const tag =
      node.kind === "noneStart"
        ? "startEvent"
        : node.kind === "noneEnd"
          ? "endEvent"
          : node.kind === "task"
            ? callActivities.has(node.id)
              ? "callActivity"
              : "task"
            : node.kind === "parallelSplit" || node.kind === "parallelJoin"
              ? "parallelGateway"
              : "exclusiveGateway";
    const name = "name" in node && node.name !== undefined ? ` name="${attribute(node.name)}"` : "";
    // A loop is an exclusive merge before the repeated part and an exclusive split after it.
    const direction =
      node.kind === "xorSplit" || node.kind === "parallelSplit" || node.kind === "loopSplit"
        ? ' gatewayDirection="Diverging"'
        : node.kind === "xorJoin" || node.kind === "parallelJoin" || node.kind === "loopJoin"
          ? ' gatewayDirection="Converging"'
          : "";
    lines.push(`    <bpmn:${tag} id="${node.id}"${name}${direction}>`);
    for (const flow of description.flows) {
      if (flow.target === node.id) lines.push(`      <bpmn:incoming>${flow.id}</bpmn:incoming>`);
      if (flow.source === node.id) lines.push(`      <bpmn:outgoing>${flow.id}</bpmn:outgoing>`);
    }
    lines.push(`    </bpmn:${tag}>`);
    if (node.kind === "xorSplit")
      for (const branch of node.branches) labels.set(branch.flow, branch.label);
    if (node.kind === "loopSplit")
      for (const branch of [node.repeat, node.exit]) labels.set(branch.flow, branch.label);
  }
  for (const flow of description.flows) {
    const name = labels.get(flow.id);
    lines.push(
      `    <bpmn:sequenceFlow id="${flow.id}" sourceRef="${flow.source}" targetRef="${flow.target}"${name === undefined ? "" : ` name="${attribute(name)}"`} />`,
    );
  }
  lines.push(
    "  </bpmn:process>",
    `  <bpmndi:BPMNDiagram id="${diagram}">`,
    `    <bpmndi:BPMNPlane id="${plane}" bpmnElement="${collaboration}">`,
  );
  const bounds = (box: BpmnBounds, indent: string) =>
    `${indent}<dc:Bounds x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" />`;
  const label = (id: string, box: BpmnBounds, indent: string) => {
    lines.push(
      `${indent}<bpmndi:BPMNLabel id="${allocate("Label", id)}">`,
      bounds(box, `${indent}  `),
      `${indent}</bpmndi:BPMNLabel>`,
    );
  };
  const shape = (id: string, box: BpmnBounds, horizontal: boolean, nameBox?: BpmnBounds) => {
    lines.push(
      `      <bpmndi:BPMNShape id="${allocate("Shape", id)}" bpmnElement="${id}"${horizontal ? ' isHorizontal="true"' : ""}>`,
      bounds(box, "        "),
    );
    if (nameBox) label(id, nameBox, "        ");
    lines.push("      </bpmndi:BPMNShape>");
  };
  shape(description.pool.id, layout.pool, true);
  for (const lane of description.lanes) {
    const box = layout.lanes.get(lane.id);
    if (box) shape(lane.id, box, true);
  }
  for (const node of description.nodes) {
    const box = layout.nodes.get(node.id);
    if (box) shape(node.id, box, false, layout.labels.get(node.id));
  }
  for (const flow of description.flows) {
    const edge = layout.edges.get(flow.id);
    if (!edge) continue;
    lines.push(
      `      <bpmndi:BPMNEdge id="${allocate("Edge", flow.id)}" bpmnElement="${flow.id}">`,
    );
    for (const point of edge.points)
      lines.push(`        <di:waypoint x="${point.x}" y="${point.y}" />`);
    if (edge.label) label(flow.id, edge.label, "        ");
    lines.push("      </bpmndi:BPMNEdge>");
  }
  lines.push("    </bpmndi:BPMNPlane>", "  </bpmndi:BPMNDiagram>", "</bpmn:definitions>", "");
  return { ok: true, xml: lines.join("\n") };
}
