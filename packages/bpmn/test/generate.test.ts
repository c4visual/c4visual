import { flowGraph, parseBpmn, stepOrder } from "@c4visual/bpmn";
import type {
  ProcessDescription,
  ProcessDescriptionFlow,
  ProcessDescriptionNode,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  choices,
  loop,
  parallel,
  sequential,
  terminalChoice,
} from "../../model/test/process-description-fixtures";
import { generateBpmn } from "../src/generate";
import { layoutDraft } from "../src/generate-layout";
import { interviewDescription, interviewFlowsDescription } from "./generate-fixture";
import { scanXml } from "./xml-scan";

test("new nested and separately terminal diagrams parse with real lanes, flow refs and DI", async () => {
  for (const description of [choices(2), terminalChoice(2)]) {
    const generated = generateBpmn(description);
    if (!generated.ok) throw Error(JSON.stringify(generated.issues));
    const parsed = await parseBpmn(generated.xml);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw Error(parsed.error.message);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.document.participants).toHaveLength(1);
    expect(parsed.document.processes).toHaveLength(1);
    expect(new Set(stepOrder(parsed.document))).toEqual(
      new Set(description.nodes.map(({ id }) => id)),
    );
    const graph = flowGraph(parsed.document);
    expect(graph.unreached).toEqual([]);
    for (const node of description.nodes) {
      expect(parsed.document.flowNodes.find(({ id }) => id === node.id)).toMatchObject({
        lane: node.lane,
        bounds: expect.any(Object),
      });
      const targets = description.flows
        .filter(({ source }) => source === node.id)
        .map(({ target }) => target)
        .sort();
      expect(graph.successors[node.id] ?? []).toEqual(targets);
    }
  }
});

test("unsupported descriptions are refused before any XML exists", () => {
  const generated = generateBpmn(choices(3));
  expect(generated).toMatchObject({
    ok: false,
    issues: expect.arrayContaining([expect.objectContaining({ reason: "nesting_too_deep" })]),
  });
  expect(generated).not.toHaveProperty("xml");
});

function xml(value: ProcessDescription): string {
  const result = generateBpmn(value);
  if (!result.ok) throw Error(JSON.stringify(result.issues));
  return result.xml;
}
test("a task to draw as a call activity differs in its tag only, and stays a task", async () => {
  const description = sequential(2);
  const plain = xml(description);
  const [called, other] = description.nodes.filter(({ kind }) => kind === "task");
  if (called === undefined || other === undefined) throw Error("no tasks");
  const result = generateBpmn(description, new Set([called.id]));
  if (!result.ok) throw Error(JSON.stringify(result.issues));
  expect(result.xml).toContain(`<bpmn:callActivity id="${called.id}"`);
  expect(result.xml).toContain(`<bpmn:task id="${other.id}"`);
  expect(result.xml.replaceAll("bpmn:callActivity", "bpmn:task")).toBe(plain);
  const parsed = await parseBpmn(result.xml);
  if (!parsed.ok) throw Error(parsed.error.message);
  expect(parsed.document.flowNodes.find(({ id }) => id === called.id)).toMatchObject({
    type: "bpmn:CallActivity",
    task: true,
  });
});
test("byte-identical output preserves supplied IDs, Unicode and all escaped attribute text", async () => {
  const base = sequential();
  const name = `Prüfen "Kunde" & <Auftrag> 'intern' 🌍`;
  const value = {
    ...base,
    name,
    nodes: base.nodes.map((node) =>
      node.kind === "task"
        ? {
            ...node,
            name,
            links: {
              system: "element:must_not_leak" as const,
              reads: ["data:must_not_leak" as const],
              via: ["interface:must_not_leak" as const],
              manual: true,
            },
          }
        : node,
    ),
  };
  const before = JSON.stringify(value);
  const first = xml(value);
  expect(xml(value)).toBe(first);
  expect(JSON.stringify(value)).toBe(before);
  expect(first).toContain("&quot;Kunde&quot; &amp; &lt;Auftrag&gt; &apos;intern&apos;");
  expect(first).not.toMatch(/must_not_leak|extensionElements|manualTask|dataObject|messageFlow/);
  const parsed = await parseBpmn(first);
  if (!parsed.ok) throw Error(parsed.error.message);
  expect(parsed.document.flowNodes.find(({ id }) => id === "Task_0")?.name).toBe(name);
  const scan = scanXml(first);
  const ids = scan.elements.flatMap((element) =>
    element.attributes.filter((attribute) => attribute.local === "id").map(({ value }) => value),
  );
  expect(new Set(ids).size).toBe(ids.length);
  expect(scan.elements.filter(({ local }) => local === "BPMNShape")).toHaveLength(
    value.nodes.length + value.lanes.length + 1,
  );
  expect(scan.elements.filter(({ local }) => local === "BPMNEdge")).toHaveLength(
    value.flows.length,
  );
});
test("unequal branches and empty choices keep every edge segment clear of other node shapes", async () => {
  const base = choices();
  const longer: ProcessDescription = {
    ...base,
    nodes: [
      ...base.nodes,
      { id: "Task_A_Second", kind: "task", name: "Weiter prüfen", lane: "Lane_Sales" },
    ],
    flows: [
      ...base.flows.map((flow) =>
        flow.source === "Task_A_0" ? { ...flow, target: "Task_A_Second" } : flow,
      ),
      { id: "To_Join_A_Second", source: "Task_A_Second", target: "Join_0" },
    ],
  };
  const empty: ProcessDescription = {
    ...base,
    nodes: base.nodes.filter(({ id }) => id !== "Task_B_0"),
    flows: base.flows
      .filter(({ source }) => source !== "Task_B_0")
      .map((flow) => (flow.id === "Branch_B_0" ? { ...flow, target: "Join_0" } : flow)),
  };
  for (const value of [longer, empty, choices(2), terminalChoice(2)]) {
    await expectXmlEdgesClear(value);
    const layout = layoutDraft(value);
    for (const flow of value.flows) {
      const points = layout.edges.get(flow.id)?.points ?? [];
      expect(points.length).toBeGreaterThanOrEqual(2);
      for (const [index, point] of points.entries()) {
        const next = points[index + 1];
        if (!next) continue;
        expect(point.x === next.x || point.y === next.y).toBe(true);
        for (const [id, box] of layout.nodes) {
          if (id === flow.source || id === flow.target) continue;
          const crosses =
            point.x === next.x
              ? point.x > box.x &&
                point.x < box.x + box.width &&
                Math.max(point.y, next.y) > box.y &&
                Math.min(point.y, next.y) < box.y + box.height
              : point.y > box.y &&
                point.y < box.y + box.height &&
                Math.max(point.x, next.x) > box.x &&
                Math.min(point.x, next.x) < box.x + box.width;
          expect(crosses, `${flow.id} crosses ${id}`).toBe(false);
        }
      }
    }
  }
});

test("synthetic IDs avoid supplied names and cropped-prefix collisions without changing source IDs", async () => {
  const base = sequential(4);
  const longA = `${"T".repeat(99)}A`;
  const longB = `${"T".repeat(99)}B`;
  const remap = new Map([
    ["Task_0", "Definitions_Process_Sales"],
    ["Task_1", "Shape_Start"],
    ["Task_2", longA],
    ["Task_3", longB],
    ["Flow_0", "Plane_Process_Sales"],
    ["Flow_1", "LaneSet_Process_Sales"],
    ["Flow_2", "Label_Start"],
  ]);
  const id = (key: string) => remap.get(key) ?? key;
  const value: ProcessDescription = {
    ...base,
    pool: { id: "Collaboration_Process_Sales" },
    lanes: base.lanes.map((lane) => ({ ...lane, id: "Diagram_Process_Sales" })),
    nodes: base.nodes.map((node) => ({
      ...node,
      id: id(node.id),
      lane: "Diagram_Process_Sales",
      ...(node.kind === "noneStart" ? { name: "Anfrage" } : {}),
    })),
    flows: base.flows.map((flow) => ({
      id: id(flow.id),
      source: id(flow.source),
      target: id(flow.target),
    })),
  };
  const generated = xml(value);
  const ids = scanXml(generated).elements.flatMap((element) =>
    element.attributes.filter((attribute) => attribute.local === "id").map(({ value }) => value),
  );
  expect(ids).toContain("Definitions_Process_Sales_2");
  expect(ids).toContain("Shape_Start_2");
  expect(ids).toContain("Collaboration_Process_Sales_2");
  expect(ids).toContain("Label_Start_2");
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids.every((id) => id.length <= 100)).toBe(true);
  for (const key of [
    value.id,
    value.pool.id,
    ...value.lanes.map(({ id }) => id),
    ...value.nodes.map(({ id }) => id),
    ...value.flows.map(({ id }) => id),
  ])
    expect(ids.filter((id) => id === key)).toHaveLength(1);
  const parsed = await parseBpmn(generated);
  expect(parsed.ok && parsed.warnings).toEqual([]);
  expect(xml(value)).toBe(generated);
});

test("intentional lane and branch order wins over lexical IDs", async () => {
  const base = choices();
  const nodeId = (id: string) =>
    id === "Task_A_0" ? "Task_Z_First" : id === "Task_B_0" ? "Task_A_Second" : id;
  const value: ProcessDescription = {
    ...base,
    lanes: [
      { id: "Lane_Z", name: "First lane", performer: "org:sales" },
      { id: "Lane_A", name: "Second lane", performer: "role:sales.clerk" },
    ],
    nodes: base.nodes.map((node) => ({
      ...node,
      id: nodeId(node.id),
      lane: node.id === "Task_A_0" ? "Lane_A" : "Lane_Z",
    })),
    flows: base.flows.map((flow) => ({
      ...flow,
      source: nodeId(flow.source),
      target: nodeId(flow.target),
    })),
  };
  const parsed = await parseBpmn(xml(value));
  if (!parsed.ok) throw Error(parsed.error.message);
  expect(stepOrder(parsed.document)).toEqual([
    "Start",
    "Split_0",
    "Task_Z_First",
    "Task_A_Second",
    "Join_0",
    "End",
  ]);
  expect(parsed.document.lanes.find(({ id }) => id === "Lane_Z")?.bounds?.y).toBeLessThan(
    parsed.document.lanes.find(({ id }) => id === "Lane_A")?.bounds?.y ?? -1,
  );
});

test.each([false, true])(
  "long-label joined/terminal interview fixture is exact generated XML (%s)",
  async (terminal) => {
    const value = interviewDescription(terminal);
    const generated = xml(value);
    await expectXmlEdgesClear(value);
    expect(generated).not.toContain("metadata_only");
    const parsed = await parseBpmn(generated);
    if (!parsed.ok) throw Error(parsed.error.message);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.document.flowNodes.filter(({ type }) => type === "bpmn:EndEvent")).toHaveLength(
      terminal ? 2 : 1,
    );
    await expect(generated).toMatchFileSnapshot(
      `./fixtures/generated-interview-${terminal ? "terminal" : "joined"}.bpmn`,
    );
    const layout = layoutDraft(value);
    const boxes = [
      ...layout.labels.values(),
      ...[...layout.edges.values()].flatMap((edge) => (edge.label ? [edge.label] : [])),
    ];
    for (const label of boxes) {
      expect(label.x).toBeGreaterThanOrEqual(layout.pool.x);
      expect(label.y).toBeGreaterThanOrEqual(layout.pool.y);
      expect(label.x + label.width).toBeLessThanOrEqual(layout.pool.x + layout.pool.width);
      expect(label.y + label.height).toBeLessThanOrEqual(layout.pool.y + layout.pool.height);
      for (const [id, box] of layout.nodes) {
        const overlaps =
          label.x < box.x + box.width &&
          box.x < label.x + label.width &&
          label.y < box.y + box.height &&
          box.y < label.y + label.height;
        expect(overlaps, `label overlaps node ${id}`).toBe(false);
      }
    }
  },
);

function crossedLanes(): ProcessDescription {
  const base = choices();
  return {
    ...base,
    lanes: [
      { id: "Lane_A", name: "First", performer: "org:sales" },
      { id: "Lane_B", name: "Second", performer: "role:sales.second" },
      { id: "Lane_C", name: "Third", performer: "role:sales.third" },
    ],
    nodes: [
      ...base.nodes.map((node) => ({
        ...node,
        lane: node.id === "Task_B_0" ? "Lane_C" : "Lane_A",
      })),
      { id: "Task_A_Second", kind: "task", name: "A second", lane: "Lane_B" },
      { id: "Task_B_Second", kind: "task", name: "B second", lane: "Lane_A" },
    ],
    flows: [
      ...base.flows.map((flow) =>
        flow.source === "Task_A_0"
          ? { ...flow, target: "Task_A_Second" }
          : flow.source === "Task_B_0"
            ? { ...flow, target: "Task_B_Second" }
            : flow,
      ),
      { id: "Join_A_Second", source: "Task_A_Second", target: "Join_0" },
      { id: "Join_B_Second", source: "Task_B_Second", target: "Join_0" },
    ],
  };
}

async function expectXmlEdgesClear(value: ProcessDescription): Promise<void> {
  const generated = xml(value);
  const parsed = await parseBpmn(generated);
  if (!parsed.ok) throw Error(parsed.error.message);
  expect(parsed.warnings).toEqual([]);
  const elements = scanXml(generated).elements;
  const attr = (element: (typeof elements)[number], name: string) =>
    element.attributes.find(({ local }) => local === name)?.value ?? "";
  const labelIds = new Set(
    elements.filter(({ local }) => local === "BPMNLabel").map(({ owner }) => owner),
  );
  const labels = elements.filter(
    (element) => element.local === "Bounds" && labelIds.has(element.owner),
  );
  for (const edge of elements.filter(({ local }) => local === "BPMNEdge")) {
    const points = elements
      .filter((element) => element.local === "waypoint" && element.owner === edge.owner)
      .map((element) => ({ x: Number(attr(element, "x")), y: Number(attr(element, "y")) }));
    for (let index = 0; index < points.length - 1; index++) {
      const a = points[index];
      const b = points[index + 1];
      if (!a || !b) continue;
      for (const label of labels) {
        const box = {
          x: Number(attr(label, "x")),
          y: Number(attr(label, "y")),
          width: Number(attr(label, "width")),
          height: Number(attr(label, "height")),
        };
        const crosses =
          a.x === b.x
            ? a.x > box.x &&
              a.x < box.x + box.width &&
              Math.max(a.y, b.y) > box.y &&
              Math.min(a.y, b.y) < box.y + box.height
            : a.y > box.y &&
              a.y < box.y + box.height &&
              Math.max(a.x, b.x) > box.x &&
              Math.min(a.x, b.x) < box.x + box.width;
        expect(crosses, `${attr(edge, "bpmnElement")} crosses label ${label.owner}`).toBe(false);
      }
    }
  }
  for (const flow of value.flows) {
    const edge = elements.find(
      (element) => element.local === "BPMNEdge" && attr(element, "bpmnElement") === flow.id,
    );
    if (!edge) throw Error(`Missing DI for ${flow.id}`);
    const points = elements
      .filter((element) => element.local === "waypoint" && element.owner === edge.owner)
      .map((element) => ({ x: Number(attr(element, "x")), y: Number(attr(element, "y")) }));
    expect(points.length).toBeGreaterThanOrEqual(2);
    for (const [index, point] of points.entries()) {
      const next = points[index + 1];
      if (!next) continue;
      expect(point.x === next.x || point.y === next.y).toBe(true);
      for (const node of parsed.document.flowNodes) {
        if (node.id === flow.source || node.id === flow.target) continue;
        const box = node.bounds;
        if (!box) throw Error(`Missing bounds for ${node.id}`);
        const crosses =
          point.x === next.x
            ? point.x > box.x &&
              point.x < box.x + box.width &&
              Math.max(point.y, next.y) > box.y &&
              Math.min(point.y, next.y) < box.y + box.height
            : point.y > box.y &&
              point.y < box.y + box.height &&
              Math.max(point.x, next.x) > box.x &&
              Math.min(point.x, next.x) < box.x + box.width;
        expect(crosses, `${flow.id} crosses ${node.id} at ${JSON.stringify([point, next])}`).toBe(
          false,
        );
      }
    }
  }
}

test("public XML routes crossed equal-length branches through gaps between complete column bands", async () => {
  await expectXmlEdgesClear(crossedLanes());
});

test("nested split source corridors remain clear across varied three-lane assignments", async () => {
  const base = choices(2);
  const lanes = crossedLanes().lanes;
  // Rotate and reflect column/branch assignments to exercise both split and join corridors.
  for (let seed = 0; seed < 36; seed++) {
    const value: ProcessDescription = {
      ...base,
      lanes,
      nodes: base.nodes.map((node, index) => ({
        ...node,
        lane:
          lanes[(index * ((seed % 3) + 1) + Math.floor(index / 3) + Math.floor(seed / 3)) % 3]
            ?.id ?? "",
      })),
    };
    await expectXmlEdgesClear(value);
  }
});

test("three branches at both supported XOR levels keep column corridors clear", async () => {
  const base = choices(2);
  const splits = base.nodes.filter((node) => node.kind === "xorSplit");
  const value: ProcessDescription = {
    ...base,
    lanes: crossedLanes().lanes,
    nodes: [
      ...base.nodes.map((node) =>
        node.kind === "xorSplit"
          ? {
              ...node,
              branches: [
                ...node.branches,
                { flow: `Third_${node.id}`, label: "Another explicit outcome" },
              ],
            }
          : node,
      ),
      ...splits.map((node) => ({
        id: `Third_Task_${node.id}`,
        kind: "task" as const,
        lane: "Lane_Sales",
        name: "Third branch task",
      })),
    ].map((node, index) => ({ ...node, lane: crossedLanes().lanes[index % 3]?.id ?? "" })),
    flows: [
      ...base.flows,
      ...splits.flatMap((node) => [
        { id: `Third_${node.id}`, source: node.id, target: `Third_Task_${node.id}` },
        {
          id: `Third_Join_${node.id}`,
          source: `Third_Task_${node.id}`,
          target: node.pairedJoin ?? "",
        },
      ]),
    ],
  };
  await expectXmlEdgesClear(value);
});

test("public XML routes upward branches clear of the split's external label", async () => {
  const base = choices();
  const lanes = crossedLanes().lanes;
  const value: ProcessDescription = {
    ...base,
    lanes,
    nodes: base.nodes.map((node) => ({
      ...node,
      lane: node.id === "Task_A_0" ? "Lane_A" : node.id === "Task_B_0" ? "Lane_B" : "Lane_C",
    })),
  };
  await expectXmlEdgesClear(value);
});

test("two active three-way terminal choices preserve all nine distinct ends and clear labels", async () => {
  const base = crossedLanes();
  const lanes = base.lanes;
  const nodes: ProcessDescriptionNode[] = [
    { id: "Start", kind: "noneStart", lane: "Lane_A", name: "Anfrage vollständig eingegangen" },
  ];
  const flows: ProcessDescriptionFlow[] = [{ id: "Begin", source: "Start", target: "Outer" }];
  const name =
    "Prüfung der vollständigen Kundenanforderung und aller technischen Einzelheiten durch die jeweils verantwortlichen Fachbereiche mit anschließender Dokumentation des Ergebnisses";
  const label =
    "Dieses ausdrücklich beschriebene Ergebnis beendet den Ablauf nach der dokumentierten fachlichen Entscheidung";
  nodes.push({
    id: "Outer",
    kind: "xorSplit",
    name,
    lane: "Lane_A",
    branches: [0, 1, 2].map((index) => ({ flow: `Outer_${index}`, label: `${label} ${index}` })),
  });
  for (let outer = 0; outer < 3; outer++) {
    nodes.push({
      id: `Inner_${outer}`,
      kind: "xorSplit",
      name,
      lane: "Lane_A",
      branches: [0, 1, 2].map((inner) => ({
        flow: `Branch_${outer}_${inner}`,
        label: `${label} ${inner}`,
      })),
    });
    flows.push({ id: `Outer_${outer}`, source: "Outer", target: `Inner_${outer}` });
    for (let inner = 0; inner < 3; inner++) {
      const suffix = `${outer}_${inner}`;
      const lane = lanes[inner]?.id ?? "";
      nodes.push(
        { id: `Task_${suffix}`, kind: "task", name, lane },
        {
          id: `End_${suffix}`,
          kind: "noneEnd",
          name: "Dieser beschriebene Ablauf ist vollständig abgeschlossen",
          lane: "Lane_A",
        },
      );
      flows.push(
        { id: `Branch_${suffix}`, source: `Inner_${outer}`, target: `Task_${suffix}` },
        { id: `Finish_${suffix}`, source: `Task_${suffix}`, target: `End_${suffix}` },
      );
    }
  }
  const value: ProcessDescription = { ...base, nodes, flows };
  await expectXmlEdgesClear(value);
  const parsed = await parseBpmn(xml(value));
  if (!parsed.ok) throw Error(parsed.error.message);
  expect(parsed.document.flowNodes.filter(({ type }) => type === "bpmn:EndEvent")).toHaveLength(9);
  expect(flowGraph(parsed.document).unreached).toEqual([]);
});

test("plain two-task lanes fit compactly without losing identities, order or routing clearance", async () => {
  const base = sequential(2);
  const value: ProcessDescription = {
    ...base,
    lanes: [...base.lanes, { id: "Lane_Check", name: "Prüfung", performer: "role:sales.check" }],
    nodes: base.nodes.map((node) => ({
      ...node,
      lane: node.id === "Task_1" || node.id === "End" ? "Lane_Check" : node.lane,
    })),
  };
  const layout = layoutDraft(value);
  // The former branch-sized layout was 3,038 × 680 for this ordinary sequence.
  // This is a geometry guard; actual first-fit text/badges are also reviewed in the modeler.
  expect(layout.pool.width).toBeLessThanOrEqual(1_250);
  expect(layout.pool.height).toBeLessThanOrEqual(480);
  await expectXmlEdgesClear(value);
  const generated = xml(value);
  const parsed = await parseBpmn(generated);
  if (!parsed.ok) throw Error(parsed.error.message);
  expect(stepOrder(parsed.document)).toEqual(["Start", "Task_0", "Task_1", "End"]);
  expect(parsed.document.flowNodes.map(({ id, lane }) => ({ id, lane }))).toEqual(
    [...value.nodes].sort((a, b) => a.id.localeCompare(b.id)).map(({ id, lane }) => ({ id, lane })),
  );
  expect(xml(value)).toBe(generated);
});

test("plain sequence envelopes retain room for long event labels and tall task names", async () => {
  const base = sequential(2);
  const value: ProcessDescription = {
    ...base,
    nodes: base.nodes.map((node) => ({
      ...node,
      name:
        node.kind === "task"
          ? "Kundenanfrage und technische Lieferbedingungen gemeinsam vollständig prüfen. ".repeat(
              2,
            )
          : "Anfrage vollständig bearbeitet und dokumentiert / Request completed",
    })),
  };
  await expectXmlEdgesClear(value);
  const layout = layoutDraft(value);
  for (const box of [...layout.nodes.values(), ...layout.labels.values()]) {
    expect(box.x).toBeGreaterThanOrEqual(layout.pool.x);
    expect(box.y).toBeGreaterThanOrEqual(layout.pool.y);
    expect(box.x + box.width).toBeLessThanOrEqual(layout.pool.x + layout.pool.width);
    expect(box.y + box.height).toBeLessThanOrEqual(layout.pool.y + layout.pool.height);
  }
});

describe("loops and parallel blocks", () => {
  const values = () => [parallel(), loop(), loop(true), interviewFlowsDescription()];
  test("parse with their gateway types, lanes, every flow and DI; the repeat flow stays a flow", async () => {
    for (const value of values()) {
      const generated = xml(value);
      const parsed = await parseBpmn(generated);
      if (!parsed.ok) throw Error(parsed.error.message);
      expect(parsed.warnings).toEqual([]);
      for (const node of value.nodes)
        expect(parsed.document.flowNodes.find(({ id }) => id === node.id)).toMatchObject({
          lane: node.lane,
          type:
            node.kind === "parallelSplit" || node.kind === "parallelJoin"
              ? "bpmn:ParallelGateway"
              : node.kind === "loopJoin" || node.kind === "loopSplit" || node.kind === "xorSplit"
                ? "bpmn:ExclusiveGateway"
                : expect.any(String),
          bounds: expect.any(Object),
        });
      const graph = flowGraph(parsed.document);
      expect(graph.unreached).toEqual([]);
      for (const node of value.nodes)
        expect(graph.successors[node.id] ?? []).toEqual(
          value.flows
            .filter(({ source }) => source === node.id)
            .map(({ target }) => target)
            .sort(),
        );
      expect(new Set(stepOrder(parsed.document))).toEqual(new Set(value.nodes.map(({ id }) => id)));
      // Parallel flows carry no condition labels; both loop answers are flow names.
      for (const flow of parsed.document.sequenceFlows) {
        const source = value.nodes.find(({ id }) => id === flow.source);
        if (source?.kind === "parallelSplit") expect(flow.name).toBeUndefined();
        if (source?.kind === "loopSplit")
          expect(flow.name).toBe(
            flow.id === source.repeat.flow ? source.repeat.label : source.exit.label,
          );
      }
      expect(generated).toMatch(/gatewayDirection="(Diverging|Converging)"/);
      expect(generated).not.toMatch(
        /standardLoopCharacteristics|conditionExpression|metadata_only/,
      );
      expect(xml(value)).toBe(generated);
    }
  });
  test("the drawn order runs through the repeated part once and lists parallel branches in lane order", async () => {
    const parsed = await parseBpmn(xml(loop(true)));
    if (!parsed.ok) throw Error(parsed.error.message);
    expect(stepOrder(parsed.document)).toEqual([
      "Start",
      "Loop_Join",
      "Fork",
      "Task_P_A",
      "Task_P_B",
      "Merge",
      "Loop_Split",
      "End",
    ]);
  });
  test("every edge stays clear of other nodes and labels, also across rotated lanes", async () => {
    for (const value of values()) await expectXmlEdgesClear(value);
    const flows = interviewFlowsDescription();
    for (const [base, lanes] of [
      [loop(true), crossedLanes().lanes],
      [
        flows,
        [
          ...flows.lanes,
          { id: "Draft_Lane_Third", name: "Third", performer: "role:vertrieb.third" },
        ],
      ],
    ] as const)
      for (let seed = 0; seed < 27; seed++)
        await expectXmlEdgesClear({
          ...base,
          lanes,
          nodes: base.nodes.map((node, index) => ({
            ...node,
            lane: lanes[(index * ((seed % 3) + 1) + Math.floor(seed / 3)) % 3]?.id ?? "",
          })),
        });
  });
  test("the repeat flow leaves the split upwards and enters the join from above", () => {
    for (const value of values()) {
      const layout = layoutDraft(value);
      for (const node of value.nodes) {
        if (node.kind !== "loopSplit") continue;
        const points = layout.edges.get(node.repeat.flow)?.points ?? [];
        const split = layout.nodes.get(node.id);
        const join = layout.nodes.get(node.join);
        if (!split || !join) throw Error("missing loop shapes");
        expect(points[0]).toEqual({ x: split.x + split.width / 2, y: split.y });
        expect(points.at(-1)).toEqual({ x: join.x + join.width / 2, y: join.y });
        expect(points.every(({ y }) => y <= Math.min(split.y, join.y) || y === split.y)).toBe(true);
      }
    }
  });
  test("the loop and parallel interview fixture is exact generated XML", async () => {
    const value = interviewFlowsDescription();
    const generated = xml(value);
    await expectXmlEdgesClear(value);
    await expect(generated).toMatchFileSnapshot("./fixtures/generated-interview-flows.bpmn");
    const layout = layoutDraft(value);
    for (const label of [
      ...layout.labels.values(),
      ...[...layout.edges.values()].flatMap((edge) => (edge.label ? [edge.label] : [])),
    ]) {
      expect(label.x + label.width).toBeLessThanOrEqual(layout.pool.x + layout.pool.width);
      expect(label.y + label.height).toBeLessThanOrEqual(layout.pool.y + layout.pool.height);
      for (const [id, box] of layout.nodes)
        expect(
          label.x < box.x + box.width &&
            box.x < label.x + label.width &&
            label.y < box.y + box.height &&
            box.y < label.y + label.height,
          `label overlaps node ${id}`,
        ).toBe(false);
    }
  });
});

test("a short two-branch parallel process across two lanes is compact, not branch-grid wide (#391)", async () => {
  const base = parallel();
  const value: ProcessDescription = {
    ...base,
    lanes: [
      ...base.lanes,
      { id: "Lane_Request", name: "Anfrage", performer: "role:sales.request" },
    ],
    nodes: [
      ...base.nodes
        .filter(({ id }) => id !== "End")
        .map((node) =>
          node.id === "Start" || node.id === "Fork" ? { ...node, lane: "Lane_Request" } : node,
        ),
      { id: "Task_Check", kind: "task", name: "Preise prüfen", lane: "Lane_Sales" },
      { id: "Task_Send", kind: "task", name: "Angebot senden", lane: "Lane_Sales" },
      { id: "End", kind: "noneEnd", lane: "Lane_Sales" },
    ],
    flows: [
      ...base.flows.filter(({ id }) => id !== "Finish"),
      { id: "Check", source: "Merge", target: "Task_Check" },
      { id: "Send", source: "Task_Check", target: "Task_Send" },
      { id: "Finish", source: "Task_Send", target: "End" },
    ],
  };
  await expectXmlEdgesClear(value);
  const layout = layoutDraft(value);
  const box = (id: string) => {
    const found = layout.nodes.get(id);
    if (!found) throw Error(`No box for ${id}`);
    return found;
  };
  const gap = (from: string, to: string) => box(to).x - (box(from).x + box(from).width);
  // The fixed 900-unit columns made this 5,738 × 940; the bands now follow their content.
  expect(layout.pool.width).toBeLessThanOrEqual(2_000);
  // A plain step-to-step gap is the two 40-unit approaches; a split's adds its corridors.
  expect(gap("Start", "Fork")).toBe(80);
  expect(gap("Merge", "Task_Check")).toBe(80);
  expect(gap("Task_Check", "Task_Send")).toBe(80);
  // The second branch's track is offset 3 × 18 to the right within the same band.
  expect(gap("Fork", "Task_P_A")).toBe(40 + 32 + 20 + 40);
  expect(gap("Fork", "Task_P_B")).toBe(40 + 32 + 20 + 40 + 3 * 18);
  // Cells follow the tallest node: a task row, not a fixed branch row.
  expect(layout.pool.height).toBeLessThanOrEqual(800);
});

test("short exclusive choices with labels are compact, not branch-grid wide (#391)", async () => {
  // The fixed 900-unit columns made one choice 3,938 and two in a row 6,638 wide.
  for (const [value, bound] of [
    [choices(1, 1), 2_000],
    [choices(1, 2), 3_200],
  ] as const) {
    await expectXmlEdgesClear(value);
    const layout = layoutDraft(value);
    const box = (id: string) => {
      const found = layout.nodes.get(id);
      if (!found) throw Error(`No box for ${id}`);
      return found;
    };
    const gap = (from: string, to: string) => box(to).x - (box(from).x + box(from).width);
    expect(layout.pool.width).toBeLessThanOrEqual(bound);
    // The split's band holds its 140-unit name label on each side of the 50-unit diamond.
    const label = 140 - 25;
    expect(gap("Start", "Split_0")).toBe(80 + label);
    // Two corridors, then the branch label's room before the branch tasks.
    expect(gap("Split_0", "Task_A_0")).toBe(label + 40 + 32 + 20 + 40 + 20 + 280);
    expect(layout.pool.height).toBeLessThan(600);
  }
  const two = layoutDraft(choices(1, 2));
  const join = two.nodes.get("Join_0");
  const next = two.nodes.get("Split_1");
  if (!join || !next) throw Error("No boxes for the two choices");
  expect(next.x - (join.x + join.width)).toBe(80 + 140 - 25);
});
