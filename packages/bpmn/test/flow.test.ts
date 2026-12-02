import { type BpmnDocument, flowGraph, parseBpmn } from "@c4visual/bpmn";
import { flowReaches } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { bpmnXml, documentOf, FIXTURE_NAMES, parseFixture, shape } from "./helpers";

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
    // To the warehouse's border: Task_Rechnung leads to every warehouse node.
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
});
