import { flowGraph, parseBpmn, stepOrder } from "@c4visual/bpmn";
import { flowReaches } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { bpmnXml, documentOf, shape } from "./helpers";

// Link events (off-page connectors) are followed (spec §13 Reachability): a throwing link
// event leads to the catching link events of the same name in its process or sub-process, in the
// flow graph and in the step order.

const linkEvent = (tag: string, id: string, name: string) =>
  `<bpmn:${tag} id="${id}"><bpmn:linkEventDefinition id="${id}_link" name="${name}" /></bpmn:${tag}>`;
const throws = (id: string, name: string) => linkEvent("intermediateThrowEvent", id, name);
const catches = (id: string, name: string) => linkEvent("intermediateCatchEvent", id, name);

/**
 * Start → Split → A → throw "L"; catch "L" → B → End; Split → X → End. B runs only after A,
 * although no sequence flow leads from A's branch to it.
 */
const OFF_PAGE = `
  <bpmn:startEvent id="Start" /><bpmn:exclusiveGateway id="Split" />
  <bpmn:task id="A" /><bpmn:task id="B" /><bpmn:task id="X" /><bpmn:endEvent id="End" />
  ${throws("Throw", "L")}${catches("Catch", "L")}
  <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Split" />
  <bpmn:sequenceFlow id="F2" sourceRef="Split" targetRef="A" />
  <bpmn:sequenceFlow id="F3" sourceRef="Split" targetRef="X" />
  <bpmn:sequenceFlow id="F4" sourceRef="A" targetRef="Throw" />
  <bpmn:sequenceFlow id="F5" sourceRef="Catch" targetRef="B" />
  <bpmn:sequenceFlow id="F6" sourceRef="B" targetRef="End" />
  <bpmn:sequenceFlow id="F7" sourceRef="X" targetRef="End" />`;

async function parsed(xml: string) {
  return documentOf(await parseBpmn(xml));
}

describe("link events", () => {
  test("the parser records the link name and the end of each link event", async () => {
    const document = await parsed(bpmnXml(OFF_PAGE));
    const links = document.flowNodes.map((node) => [node.id, node.link]);
    expect(links).toEqual([
      ["A", undefined],
      ["B", undefined],
      ["Catch", { name: "L", end: "catch" }],
      ["End", undefined],
      ["Split", undefined],
      ["Start", undefined],
      ["Throw", { name: "L", end: "throw" }],
      ["X", undefined],
    ]);
  });

  test("a link definition without a name takes the event's own name; none gives no link", async () => {
    const document = await parsed(
      bpmnXml(`
        <bpmn:intermediateThrowEvent id="Labelled" name=" To  page 2 "><bpmn:linkEventDefinition id="D1" /></bpmn:intermediateThrowEvent>
        <bpmn:intermediateCatchEvent id="Both" name="label"><bpmn:linkEventDefinition id="D2" name="definition" /></bpmn:intermediateCatchEvent>
        <bpmn:intermediateCatchEvent id="Unnamed"><bpmn:linkEventDefinition id="D3" name="" /></bpmn:intermediateCatchEvent>
        <bpmn:intermediateCatchEvent id="Timer" name="To page 2"><bpmn:timerEventDefinition id="D4" /></bpmn:intermediateCatchEvent>`),
    );
    expect(document.flowNodes.map((node) => [node.id, node.link])).toEqual([
      ["Both", { name: "definition", end: "catch" }],
      ["Labelled", { name: "To page 2", end: "throw" }],
      ["Timer", undefined],
      ["Unnamed", undefined],
    ]);
  });

  test("the flow graph has the edge throw → catch: the catch side is no fragment", async () => {
    const graph = flowGraph(await parsed(bpmnXml(OFF_PAGE)));
    expect(graph.successors.Throw).toEqual(["Catch"]);
    expect(graph.unreached).toEqual([]);
    const reaches = flowReaches(graph);
    // B is reached from A's branch only, never from X on the other branch.
    expect([reaches("A", "B"), reaches("X", "B"), reaches("B", "A")]).toEqual([true, false, false]);
  });

  test("the step order puts the catch side after the throw side, whatever the layout", async () => {
    const order = ["Start", "Split", "A", "Throw", "Catch", "B", "X", "End"];
    expect(stepOrder(await parsed(bpmnXml(OFF_PAGE)))).toEqual(order);
    // The catch side drawn far left (a second page): still after the throwing event.
    const shapes = [
      shape("Catch", 0),
      shape("B", 100),
      shape("Start", 300),
      shape("Split", 400),
      shape("A", 500),
      shape("X", 500, 300),
      shape("Throw", 700),
      shape("End", 900),
    ].join("");
    const drawn = stepOrder(await parsed(bpmnXml(OFF_PAGE, shapes)));
    expect([...drawn].sort()).toEqual([...order].sort());
    expect(drawn.indexOf("Throw")).toBeLessThan(drawn.indexOf("Catch"));
    expect(drawn.indexOf("A")).toBeLessThan(drawn.indexOf("B"));
  });

  test("several throwing events share one catching event; other names do not connect", async () => {
    const graph = flowGraph(
      await parsed(
        bpmnXml(`
          <bpmn:startEvent id="Start" />
          ${throws("T1", "L")}${throws("T2", "L")}${throws("T3", "Other")}${catches("C", "L")}
          <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="T1" />
          <bpmn:sequenceFlow id="F2" sourceRef="Start" targetRef="T2" />
          <bpmn:sequenceFlow id="F3" sourceRef="Start" targetRef="T3" />`),
      ),
    );
    expect(graph.successors).toEqual({ Start: ["T1", "T2", "T3"], T1: ["C"], T2: ["C"] });
  });

  test("ambiguous link targets share an internal connector", async () => {
    const document = await parsed(
      bpmnXml(`
        <bpmn:startEvent id="Start" />
        ${throws("T1", "L")}${throws("T2", "L")}${catches("C1", "L")}${catches("C2", "L")}
        <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="T1" />
        <bpmn:sequenceFlow id="F2" sourceRef="Start" targetRef="T2" />`),
    );
    const graph = flowGraph(document);
    const relay = graph.successors.T1?.[0] ?? "";
    expect(graph.pools[relay]).toBeUndefined();
    expect(graph.successors.T2).toEqual([relay]);
    expect(graph.successors[relay]).toEqual(["C1", "C2"]);
    const reaches = flowReaches(graph);
    expect(reaches("T1", "C2")).toBe(true);
    expect(reaches("T2", "C1")).toBe(true);
    expect(graph.unreached).toEqual([]);
    expect(stepOrder(document)).toEqual(["Start", "T1", "T2", "C1", "C2"]);
  });

  test("a link stays inside its process level: not into a sub-process, not into another pool", async () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="Definitions" targetNamespace="urn:c4visual:test">
  <bpmn:collaboration id="C">
    <bpmn:participant id="Pool_1" processRef="P1" /><bpmn:participant id="Pool_2" processRef="P2" />
  </bpmn:collaboration>
  <bpmn:process id="P1">
    <bpmn:startEvent id="Start" />${throws("Throw", "L")}
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Throw" />
    <bpmn:subProcess id="Sub">${catches("Inner", "L")}<bpmn:task id="InnerTask" /></bpmn:subProcess>
  </bpmn:process>
  <bpmn:process id="P2">${catches("Elsewhere", "L")}</bpmn:process>
</bpmn:definitions>`;
    const graph = flowGraph(await parsed(xml));
    expect(graph.successors.Throw).toBeUndefined();
    expect(graph.unreached).toEqual(["Elsewhere", "Inner", "InnerTask", "Sub"]);
  });

  test("a link inside a sub-process connects its two ends there", async () => {
    const graph = flowGraph(
      await parsed(
        bpmnXml(`
          <bpmn:startEvent id="Start" />
          <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Sub" />
          <bpmn:subProcess id="Sub">
            <bpmn:task id="A" />${throws("Throw", "L")}${catches("Catch", "L")}<bpmn:task id="B" />
            <bpmn:sequenceFlow id="F2" sourceRef="A" targetRef="Throw" />
            <bpmn:sequenceFlow id="F3" sourceRef="Catch" targetRef="B" />
          </bpmn:subProcess>`),
      ),
    );
    expect(graph.successors.Throw).toEqual(["Catch"]);
    expect(flowReaches(graph)("A", "B")).toBe(true);
  });
});
