import type { ProcessKey } from "@c4visual/model";
import { expect, test } from "vitest";
import { compareDiagramPairs } from "../src/model/compare-diagram-pairs.ts";

// compareDiagramPairs on XML pairs alone (no repository, compile or server; the route is
// test/compare-diagrams.test.ts): a change outside the diagram interchange that the parsed
// document leaves out (a timer, a condition, an extension) is unavailable, never a false zero;
// formatting, attribute order, prefixes and the drawing alone count nothing.

const PATH = "departments/vertrieb/flow.bpmn";
const PROCESS = "process:order" as ProcessKey;
const xml = ({
  timer = "PT1H",
  condition = 'status == "A B"',
  extension = "urn:vendor",
  prefix = "bpmn",
  x = 10,
} = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<${prefix}:definitions xmlns:${prefix}="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:ext="${extension}" targetNamespace="urn:compare">
  <${prefix}:process id="Order">
    <${prefix}:startEvent id="Start"><${prefix}:timerEventDefinition id="Timer"><${prefix}:timeDuration>${timer}</${prefix}:timeDuration></${prefix}:timerEventDefinition></${prefix}:startEvent>
    <${prefix}:task id="Base" name="Prüfen"><${prefix}:extensionElements><ext:hint level="1"/></${prefix}:extensionElements></${prefix}:task>
    <${prefix}:endEvent id="End"/>
    <${prefix}:sequenceFlow id="first" sourceRef="Start" targetRef="Base"/>
    <${prefix}:sequenceFlow id="last" sourceRef="Base" targetRef="End"><${prefix}:conditionExpression>${condition.replaceAll('"', "&quot;")}</${prefix}:conditionExpression></${prefix}:sequenceFlow>
  </${prefix}:process>
  <bpmndi:BPMNDiagram id="Diagram"><bpmndi:BPMNPlane id="Plane" bpmnElement="Order">
    <bpmndi:BPMNShape id="Base_di" bpmnElement="Base"><dc:Bounds x="${x}" y="20" width="100" height="80"/></bpmndi:BPMNShape>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</${prefix}:definitions>`;

const compare = (before: string, after: string) =>
  compareDiagramPairs([{ process: PROCESS, beforePath: PATH, bpmnFile: PATH, before, after }]);
const UNAVAILABLE = [
  { process: PROCESS, bpmnFile: PATH, file: "modified", comparison: "unavailable" },
];

test.each([
  ["a timer value", { timer: "P7D" }],
  ["a timer value beside a moved shape", { timer: "P7D", x: 200 }],
  ["whitespace inside a condition's quoted value", { condition: 'status == "A  B"' }],
  ["the namespace URI of an extension", { extension: "urn:other-vendor" }],
])("%s is unavailable, never a false zero", async (_, change) => {
  expect(await compare(xml(), xml(change))).toEqual(UNAVAILABLE);
});

test("the drawing, formatting, attribute order and prefixes alone count nothing", async () => {
  const after = xml({ x: 200, prefix: "semantic" })
    .replace('id="Timer"', "id='Timer'")
    .replace(
      '<semantic:task id="Base" name="Prüfen">',
      '<semantic:task\n  name="Prüfen" id="Base">',
    )
    .replace("</semantic:process>", "\n\n  </semantic:process>");
  expect(await compare(xml(), after)).toEqual([]);
});
