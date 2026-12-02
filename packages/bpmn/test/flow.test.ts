import {
  type BpmnDocument,
  type BpmnFlowNode,
  type BpmnSequenceFlow,
  flowGraph,
  parseBpmn,
} from "@c4visual/bpmn";
import { flowReaches } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { bpmnXml, documentOf, FIXTURE_NAMES, parseFixture, shape } from "./helpers";
import { edgeCount, pairwiseFlowGraph, throughConnectors } from "./pairwise-flow";

async function graphOf(xml: string) {
  return flowGraph(documentOf(await parseBpmn(xml)));
}

/** The document with its lists reversed and every DI shape dropped. */
function scrambled(document: BpmnDocument): BpmnDocument {
  return {
    processes: [...document.processes].reverse(),
    participants: [...document.participants].reverse().map(({ bounds: _, ...rest }) => rest),
    lanes: [...document.lanes].reverse().map(({ bounds: _, ...rest }) => rest),
    flowNodes: [...document.flowNodes].reverse().map(({ bounds: _, ...rest }) => rest),
    sequenceFlows: [...document.sequenceFlows].reverse(),
    messageFlows: [...document.messageFlows].reverse(),
  };
}

const XOR = `
  <bpmn:startEvent id="Start" /><bpmn:exclusiveGateway id="Split" />
  <bpmn:task id="X" /><bpmn:task id="Y" />
  <bpmn:exclusiveGateway id="Join" /><bpmn:endEvent id="End" />
  <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Split" />
  <bpmn:sequenceFlow id="F2" sourceRef="Split" targetRef="X" />
  <bpmn:sequenceFlow id="F3" sourceRef="Split" targetRef="Y" />
  <bpmn:sequenceFlow id="F4" sourceRef="X" targetRef="Join" />
  <bpmn:sequenceFlow id="F5" sourceRef="Y" targetRef="Join" />
  <bpmn:sequenceFlow id="F6" sourceRef="Join" targetRef="End" />`;

const EMPTY: BpmnDocument = {
  processes: [],
  participants: [],
  lanes: [],
  flowNodes: [],
  sequenceFlows: [],
  messageFlows: [],
};

function node(id: string, process: string, extra: Partial<BpmnFlowNode> = {}): BpmnFlowNode {
  return { id, type: "bpmn:Task", category: "activity", task: true, process, ...extra };
}

function flow(id: string, source: string, target: string): BpmnSequenceFlow {
  return { id, source, target, process: "P" };
}

/**
 * Every set that stands for many nodes at once: pool borders both ways, a sub-process border, a
 * sub-process with two boundary events, two last nodes and two flow targets, three event
 * sub-processes in one process (one nesting another) and one in the sub-process, a message flow
 * inside one process, a black-box pool and a second pool showing the same process.
 */
const MANY_TO_MANY = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
  <bpmn:collaboration id="C">
    <bpmn:participant id="Pool_A" processRef="PA" /><bpmn:participant id="Pool_A2" processRef="PA" />
    <bpmn:participant id="Pool_B" processRef="PB" /><bpmn:participant id="Pool_X" />
    <bpmn:messageFlow id="M1" sourceRef="Pool_A" targetRef="Pool_B" />
    <bpmn:messageFlow id="M2" sourceRef="Pool_B" targetRef="T1" />
    <bpmn:messageFlow id="M3" sourceRef="Sub" targetRef="B1" />
    <bpmn:messageFlow id="M4" sourceRef="T2" targetRef="Pool_B" />
    <bpmn:messageFlow id="M5" sourceRef="Pool_A2" targetRef="Pool_X" />
    <bpmn:messageFlow id="M6" sourceRef="S1" targetRef="Pool_A" />
  </bpmn:collaboration>
  <bpmn:process id="PA">
    <bpmn:startEvent id="SA" />
    <bpmn:subProcess id="Sub">
      <bpmn:startEvent id="S0" /><bpmn:task id="S1" /><bpmn:task id="S2" />
      <bpmn:subProcess id="Inner"><bpmn:task id="I1" /><bpmn:task id="I2" />
        <bpmn:sequenceFlow id="FI" sourceRef="I1" targetRef="I2" /></bpmn:subProcess>
      <bpmn:subProcess id="Ev" triggeredByEvent="true"><bpmn:task id="Ev_T" /></bpmn:subProcess>
      <bpmn:sequenceFlow id="FS1" sourceRef="S0" targetRef="S1" />
      <bpmn:sequenceFlow id="FS2" sourceRef="S0" targetRef="S2" />
    </bpmn:subProcess>
    <bpmn:boundaryEvent id="Err1" attachedToRef="Sub" /><bpmn:boundaryEvent id="Err2" attachedToRef="Sub" />
    <bpmn:task id="T1" /><bpmn:task id="T2" />
    <bpmn:subProcess id="E1" triggeredByEvent="true"><bpmn:task id="E1_T" /></bpmn:subProcess>
    <bpmn:subProcess id="E2" triggeredByEvent="true"><bpmn:task id="E2_T" />
      <bpmn:subProcess id="E2_Ev" triggeredByEvent="true"><bpmn:task id="E2_Ev_T" /></bpmn:subProcess>
    </bpmn:subProcess>
    <bpmn:subProcess id="E3" triggeredByEvent="true"><bpmn:task id="E3_T" /></bpmn:subProcess>
    <bpmn:sequenceFlow id="F1" sourceRef="SA" targetRef="Sub" />
    <bpmn:sequenceFlow id="F2" sourceRef="Sub" targetRef="T1" />
    <bpmn:sequenceFlow id="F3" sourceRef="Sub" targetRef="T2" />
  </bpmn:process>
  <bpmn:process id="PB"><bpmn:startEvent id="SB" /><bpmn:task id="B1" /><bpmn:task id="B2" />
    <bpmn:sequenceFlow id="FB" sourceRef="SB" targetRef="B1" /></bpmn:process>
</bpmn:definitions>`;

describe("flowGraph", () => {
  test("an exclusive split: the sequence flows, in id order, every node in its pool", async () => {
    const graph = await graphOf(bpmnXml(XOR));
    expect(graph).toEqual({
      successors: {
        Join: ["End"],
        Split: ["X", "Y"],
        Start: ["Split"],
        X: ["Join"],
        Y: ["Join"],
      },
      pools: { End: "P", Join: "P", Split: "P", Start: "P", X: "P", Y: "P" },
      unreached: [],
    });
    const reaches = flowReaches(graph);
    expect([reaches("X", "Y"), reaches("Y", "X")]).toEqual([false, false]);
    expect([reaches("Start", "X"), reaches("X", "End"), reaches("End", "X")]).toEqual([
      true,
      true,
      false,
    ]);
  });

  test("does not depend on the layout: shapes moved or dropped give the same graph", async () => {
    const left = await graphOf(bpmnXml(XOR, `${shape("X", 300)}${shape("Y", 500)}`));
    const right = await graphOf(bpmnXml(XOR, `${shape("X", 500)}${shape("Y", 300)}`));
    const none = await graphOf(bpmnXml(XOR));
    expect(right).toEqual(left);
    expect(none).toEqual(left);
  });

  test("a loop flow is an edge: nodes on the loop reach each other", async () => {
    const graph = await graphOf(
      bpmnXml(`
        <bpmn:startEvent id="S" /><bpmn:task id="A" /><bpmn:exclusiveGateway id="G" />
        <bpmn:task id="B" />
        <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="A" />
        <bpmn:sequenceFlow id="F2" sourceRef="A" targetRef="G" />
        <bpmn:sequenceFlow id="F3" sourceRef="G" targetRef="B" />
        <bpmn:sequenceFlow id="F4" sourceRef="B" targetRef="A" />`),
    );
    expect(graph.successors).toEqual({ A: ["G"], B: ["A"], G: ["B"], S: ["A"] });
    const reaches = flowReaches(graph);
    expect([reaches("B", "A"), reaches("A", "B"), reaches("B", "S")]).toEqual([true, true, false]);
  });

  test("an activity leads to its boundary events", async () => {
    const graph = await graphOf(
      bpmnXml(`
        <bpmn:startEvent id="S" /><bpmn:task id="T" />
        <bpmn:boundaryEvent id="B" attachedToRef="T" /><bpmn:task id="Escalate" />
        <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
        <bpmn:sequenceFlow id="F2" sourceRef="B" targetRef="Escalate" />`),
    );
    expect(graph.successors).toEqual({ B: ["Escalate"], S: ["T"], T: ["B"] });
    expect(graph.unreached).toEqual([]);
  });

  test("an expanded sub-process leads in to its first nodes, out from its last ones", async () => {
    const graph = await graphOf(
      bpmnXml(`
        <bpmn:startEvent id="S" />
        <bpmn:subProcess id="Sub">
          <bpmn:startEvent id="Sub_S" /><bpmn:task id="Sub_A" />
          <bpmn:subProcess id="Inner"><bpmn:task id="Inner_T" /></bpmn:subProcess>
          <bpmn:sequenceFlow id="F2" sourceRef="Sub_S" targetRef="Sub_A" />
        </bpmn:subProcess>
        <bpmn:boundaryEvent id="Err" attachedToRef="Sub" />
        <bpmn:task id="After" /><bpmn:task id="Handle" />
        <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="Sub" />
        <bpmn:sequenceFlow id="F3" sourceRef="Sub" targetRef="After" />
        <bpmn:sequenceFlow id="F4" sourceRef="Err" targetRef="Handle" />`),
    );
    expect(graph.successors).toEqual({
      Err: ["Handle"],
      // In to the nodes nothing leads to; Inner completes through Inner_T.
      Inner: ["Err", "Inner_T"],
      Inner_T: ["After", "Err"],
      S: ["Sub"],
      // Every node inside leads to the boundary event; only the last ones lead on to After.
      Sub: ["Err", "Inner", "Sub_S"],
      Sub_A: ["After", "Err"],
      Sub_S: ["Err", "Sub_A"],
    });
    expect(graph.unreached).toEqual([]);
    const reaches = flowReaches(graph);
    expect([reaches("Inner_T", "After"), reaches("Sub_A", "Sub_S")]).toEqual([true, false]);
    expect([reaches("S", "Sub_A"), reaches("Sub", "After"), reaches("Sub_S", "Handle")]).toEqual([
      true,
      true,
      true,
    ]);
  });

  test("no edge passes a node inside a sub-process: no path around a write in it", async () => {
    const graph = await graphOf(
      bpmnXml(`
        <bpmn:startEvent id="S" /><bpmn:task id="W0" />
        <bpmn:subProcess id="Sub">
          <bpmn:task id="Y" /><bpmn:task id="X" />
          <bpmn:sequenceFlow id="F3" sourceRef="Y" targetRef="X" />
        </bpmn:subProcess>
        <bpmn:task id="After" />
        <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="W0" />
        <bpmn:sequenceFlow id="F2" sourceRef="W0" targetRef="Sub" />
        <bpmn:sequenceFlow id="F4" sourceRef="Sub" targetRef="After" />`),
    );
    // Sub enters at Y only and leads on from X only: every path from W0 to X or After passes Y.
    expect(graph.successors).toEqual({
      S: ["W0"],
      Sub: ["Y"],
      W0: ["Sub"],
      X: ["After"],
      Y: ["X"],
    });
    const reaches = flowReaches(graph);
    expect(reaches.lastWriters?.("X", (id) => id === "W0" || id === "Y")).toEqual(["Y"]);
    expect(reaches.lastWriters?.("After", (id) => id === "W0" || id === "Y")).toEqual(["Y"]);
  });

  test("an event sub-process is reached by every node around it, not by its own", async () => {
    const graph = await graphOf(
      bpmnXml(`
        <bpmn:startEvent id="S" /><bpmn:task id="T" />
        <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
        <bpmn:subProcess id="Ev" triggeredByEvent="true">
          <bpmn:startEvent id="Ev_S" /><bpmn:task id="Ev_T" />
          <bpmn:sequenceFlow id="F2" sourceRef="Ev_S" targetRef="Ev_T" />
        </bpmn:subProcess>`),
    );
    expect(graph.successors).toEqual({
      Ev: ["Ev_S"],
      Ev_S: ["Ev_T"],
      S: ["Ev", "T"],
      T: ["Ev"],
    });
    expect(graph.unreached).toEqual([]);
    expect(flowReaches(graph)("T", "Ev_T")).toBe(true);
  });

  test("the parser marks event sub-processes only", async () => {
    const document = documentOf(
      await parseBpmn(
        bpmnXml(`
          <bpmn:subProcess id="Ev" triggeredByEvent="true"><bpmn:task id="A" /></bpmn:subProcess>
          <bpmn:subProcess id="Plain"><bpmn:task id="B" /></bpmn:subProcess>`),
      ),
    );
    expect(document.flowNodes.map((node) => [node.id, node.triggeredByEvent])).toEqual([
      ["A", undefined],
      ["B", undefined],
      ["Ev", true],
      ["Plain", undefined],
    ]);
  });

  test("nodes no start event reaches are unreached: fragments, a drawing without flows", async () => {
    const fragment = await graphOf(
      bpmnXml(`
        <bpmn:startEvent id="S" /><bpmn:task id="A" />
        <bpmn:task id="Loose_1" /><bpmn:task id="Loose_2" />
        <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="A" />
        <bpmn:sequenceFlow id="F2" sourceRef="Loose_1" targetRef="Loose_2" />`),
    );
    expect(fragment.unreached).toEqual(["Loose_1", "Loose_2"]);
    const sketch = await graphOf(bpmnXml(`<bpmn:startEvent id="S" /><bpmn:task id="A" />`));
    expect(sketch).toEqual({ successors: {}, pools: { A: "P", S: "P" }, unreached: ["A"] });
    // As a reader an unreached node is reached by every step (before it, the caller's part).
    expect(flowReaches(sketch)("S", "A")).toBe(true);
  });

  test("a message flow between two nodes is an edge across pools", async () => {
    const graph = await parseFixture("collaboration-pools.bpmn").then(flowGraph);
    expect(graph.pools.Task_Auftrag).toBe("Process_Vertrieb");
    expect(graph.pools.Task_Versenden).toBe("Process_Lager");
    expect(graph.successors.Task_Auftrag).toEqual(["EndEvent_Vertrieb", "StartEvent_Lager"]);
    const reaches = flowReaches(graph);
    expect(reaches("Task_Auftrag", "Task_Versenden")).toBe(true);
    expect(reaches("Task_Auftrag", "Task_Entnehmen")).toBe(true);
    // No message flow leads back: the cross-pool exception of ADR-0030 has ended.
    expect(reaches("Task_Versenden", "Task_Auftrag")).toBe(false);
    expect(reaches("Task_Versenden", "StartEvent_Lager")).toBe(false);
    // Before the send task, the sub-process reaches the warehouse; the end event does not.
    expect(reaches("SubProcess_Bonitaet", "Task_Versenden")).toBe(true);
    expect(reaches("EndEvent_Vertrieb", "Task_Versenden")).toBe(false);
  });

  test("a black-box pool adds no edge", async () => {
    // Participant_Kunde has no process: its message flow to StartEvent_Bestellung adds nothing.
    const graph = await parseFixture("collaboration-pools.bpmn").then(flowGraph);
    const into = Object.entries(graph.successors)
      .filter(([, targets]) => targets.includes("StartEvent_Bestellung"))
      .map(([source]) => source);
    expect(into).toEqual([]);
  });

  test("two pools: an end on a pool's border stands for every node of the pool", async () => {
    const graph = await parseFixture("two-pools-message-flows.bpmn").then(flowGraph);
    const lager = ["EndEvent_Lager", "StartEvent_Lager", "Task_Einlagern", "Task_Lieferschein"];
    // Node to node.
    expect(graph.successors.Task_Bestellen).toEqual(["StartEvent_Lager", "Task_Rechnung"]);
    // From the warehouse's border: every warehouse node leads to Task_Rechnung.
    for (const id of lager) expect(graph.successors[id], id).toContain("Task_Rechnung");
    // To the warehouse's border: Task_Rechnung leads to every warehouse node. One border to one
    // node needs no connector.
    expect(graph.successors.Task_Rechnung).toEqual(["EndEvent_Einkauf", ...lager]);
    // A message flow adds paths only; it takes no node out of `unreached`.
    expect(graph.unreached).toEqual([]);
    const reaches = flowReaches(graph);
    expect(reaches("Task_Bestellen", "Task_Lieferschein")).toBe(true);
    expect(reaches("Task_Lieferschein", "Task_Rechnung")).toBe(true);
    expect(reaches("StartEvent_Einkauf", "EndEvent_Lager")).toBe(true);
    // Nothing leads from the warehouse back to before the invoice check.
    expect(reaches("Task_Lieferschein", "Task_Bestellen")).toBe(false);
    expect(reaches("EndEvent_Einkauf", "Task_Einlagern")).toBe(false);
  });

  test("message flows never change unreached, never connect one process, never self-edge", async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
  <bpmn:collaboration id="C">
    <bpmn:participant id="Pool_A" processRef="PA" /><bpmn:participant id="Pool_B" processRef="PB" />
    <bpmn:messageFlow id="M1" sourceRef="A1" targetRef="B1" />
    <bpmn:messageFlow id="M2" sourceRef="A1" targetRef="A2" />
    <bpmn:messageFlow id="M3" sourceRef="Pool_A" targetRef="Unknown" />
  </bpmn:collaboration>
  <bpmn:process id="PA"><bpmn:startEvent id="SA" /><bpmn:task id="A1" /><bpmn:task id="A2" />
    <bpmn:sequenceFlow id="FA" sourceRef="SA" targetRef="A1" /></bpmn:process>
  <bpmn:process id="PB"><bpmn:task id="B1" /><bpmn:task id="B2" />
    <bpmn:sequenceFlow id="FB" sourceRef="B1" targetRef="B2" /></bpmn:process>
</bpmn:definitions>`;
    const graph = await graphOf(xml);
    expect(graph.successors).toEqual({ A1: ["B1"], B1: ["B2"], SA: ["A1"] });
    // PB has no start event: its nodes stay unreached although A1 sends to B1.
    expect(graph.unreached).toEqual(["A2", "B1", "B2"]);
  });

  test("the example fixtures: every node in its pool, independent of input order and DI", async () => {
    for (const name of FIXTURE_NAMES) {
      const document = await parseFixture(name);
      const graph = flowGraph(document);
      expect(Object.keys(graph.pools), name).toEqual(document.flowNodes.map((node) => node.id));
      expect(flowGraph(scrambled(document)), name).toEqual(graph);
    }
  });
  test("connectors keep every edge of the pairwise graph", async () => {
    const documents = await Promise.all(FIXTURE_NAMES.map(parseFixture));
    documents.push(documentOf(await parseBpmn(MANY_TO_MANY)));
    for (const document of documents) {
      const graph = flowGraph(document);
      const pairwise = pairwiseFlowGraph(document);
      expect(throughConnectors(graph)).toEqual(pairwise.successors);
      expect(graph.pools).toEqual(pairwise.pools);
      expect(graph.unreached).toEqual(pairwise.unreached);
    }
    const graph = await graphOf(MANY_TO_MANY);
    // Only the connectors that save edges stay: a connector with one edge in or out is replaced
    // by its edges (`#out:PA` leads to `#in:PB` only, `#all:Inner`'s relay `#done:Inner` has one
    // edge in).
    expect(Object.keys(graph.successors).filter((id) => id.startsWith("#"))).toEqual([
      "#all:Inner",
      "#all:Sub",
      "#done:Sub",
      "#downFrom:E2",
      "#in:PB",
      "#upTo:E2",
      "#upTo:E3",
    ]);
    // The reaching definitions are the same: a connector never writes.
    const reaches = flowReaches(graph);
    const pairwise = flowReaches(pairwiseFlowGraph(documentOf(await parseBpmn(MANY_TO_MANY))));
    const ids = Object.keys(graph.pools);
    const writers = new Set(ids.filter((_, i) => i % 3 === 0));
    const isWriter = (id: string) => writers.has(id);
    for (const to of ids) {
      expect(reaches.lastWriters?.(to, isWriter), to).toEqual(pairwise.lastWriters?.(to, isWriter));
      for (const from of ids) expect(reaches(from, to), `${from} → ${to}`).toBe(pairwise(from, to));
    }
    // A nested event sub-process's contents reach the event sub-processes around its parent.
    expect(reaches.lastWriters?.("E1", (id) => id === "E2_Ev_T")).toEqual(["E2_Ev_T"]);
  });

  test("a connector never takes the id of a flow node", () => {
    // The parser drops such an id; a document built otherwise may still carry one.
    const graph = flowGraph({
      ...EMPTY,
      processes: [{ id: "P" }],
      flowNodes: [
        node("#upTo:E2", "P"),
        node("T", "P"),
        node("E1", "P", { triggeredByEvent: true }),
        node("E2", "P", { triggeredByEvent: true }),
      ],
    });
    expect(graph.successors["#upTo:E2"]).toEqual(["##upTo:E2"]);
    expect(graph.successors["##upTo:E2"]).toEqual(["E1", "E2"]);
    expect(throughConnectors(graph)["#upTo:E2"]).toEqual(["E1", "E2"]);
  });

  test("many nodes to many: the edges grow with the nodes, never with their product", () => {
    const n = 2000;
    const tasks = (process: string, prefix: string, count: number, extra = {}) =>
      Array.from({ length: count }, (_, i) => node(`${prefix}${i}`, process, extra));
    // Two pools whose borders send to each other: each node is one edge to its pool's connector
    // and one from the other pool's.
    const pools = flowGraph({
      ...EMPTY,
      processes: [{ id: "PA" }, { id: "PB" }],
      participants: [
        { id: "A", process: "PA" },
        { id: "B", process: "PB" },
      ],
      flowNodes: [...tasks("PA", "a", n), ...tasks("PB", "b", n)],
      messageFlows: [
        { id: "M1", source: "A", target: "B" },
        { id: "M2", source: "B", target: "A" },
      ],
    });
    expect(edgeCount(pools)).toBe(4 * n);
    expect(flowReaches(pools)("a7", "b1999")).toBe(true);
    // Several event sub-processes in one process: two edges per node at most.
    const events = flowGraph({
      ...EMPTY,
      processes: [{ id: "P" }],
      flowNodes: [...tasks("P", "t", n), ...tasks("P", "e", n / 4, { triggeredByEvent: true })],
    });
    expect(edgeCount(events)).toBeLessThan(3 * (n + n / 4));
    expect(flowReaches(events)("t5", "e400")).toBe(true);
    expect(flowReaches(events)("e400", "e401")).toBe(true);
    // A sub-process with many last nodes, boundary events and flow targets.
    const inner = tasks("P", "s", n, { subProcess: "Sub" });
    const boundary = tasks("P", "b", n / 4, { attachedTo: "Sub" });
    const after = tasks("P", "z", n / 4);
    const sub = flowGraph({
      ...EMPTY,
      processes: [{ id: "P" }],
      flowNodes: [node("Sub", "P"), ...inner, ...boundary, ...after],
      sequenceFlows: after.map((target, i) => flow(`F${i}`, "Sub", target.id)),
    });
    expect(edgeCount(sub)).toBeLessThan(3 * (n + n / 2));
    expect(flowReaches(sub)("s3", "z400")).toBe(true);
    expect(flowReaches(sub)("s3", "b400")).toBe(true);
    // Nested sub-processes, each with a boundary event, an event sub-process and a flow target,
    // the tasks innermost: written out pairwise, every task would lead to every level's.
    const depth = 30;
    const levels = Array.from({ length: depth }, (_, i) => [
      node(`L${i}`, "P", i === 0 ? {} : { subProcess: `L${i - 1}` }),
      node(`L${i}_err`, "P", {
        attachedTo: `L${i}`,
        ...(i === 0 ? {} : { subProcess: `L${i - 1}` }),
      }),
      node(`L${i}_ev`, "P", { triggeredByEvent: true, subProcess: `L${i}` }),
      node(`L${i}_next`, "P", i === 0 ? {} : { subProcess: `L${i - 1}` }),
    ]).flat();
    const nested = flowGraph({
      ...EMPTY,
      processes: [{ id: "P" }],
      flowNodes: [...levels, ...tasks("P", "t", n, { subProcess: `L${depth - 1}` })],
      sequenceFlows: Array.from({ length: depth }, (_, i) => flow(`F${i}`, `L${i}`, `L${i}_next`)),
    });
    // Pairwise more than 60 edges per task (to every level's boundary and event sub-process).
    expect(nested.successors.t9).toEqual(["#all:L29", "L29_ev", "L29_next"]);
    expect(edgeCount(nested)).toBeLessThan(5 * (n + 4 * depth));
    const nestedReach = flowReaches(nested);
    expect(
      ["L0_err", "L0_ev", "L0_next", "L29_err", "L29_ev"].map((to) => nestedReach("t9", to)),
    ).toEqual([true, true, true, true, true]);
  });

  test("random documents: connectors keep every edge of the pairwise graph", () => {
    let seed = 20261202;
    const random = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % below;
    };
    for (let round = 0; round < 60; round++) {
      const flowNodes: BpmnFlowNode[] = [];
      const containers: (string | undefined)[] = [undefined];
      for (let i = 0; i < 6 + random(30); i++) {
        const process = random(4) === 0 ? "Q" : "P";
        const parent = process === "P" ? containers[random(containers.length)] : undefined;
        const kind = random(6);
        const attachedTo =
          kind === 1 && flowNodes.length > 0 ? flowNodes[random(flowNodes.length)]?.id : undefined;
        flowNodes.push(
          node(`n${i}`, process, {
            ...(parent === undefined ? {} : { subProcess: parent }),
            ...(attachedTo === undefined ? {} : { attachedTo }),
            ...(kind === 2 ? { triggeredByEvent: true } : {}),
            ...(i === 0 || kind === 3 ? { type: "bpmn:StartEvent" } : {}),
          }),
        );
        if (kind === 0 || kind === 2) containers.push(`n${i}`);
      }
      const ids = flowNodes.map((each) => each.id);
      const pick = () => ids[random(ids.length)] as string;
      const document: BpmnDocument = {
        ...EMPTY,
        processes: [{ id: "P" }, { id: "Q" }],
        participants: [
          { id: "PoolP", process: "P" },
          { id: "PoolQ", process: "Q" },
        ],
        flowNodes,
        sequenceFlows: Array.from({ length: random(40) }, (_, i) => flow(`F${i}`, pick(), pick())),
        messageFlows: Array.from({ length: random(5) }, (_, i) => ({
          id: `M${i}`,
          source: random(3) === 0 ? (random(2) === 0 ? "PoolP" : "PoolQ") : pick(),
          target: random(3) === 0 ? (random(2) === 0 ? "PoolP" : "PoolQ") : pick(),
        })),
      };
      const graph = flowGraph(document);
      const pairwise = pairwiseFlowGraph(document);
      expect(throughConnectors(graph), `round ${round}`).toEqual(pairwise.successors);
      expect(graph.unreached, `round ${round}`).toEqual(pairwise.unreached);
    }
  });

  test("deeply nested sub-processes complete without running into the call stack", () => {
    const depth = 3000;
    const nested = Array.from({ length: depth }, (_, i) =>
      node(`Sub${i}`, "P", i === 0 ? {} : { subProcess: `Sub${i - 1}` }),
    );
    const graph = flowGraph({
      ...EMPTY,
      processes: [{ id: "P" }],
      flowNodes: [node("Start", "P", { type: "bpmn:StartEvent" }), ...nested, node("End", "P")],
      sequenceFlows: [flow("F1", "Start", "Sub0"), flow("F2", "Sub0", "End")],
    });
    expect(graph.successors[`Sub${depth - 1}`]).toEqual(["End"]);
    expect(graph.unreached).toEqual([]);
  });
});
