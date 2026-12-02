/**
 * A diagram change that only draws, deletes or reconnects a message flow
 * between two pools is not "only the layout". Message flows are reachability edges (spec §13,
 * ADR-0030), so handovers and the findings C4V-PR-003 and C4V-PR-005 can change with them.
 * `diffBpmn` reports them; the save dialog (`diagramChanges`) and the review (`processChanges`)
 * name each by its ends, a flow node or a pool.
 */
import { type BpmnDocument, diffBpmn, parseBpmn } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { type ChangedFlow, messageFlowsSentence } from "../src/features/process-edit/diagram-names";
import { diagramChanges } from "../src/features/process-edit/save";
import { processChanges } from "../src/features/proposals/process-changes";
import type { Translate } from "../src/features/views/names";
import { createI18n } from "../src/i18n";

function translate(locale: "de" | "en"): Translate {
  const i18n = createI18n(locale);
  const t = i18n.t as unknown as (key: string, options?: object) => unknown;
  return (key, options) => String(t(key, { ...options }));
}

const de = translate("de");
const en = translate("en");

/** Einkauf (Bestellen) above Lager (Einlagern) and a black-box pool without a name. */
function diagram(
  messageFlows: readonly (readonly [string, string, string])[],
  taskX = 200,
): string {
  const flows = messageFlows
    .map(
      ([id, source, target]) =>
        `<bpmn:messageFlow id="${id}" sourceRef="${source}" targetRef="${target}" />`,
    )
    .join("\n    ");
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="Definitions_1" targetNamespace="http://bpmn.io/schema/bpmn">
  <bpmn:collaboration id="Collaboration_1">
    <bpmn:participant id="Pool_Einkauf" name="Einkauf" processRef="Process_Einkauf" />
    <bpmn:participant id="Pool_Lager" name="Lager" processRef="Process_Lager" />
    <bpmn:participant id="Pool_Extern" />
    ${flows}
  </bpmn:collaboration>
  <bpmn:process id="Process_Einkauf" isExecutable="false">
    <bpmn:startEvent id="Start_Einkauf" />
    <bpmn:task id="Task_Bestellen" name="Bestellen" />
    <bpmn:sequenceFlow id="Flow_1" sourceRef="Start_Einkauf" targetRef="Task_Bestellen" />
  </bpmn:process>
  <bpmn:process id="Process_Lager" isExecutable="false">
    <bpmn:startEvent id="Start_Lager" />
    <bpmn:task id="Task_Einlagern" name="Einlagern" />
    <bpmn:sequenceFlow id="Flow_2" sourceRef="Start_Lager" targetRef="Task_Einlagern" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram_1"><bpmndi:BPMNPlane id="Plane_1" bpmnElement="Collaboration_1">
    <bpmndi:BPMNShape id="Task_Bestellen_di" bpmnElement="Task_Bestellen"><dc:Bounds x="${taskX}" y="100" width="100" height="80" /></bpmndi:BPMNShape>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
}

async function parsed(xml: string): Promise<BpmnDocument> {
  const result = await parseBpmn(xml);
  if (!result.ok) throw new Error("does not parse");
  return result.document;
}

const NONE = diagram([]);
/** Lager tells Einkauf what arrived: Einlagern → the start of Einkauf. */
const SENT = diagram([["Message_1", "Task_Einlagern", "Start_Einkauf"]]);
/** The same message flow dragged to the Einkauf pool's border; a second one to the black box. */
const MOVED_END = diagram([
  ["Message_1", "Task_Einlagern", "Pool_Einkauf"],
  ["Message_2", "Task_Bestellen", "Pool_Extern"],
]);

const ends = (flows: readonly ChangedFlow[]) =>
  flows.map((flow) => [flow.id, flow.change, flow.source.id, flow.target.id]);

describe("a message flow drawn, deleted or reconnected is not layout-only", () => {
  test("diffBpmn sees the message flow; nothing else changed", async () => {
    const diff = diffBpmn(await parsed(NONE), await parsed(SENT));
    expect(diff.messageFlows.added.map((flow) => flow.id)).toEqual(["Message_1"]);
    expect({ ...diff, messageFlows: undefined }).toEqual({
      flowNodes: { added: [], removed: [], renamed: [], retyped: [], moved: [] },
      lanes: { added: [], removed: [], renamed: [] },
      sequenceFlows: { added: [], removed: [], reconnected: [] },
      messageFlows: undefined,
    });
  });

  test("the save dialog (ÄNDERUNGEN AM DIAGRAMM) lists it instead of 'Nur die Anordnung'", async () => {
    const [none, sent, moved] = await Promise.all([NONE, SENT, MOVED_END].map(parsed));
    if (none === undefined || sent === undefined || moved === undefined) throw new Error("docs");
    const drawn = diagramChanges(none, sent);
    expect(drawn.layoutOnly).toBe(false);
    expect(drawn.flows).toEqual([]);
    expect(ends(drawn.messageFlows)).toEqual([
      ["Message_1", "added", "Task_Einlagern", "Start_Einkauf"],
    ]);
    const deleted = diagramChanges(sent, none);
    expect(deleted.layoutOnly).toBe(false);
    expect(ends(deleted.messageFlows)).toEqual([
      ["Message_1", "removed", "Task_Einlagern", "Start_Einkauf"],
    ]);
    const reconnected = diagramChanges(sent, moved);
    expect(reconnected.layoutOnly).toBe(false);
    expect(ends(reconnected.messageFlows)).toEqual([
      ["Message_1", "reconnected", "Task_Einlagern", "Pool_Einkauf"],
      ["Message_2", "added", "Task_Bestellen", "Pool_Extern"],
    ]);
    // An end on a pool's border is the pool, with its name; a black-box pool can be unnamed.
    expect(reconnected.messageFlows.map((flow) => flow.target)).toEqual([
      { id: "Pool_Einkauf", name: "Einkauf", task: false, pool: true },
      { id: "Pool_Extern", task: false, pool: true },
    ]);
  });

  test("the review (Änderungen im Ablauf) lists it instead of 'Nur die Anordnung'", async () => {
    const [none, sent] = await Promise.all([NONE, SENT].map(parsed));
    if (none === undefined || sent === undefined) throw new Error("docs");
    const drawn = processChanges(none, sent, undefined, true);
    expect(drawn).toMatchObject({ elements: {}, flows: [], others: [], layoutOnly: false });
    expect(ends(drawn.messageFlows)).toEqual([
      ["Message_1", "added", "Task_Einlagern", "Start_Einkauf"],
    ]);
    const deleted = processChanges(sent, none, undefined, true);
    expect(deleted.layoutOnly).toBe(false);
    expect(ends(deleted.messageFlows)).toEqual([
      ["Message_1", "removed", "Task_Einlagern", "Start_Einkauf"],
    ]);
    // No earlier diagram: every task is new, its flows are not listed again.
    expect(processChanges(undefined, sent, undefined, true)).toMatchObject({
      messageFlows: [],
      layoutOnly: false,
    });
  });

  test("control: the same message flows with only a shape moved is still layout-only", async () => {
    const [sent, shifted] = await Promise.all(
      [SENT, diagram([["Message_1", "Task_Einlagern", "Start_Einkauf"]], 260)].map(parsed),
    );
    if (sent === undefined || shifted === undefined) throw new Error("docs");
    expect(diagramChanges(sent, shifted)).toMatchObject({ messageFlows: [], layoutOnly: true });
    expect(processChanges(sent, shifted, undefined, true)).toMatchObject({
      messageFlows: [],
      layoutOnly: true,
    });
  });

  test("the sentence names each message flow by its ends, a pool by its name, de and en", async () => {
    const [none, sent, moved] = await Promise.all([NONE, SENT, MOVED_END].map(parsed));
    if (none === undefined || sent === undefined || moved === undefined) throw new Error("docs");
    expect(messageFlowsSentence(de, diagramChanges(none, sent).messageFlows)).toBe(
      "Die Nachrichtenflüsse zwischen den Pools haben sich geändert (1): " +
        "Einlagern → Startereignis (neu)",
    );
    expect(messageFlowsSentence(en, diagramChanges(sent, none).messageFlows)).toBe(
      "The message flows between the pools changed (1): Einlagern → Start event (removed)",
    );
    const reconnected = diagramChanges(sent, moved).messageFlows;
    expect(messageFlowsSentence(de, reconnected)).toBe(
      "Die Nachrichtenflüsse zwischen den Pools haben sich geändert (2): " +
        "Einlagern → Einkauf, Bestellen → Unbenannter Pool (neu)",
    );
    // Expert mode: each end through the writer with its BPMN id, a pool too.
    const write = (id: string, text: string) => `${text} [${id}]`;
    expect(messageFlowsSentence(en, reconnected, write)).toBe(
      "The message flows between the pools changed (2): " +
        "Einlagern [Task_Einlagern] → Einkauf [Pool_Einkauf], " +
        "Bestellen [Task_Bestellen] → Unnamed pool [Pool_Extern] (new)",
    );
  });
});
