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
  condition = "status == &quot;A B&quot;",
  extension = "urn:vendor",
  types = "http://www.w3.org/2001/XMLSchema",
  prefix = "bpmn",
  x = 10,
} = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<${prefix}:definitions xmlns:${prefix}="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:ext="${extension}" xmlns:xsd="${types}" targetNamespace="urn:compare">
  <${prefix}:itemDefinition id="Item" structureRef="xsd:string"/>
  <${prefix}:process id="Order">
    <${prefix}:startEvent id="Start"><${prefix}:timerEventDefinition id="Timer"><${prefix}:timeDuration>${timer}</${prefix}:timeDuration></${prefix}:timerEventDefinition></${prefix}:startEvent>
    <${prefix}:task id="Base" name="Prüfen"><${prefix}:extensionElements><ext:hint level="1"/></${prefix}:extensionElements></${prefix}:task>
    <${prefix}:endEvent id="End"/>
    <${prefix}:sequenceFlow id="first" sourceRef="Start" targetRef="Base"/>
    <${prefix}:sequenceFlow id="last" sourceRef="Base" targetRef="End"><${prefix}:conditionExpression>${condition}</${prefix}:conditionExpression></${prefix}:sequenceFlow>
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
  ["a timer value", {}, { timer: "P7D" }],
  ["a timer value beside a moved shape", {}, { timer: "P7D", x: 200 }],
  ["whitespace inside a condition's quoted value", {}, { condition: "status == &quot;A  B&quot;" }],
  [
    "the operands of a condition split across text and CDATA, reversed",
    { condition: "left<![CDATA[ < ]]>right" },
    { condition: "right<![CDATA[ < ]]>left" },
  ],
  ["the namespace URI of an extension", {}, { extension: "urn:other-vendor" }],
  ["the namespace of a structureRef QName", {}, { types: "urn:other-types" }],
])("%s is unavailable, never a false zero", async (_, before, after) => {
  expect(await compare(xml(before), xml(after))).toEqual(UNAVAILABLE);
});

test("the drawing, formatting, attribute order and prefixes (also in QName values) alone count nothing", async () => {
  const after = xml({ x: 200, prefix: "semantic" })
    .replace('id="Timer"', "id='Timer'")
    .replace(
      '<semantic:task id="Base" name="Prüfen">',
      '<semantic:task\n  name="Prüfen" id="Base">',
    )
    .replace("</semantic:process>", "\n\n  </semantic:process>")
    .replace('xmlns:xsd="', 'xmlns:xs="')
    .replace('structureRef="xsd:string"', 'structureRef="xs:string"');
  expect(await compare(xml(), after)).toEqual([]);
});

test("moving an inline element across documentation text changes its meaning", async () => {
  const withText = (body: string) =>
    xml().replace(
      "<bpmn:extensionElements>",
      `<bpmn:documentation>${body}</bpmn:documentation><bpmn:extensionElements>`,
    );
  expect(await compare(withText("ab<ext:em/>cd"), withText("a<ext:em/>bcd"))).toEqual(UNAVAILABLE);
  expect(
    await compare(withText("ab<ext:em/>cd"), withText("a<![CDATA[b]]><ext:em/>c<!-- note -->d")),
  ).toEqual([]);
  expect(await compare(withText(" "), withText(""))).toEqual(UNAVAILABLE);
  expect(await compare(withText(" "), withText("<![CDATA[ ]]>"))).toEqual([]);
});

test("names and extension strings keep their literal prefixes", async () => {
  const before = xml()
    .replace(
      "targetNamespace=",
      'xmlns:ops="urn:labels" xmlns:service="urn:labels" targetNamespace=',
    )
    .replace("<bpmn:process", '<bpmn:resource id="Worker" name="ops:level1"/><bpmn:process')
    .replace('level="1"', 'messageRef="ops:level2"');
  expect(await compare(before, before.replace("ops:level1", "service:level1"))).toEqual(
    UNAVAILABLE,
  );
  expect(await compare(before, before.replace("ops:level2", "service:level2"))).toEqual(
    UNAVAILABLE,
  );
  expect(
    await compare(before, before.replace('xmlns:ops="urn:labels"', 'xmlns:ops="urn:other"')),
  ).toEqual([]);
});

test("a resourceRef element names a resource by its namespace and local name", async () => {
  const before = xml()
    .replace("targetNamespace=", 'xmlns:res="urn:staff" targetNamespace=')
    .replace(
      "</bpmn:task>",
      '<bpmn:performer id="Responsible"><bpmn:resourceRef>res:Worker</bpmn:resourceRef></bpmn:performer></bpmn:task>',
    );
  expect(await compare(before, before.replace("urn:staff", "urn:staff-v2"))).toEqual(UNAVAILABLE);
  expect(
    await compare(
      before,
      before.replace("xmlns:res=", "xmlns:team=").replace("res:Worker", " team:Worker "),
    ),
  ).toEqual([]);
});
