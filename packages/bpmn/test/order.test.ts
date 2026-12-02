import { type BpmnDocument, parseBpmn, stepOrder } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { bpmnXml, documentOf, FIXTURE_NAMES, parseFixture, shape } from "./helpers";

async function orderOf(xml: string): Promise<readonly string[]> {
  return stepOrder(documentOf(await parseBpmn(xml)));
}

function reversed(document: BpmnDocument): BpmnDocument {
  return {
    processes: [...document.processes].reverse(),
    participants: [...document.participants].reverse(),
    lanes: [...document.lanes].reverse(),
    flowNodes: [...document.flowNodes].reverse(),
    sequenceFlows: [...document.sequenceFlows].reverse(),
    messageFlows: [...document.messageFlows].reverse(),
  };
}

describe("stepOrder", () => {
  test("follows the sequence flows of the example order-to-cash", async () => {
    expect(stepOrder(await parseFixture("order-to-cash.bpmn"))).toEqual([
      "StartEvent_Anfrage",
      "Task_Angebot",
      "Task_Auftrag",
      "Task_Auftragsbestaetigung",
      "Task_Kommissionieren",
      "Task_Versand",
      "Task_Rechnung",
      "EndEvent_Abgeschlossen",
    ]);
  });

  test("follows flows, not ids, in a Signavio export", async () => {
    expect(stepOrder(await parseFixture("signavio-reklamation.bpmn"))).toEqual([
      "sid-9A0B1C2D-3E4F-4A5B-8C6D-7E8F9A0B1C2D", // Reklamation eingegangen
      "sid-A1B2C3D4-E5F6-4A7B-8C9D-0E1F2A3B4C5D", // Reklamation erfassen
      "sid-B2C3D4E5-F6A7-4B8C-9DAE-1F2A3B4C5D6E", // Teil prüfen
      "sid-C3D4E5F6-A7B8-4C9D-AEBF-2A3B4C5D6E7F", // Mangel bestätigt?
      // Both branches have the same x: the lower id first.
      "sid-D4E5F6A7-B8C9-4DAE-BFC0-3B4C5D6E7F80", // Gutschrift veranlassen
      "sid-E5F6A7B8-C9DA-4EBF-C0D1-4C5D6E7F8091", // Ablehnung mitteilen
      "sid-F6A7B8C9-DAEB-4FC0-D1E2-5D6E7F8091A2", // merge
      "sid-07B8C9DA-EBFC-40D1-E2F3-6E7F8091A2B3", // Reklamation abgeschlossen
    ]);
  });

  test("gateways, a boundary event and a loop: joins wait, x then id breaks ties", async () => {
    expect(stepOrder(await parseFixture("gateways-loop.bpmn"))).toEqual([
      "StartEvent_1",
      "Activity_Erfassen",
      "Gateway_Split",
      // Same x (540): the lower id first.
      "Activity_Kalkulation",
      "Activity_Technik",
      // Attached to Activity_Technik, so it follows it; x 590 is left of everything else ready.
      "BoundaryEvent_Frist",
      // x 690 each: Activity_Eskalieren < Activity_Konstruktion.
      "Activity_Eskalieren",
      "Activity_Konstruktion",
      // x 820 each: EndEvent_Eskaliert < Gateway_Join. The join waits for both branches.
      "EndEvent_Eskaliert",
      "Gateway_Join",
      "Activity_Angebot",
      "Gateway_Freigabe",
      // The flow from Activity_Ueberarbeiten back to Activity_Angebot closes the loop: ignored.
      "Activity_Ueberarbeiten",
      "Activity_Versenden",
      "EndEvent_1",
    ]);
  });

  test("several pools: top to bottom, black-box pools skipped, sub-processes expanded", async () => {
    expect(stepOrder(await parseFixture("collaboration-pools.bpmn"))).toEqual([
      // Vertrieb (y 140) before Lager (y 380), although Process_Lager < Process_Vertrieb.
      "StartEvent_Bestellung",
      "SubProcess_Bonitaet",
      "Task_Auftrag",
      "EndEvent_Vertrieb",
      "StartEvent_Lager",
      "SubProcess_Kommissionieren",
      "StartEvent_Sub",
      "Task_Entnehmen",
      "Task_Verpacken",
      "EndEvent_Sub",
      "Task_Versenden",
      "EndEvent_Lager",
    ]);
  });

  test("one pool, by process id or participant id; unknown ids give nothing", async () => {
    const document = await parseFixture("collaboration-pools.bpmn");
    const lager = [
      "StartEvent_Lager",
      "SubProcess_Kommissionieren",
      "StartEvent_Sub",
      "Task_Entnehmen",
      "Task_Verpacken",
      "EndEvent_Sub",
      "Task_Versenden",
      "EndEvent_Lager",
    ];
    expect(stepOrder(document, "Process_Lager")).toEqual(lager);
    expect(stepOrder(document, "Participant_Lager")).toEqual(lager);
    expect(stepOrder(document, "Participant_Kunde")).toEqual([]);
    expect(stepOrder(document, "Process_Unknown")).toEqual([]);
  });

  test("without DI: ties by id, unconnected nodes last", async () => {
    expect(stepOrder(await parseFixture("no-di.bpmn"))).toEqual([
      "Id_e1b2c3d4-0001-4a5b-8c6d-000000000001", // Ware angeliefert
      "Id_c3d4e5f6-0002-4a5b-8c6d-000000000002", // Lieferschein prüfen
      "Id_7d8e9f00-0003-4a5b-8c6d-000000000003", // Ware prüfen
      "Id_2b3c4d5e-0004-4a5b-8c6d-000000000004", // In Ordnung?
      "Id_4a5b6c7d-0006-4a5b-8c6d-000000000006", // Reklamieren (id 4a… < 9f…)
      "Id_9f0a1b2c-0005-4a5b-8c6d-000000000005", // Einlagern
      "Id_0e1f2a3b-0007-4a5b-8c6d-000000000007", // Wareneingang abgeschlossen
      "Id_1c2d3e4f-0008-4a5b-8c6d-000000000008", // Inventurliste pflegen (not connected)
    ]);
  });

  test("without a start event, starts at the nodes nothing leads to", async () => {
    const xml = bpmnXml(`
      <bpmn:task id="B_First" /><bpmn:task id="A_Second" />
      <bpmn:sequenceFlow id="F1" sourceRef="B_First" targetRef="A_Second" />`);
    expect(await orderOf(xml)).toEqual(["B_First", "A_Second"]);
  });

  test("a cycle without an entry starts at its leftmost node", async () => {
    const xml = bpmnXml(
      `<bpmn:task id="A" /><bpmn:task id="B" /><bpmn:task id="C" />
      <bpmn:sequenceFlow id="F1" sourceRef="A" targetRef="B" />
      <bpmn:sequenceFlow id="F2" sourceRef="B" targetRef="C" />
      <bpmn:sequenceFlow id="F3" sourceRef="C" targetRef="A" />`,
      `${shape("A", 500)}${shape("B", 700)}${shape("C", 300)}`,
    );
    expect(await orderOf(xml)).toEqual(["C", "A", "B"]);
  });

  test("a self-loop and duplicate flows are harmless", async () => {
    const xml = bpmnXml(`
      <bpmn:startEvent id="S" /><bpmn:task id="T" /><bpmn:endEvent id="E" />
      <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
      <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="T" />
      <bpmn:sequenceFlow id="F3" sourceRef="T" targetRef="E" />
      <bpmn:sequenceFlow id="F4" sourceRef="T" targetRef="E" />`);
    expect(await orderOf(xml)).toEqual(["S", "T", "E"]);
  });

  test("nodes with a shape come before nodes without one", async () => {
    const xml = bpmnXml(
      `<bpmn:startEvent id="S" /><bpmn:task id="A_NoShape" /><bpmn:task id="Z_Shape" />
      <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="A_NoShape" />
      <bpmn:sequenceFlow id="F2" sourceRef="S" targetRef="Z_Shape" />`,
      `${shape("S", 100)}${shape("Z_Shape", 900)}`,
    );
    expect(await orderOf(xml)).toEqual(["S", "Z_Shape", "A_NoShape"]);
  });

  test("an event sub-process comes after the main flow", async () => {
    const xml = bpmnXml(`
      <bpmn:startEvent id="S" /><bpmn:task id="T" /><bpmn:endEvent id="E" />
      <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" />
      <bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" />
      <bpmn:subProcess id="A_Event" triggeredByEvent="true">
        <bpmn:startEvent id="A_Start" /><bpmn:task id="A_Handle" />
        <bpmn:sequenceFlow id="F3" sourceRef="A_Start" targetRef="A_Handle" />
      </bpmn:subProcess>`);
    expect(await orderOf(xml)).toEqual(["S", "T", "E", "A_Event", "A_Start", "A_Handle"]);
  });

  test.each(FIXTURE_NAMES)(
    "%s: every flow node exactly once, independent of input order",
    async (name) => {
      const document = await parseFixture(name);
      const order = stepOrder(document);
      expect([...order].sort()).toEqual(document.flowNodes.map((node) => node.id));
      expect(stepOrder(reversed(document))).toEqual(order);
    },
  );
});
