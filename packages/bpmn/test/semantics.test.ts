import {
  type BpmnDocument,
  bpmnSemanticsEqual,
  bpmnUnlistedChanges,
  diffBpmn,
  parseBpmn,
} from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { bpmnXml, documentOf, shape } from "./helpers";

// "Only the layout changed" is decided on the meaning of the file, never on an empty structural
// diff alone (#436): a link event's link, a branch label or a boundary attachment that changed is
// no layout, while moved shapes are.

async function doc(content: string, shapes = ""): Promise<BpmnDocument> {
  return documentOf(await parseBpmn(bpmnXml(content, shapes)));
}

const links = (name: string) => `
  <bpmn:startEvent id="Start" />
  <bpmn:intermediateThrowEvent id="Throw" name="Weiter"><bpmn:linkEventDefinition id="Def_T" name="${name}" /></bpmn:intermediateThrowEvent>
  <bpmn:intermediateCatchEvent id="Catch" name="Weiter"><bpmn:linkEventDefinition id="Def_C" name="A" /></bpmn:intermediateCatchEvent>
  <bpmn:task id="Task_A" name="Prüfen" />
  <bpmn:sequenceFlow id="Flow_1" sourceRef="Start" targetRef="Throw" />
  <bpmn:sequenceFlow id="Flow_2" sourceRef="Catch" targetRef="Task_A" />`;

const branch = (label: string, attachedTo = "Task_A") => `
  <bpmn:startEvent id="Start" />
  <bpmn:exclusiveGateway id="Gate" />
  <bpmn:task id="Task_A" name="Prüfen" />
  <bpmn:task id="Task_B" name="Freigeben" />
  <bpmn:boundaryEvent id="Timer" attachedToRef="${attachedTo}"><bpmn:timerEventDefinition id="Def_Timer" /></bpmn:boundaryEvent>
  <bpmn:sequenceFlow id="Flow_1" sourceRef="Start" targetRef="Gate" />
  <bpmn:sequenceFlow id="Flow_2"${label === "" ? "" : ` name="${label}"`} sourceRef="Gate" targetRef="Task_A" />
  <bpmn:sequenceFlow id="Flow_3" sourceRef="Gate" targetRef="Task_B" />`;

const listsNothing = (before: BpmnDocument, after: BpmnDocument) => {
  const diff = diffBpmn(before, after);
  return Object.values(diff).every((part) =>
    Object.values(part).every((list) => (list as readonly unknown[]).length === 0),
  );
};

describe("bpmnSemanticsEqual and bpmnUnlistedChanges", () => {
  test("a throwing link event that leads elsewhere is no layout change", async () => {
    const before = await doc(links("A"));
    const after = await doc(links("B"));
    expect(listsNothing(before, after)).toBe(true);
    expect(bpmnSemanticsEqual(before, after)).toBe(false);
    expect(bpmnUnlistedChanges(before, after)).toBe(true);
  });

  test("a branch label and a boundary event's activity are no layout changes", async () => {
    const before = await doc(branch(""));
    const labelled = await doc(branch("Approved"));
    expect(listsNothing(before, labelled)).toBe(true);
    expect(bpmnSemanticsEqual(before, labelled)).toBe(false);
    expect(bpmnUnlistedChanges(before, labelled)).toBe(true);
    const reattached = await doc(branch("", "Task_B"));
    expect(bpmnSemanticsEqual(before, reattached)).toBe(false);
    expect(bpmnUnlistedChanges(before, reattached)).toBe(true);
  });

  test("shapes moved on the canvas are only the layout", async () => {
    const before = await doc(branch("Approved"), shape("Task_A", 100) + shape("Task_B", 300));
    const after = await doc(branch("Approved"), shape("Task_A", 140, 220) + shape("Task_B", 500));
    expect(bpmnSemanticsEqual(before, after)).toBe(true);
    expect(bpmnUnlistedChanges(before, after)).toBe(false);
  });

  test("what diffBpmn lists is not counted again as unlisted", async () => {
    const before = await doc(branch(""));
    const renamed = await doc(branch("").replace('name="Prüfen"', 'name="Genau prüfen"'));
    expect(bpmnSemanticsEqual(before, renamed)).toBe(false);
    expect(bpmnUnlistedChanges(before, renamed)).toBe(false);
  });
});
