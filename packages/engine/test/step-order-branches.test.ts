import { compile } from "@c4visual/engine";
import { type Process, processJourney } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { fileSet } from "./helpers";

// Handovers and Medienbrüche follow sequence-flow reachability (spec §13, ADR-0030): a writer
// counts only when a flow path leads from it to the reading step, and every writer whose write
// reaches the step hands over (reaching definitions; `flowGraph` in packages/bpmn,
// `flowReaches` and `reachingWriters` in packages/model). The step order stays the display order.
// An exclusive gateway's branches are mutually exclusive: data written in one branch never reaches
// a step of the other, wherever the shapes sit.

const CATALOG = {
  "catalog/org.c4v": `company muster "Muster GmbH" { }`,
  "catalog/systems.c4v": [
    `system crm "CRM" { owner vertrieb }`,
    `system erp "ERP" { owner vertrieb }`,
  ].join("\n"),
  "catalog/data.c4v": `transactionData angebot "Angebot" { origin crm }`,
};

/** Branch 1 ends on the CRM (writes `angebot`), branch 2 starts on the ERP (reads it). */
const VERTRIEB = [
  `department vertrieb "Vertrieb" {`,
  `  uses crm, erp`,
  `  process o2c "Order-to-Cash" {`,
  `    bpmn "processes/o2c.bpmn"`,
  `    step Task_X { system crm writes angebot }`,
  `    step Task_Y { system erp reads angebot }`,
  `  }`,
  `}`,
].join("\n");

/**
 * Start -> Split (XOR) -> Task_X -> Join -> End, and Split -> Task_Y -> Join. Only the DI x
 * positions of Task_X and Task_Y are parameters: the semantics (flows, ids, names) never change.
 */
function o2cBpmn(xTaskX: number, xTaskY: number): string {
  const shape = (id: string, x: number, y: number, w = 100, h = 80) =>
    `      <bpmndi:BPMNShape id="${id}_di" bpmnElement="${id}"><dc:Bounds x="${x}" y="${y}" width="${w}" height="${h}" /></bpmndi:BPMNShape>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="D" targetNamespace="urn:test">
  <bpmn:process id="P">
    <bpmn:startEvent id="Start" />
    <bpmn:exclusiveGateway id="Split" name="Angebot nötig?" />
    <bpmn:userTask id="Task_X" name="Angebot im CRM erstellen" />
    <bpmn:userTask id="Task_Y" name="Auftrag direkt im ERP anlegen" />
    <bpmn:exclusiveGateway id="Join" />
    <bpmn:endEvent id="End" />
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Split" />
    <bpmn:sequenceFlow id="F2" sourceRef="Split" targetRef="Task_X" name="ja" />
    <bpmn:sequenceFlow id="F3" sourceRef="Split" targetRef="Task_Y" name="nein" />
    <bpmn:sequenceFlow id="F4" sourceRef="Task_X" targetRef="Join" />
    <bpmn:sequenceFlow id="F5" sourceRef="Task_Y" targetRef="Join" />
    <bpmn:sequenceFlow id="F6" sourceRef="Join" targetRef="End" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="Diagram">
    <bpmndi:BPMNPlane id="Plane" bpmnElement="P">
${shape("Start", 100, 200, 36, 36)}
${shape("Split", 180, 193, 50, 50)}
${shape("Task_X", xTaskX, 80)}
${shape("Task_Y", xTaskY, 300)}
${shape("Join", 700, 193, 50, 50)}
${shape("End", 800, 200, 36, 36)}
    </bpmndi:BPMNPlane>
  </bpmndi:BPMNDiagram>
</bpmn:definitions>`;
}

function workspace(xTaskX: number, xTaskY: number) {
  return fileSet({
    ...CATALOG,
    "departments/vertrieb/vertrieb.c4v": VERTRIEB,
    "departments/vertrieb/processes/o2c.bpmn": o2cBpmn(xTaskX, xTaskY),
  });
}

/** Order, handovers and process findings of one layout. */
async function analyse(xTaskX: number, xTaskY: number) {
  return analyseFiles(workspace(xTaskX, xTaskY));
}

/** Order, handovers and process findings of `process:o2c` in a workspace. */
async function analyseFiles(files: ReturnType<typeof fileSet>) {
  const result = await compile(files);
  const process = result.model.elements["process:o2c"] as Process;
  const sequence = result.stepSequences["process:o2c"];
  const journey = processJourney(result.model, process, sequence);
  return {
    order: sequence?.order,
    handovers: journey.handovers.map((h) => `${h.fromStep} -> ${h.toStep} (${h.data})`),
    findings: result.diagnostics
      .filter((d) => d.code.startsWith("C4V-PR-"))
      .map((d) => `${d.code} ${d.params.step ?? d.params.toStep}`),
  };
}

describe("step order across an exclusive gateway's branches", () => {
  test("(1) no handover from the end of one XOR branch to the start of the other", async () => {
    // Task_X (x 300) is left of Task_Y (x 500): the flat order is Start, Split, Task_X, Task_Y, ...
    const { order, handovers, findings } = await analyse(300, 500);
    // Documents how the order is built today: along sequence flows, ready nodes by DI x.
    expect(order).toEqual(["Start", "Split", "Task_X", "Task_Y", "Join", "End"]);
    // Task_X and Task_Y never run in the same case, so the CRM never hands `angebot` to the ERP.
    expect(handovers).toEqual([]);
    expect(findings).not.toContain("C4V-PR-003 Task_Y");
  });

  test("(2) moving only the shapes of the two branches does not change the findings", async () => {
    const leftToRight = await analyse(300, 500); // Task_X drawn left of Task_Y
    const rightToLeft = await analyse(500, 300); // the same process, Task_Y drawn left of Task_X
    expect(rightToLeft.order).toEqual(["Start", "Split", "Task_Y", "Task_X", "Join", "End"]);
    expect({ handovers: rightToLeft.handovers, findings: rightToLeft.findings }).toEqual({
      handovers: leftToRight.handovers,
      findings: leftToRight.findings,
    });
  });
});

/** `process:o2c` with the given steps over a BPMN process with the given flow elements (no DI). */
function custom(steps: readonly string[], flowElements: string) {
  return fileSet({
    ...CATALOG,
    "departments/vertrieb/vertrieb.c4v": [
      `department vertrieb "Vertrieb" {`,
      `  uses crm, erp`,
      `  process o2c "Order-to-Cash" {`,
      `    bpmn "processes/o2c.bpmn"`,
      ...steps.map((step) => `    ${step}`),
      `  }`,
      `}`,
    ].join("\n"),
    "departments/vertrieb/processes/o2c.bpmn": `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
${flowElements}
</bpmn:definitions>`,
  });
}

/** Sequence flows along `ids`, one chain. */
const chain = (...ids: string[]) =>
  ids
    .slice(1)
    .map(
      (id, i) => `<bpmn:sequenceFlow id="C${i}_${id}" sourceRef="${ids[i]}" targetRef="${id}" />`,
    )
    .join("");
const tasks = (...ids: string[]) => ids.map((id) => `<bpmn:task id="${id}" />`).join("");

describe("handovers along the flows (ADR-0030)", () => {
  const WRITE = "step Task_X { system crm writes angebot }";
  const READ = "step Task_Y { system erp reads angebot }";

  test("an ordinary sequential handover is still a Medienbruch", async () => {
    const { handovers, findings } = await analyseFiles(
      custom(
        [WRITE, READ],
        `<bpmn:process id="P"><bpmn:startEvent id="Start" />${tasks("Task_X", "Task_Y")}
        ${chain("Start", "Task_X", "Task_Y")}</bpmn:process>`,
      ),
    );
    expect(handovers).toEqual(["Task_X -> Task_Y (data:angebot)"]);
    expect(findings).toEqual(["C4V-PR-003 Task_Y"]);
  });

  test("a closer writer on another branch no longer hides the real handover", async () => {
    // Start -> W0 (CRM writes) -> Split -> Task_X (ERP writes) | Task_Y (ERP reads).
    const { handovers, findings } = await analyseFiles(
      custom(
        [
          "step W0 { system crm writes angebot }",
          "step Task_X { system erp writes angebot }",
          READ,
        ],
        `<bpmn:process id="P"><bpmn:startEvent id="Start" />${tasks("W0", "Task_X", "Task_Y")}
        <bpmn:exclusiveGateway id="Split" />
        ${chain("Start", "W0", "Split", "Task_X")}${chain("Split", "Task_Y")}</bpmn:process>`,
      ),
    );
    expect(handovers).toEqual(["W0 -> Task_Y (data:angebot)"]);
    expect(findings).toEqual(["C4V-PR-003 Task_Y"]);
  });

  test("after an XOR join the writer before the split reaches over the empty branch", async () => {
    // Start -> W0 (CRM writes) -> Split -> Task_X (ERP rewrites) | empty -> Join -> Task_Y (ERP reads).
    const { handovers, findings } = await analyseFiles(
      custom(
        [
          "step W0 { system crm writes angebot }",
          "step Task_X { system erp writes angebot }",
          READ,
        ],
        `<bpmn:process id="P"><bpmn:startEvent id="Start" />${tasks("W0", "Task_X", "Task_Y")}
        <bpmn:exclusiveGateway id="Split" /><bpmn:exclusiveGateway id="Join" />
        ${chain("Start", "W0", "Split", "Task_X", "Join", "Task_Y")}${chain("Split", "Join")}</bpmn:process>`,
      ),
    );
    expect(handovers).toEqual(["W0 -> Task_Y (data:angebot)"]);
    expect(findings).toEqual(["C4V-PR-003 Task_Y"]);
  });

  test("a write inside a sub-process is not passed by the edges in and out of it", async () => {
    // Start -> W0 (CRM writes) -> Sub [ Sub_Start -> Task_X (ERP rewrites) -> Task_Y (ERP reads) ]
    // -> Task_Z (ERP reads): every path from W0 passes Task_X.
    const { handovers, findings } = await analyseFiles(
      custom(
        [
          "step W0 { system crm writes angebot }",
          "step Task_X { system erp writes angebot }",
          READ,
          "step Task_Z { system erp reads angebot }",
        ],
        `<bpmn:process id="P"><bpmn:startEvent id="Start" />${tasks("W0", "Task_Z")}
        <bpmn:subProcess id="Sub"><bpmn:startEvent id="Sub_Start" />${tasks("Task_X", "Task_Y")}
          ${chain("Sub_Start", "Task_X", "Task_Y")}</bpmn:subProcess>
        ${chain("Start", "W0", "Sub", "Task_Z")}</bpmn:process>`,
      ),
    );
    expect(handovers).toEqual([]);
    expect(findings).toEqual([]);
  });

  test("a writer after the reader hands over over a loop flow", async () => {
    // Start -> Task_Y (ERP reads) -> Task_X (CRM writes) -> Again? -> back to Task_Y | End.
    const { order, handovers, findings } = await analyseFiles(
      custom(
        [WRITE, READ],
        `<bpmn:process id="P"><bpmn:startEvent id="Start" />${tasks("Task_Y", "Task_X")}
        <bpmn:exclusiveGateway id="Again" /><bpmn:endEvent id="End" />
        ${chain("Start", "Task_Y", "Task_X", "Again", "End")}<bpmn:sequenceFlow id="Back" sourceRef="Again" targetRef="Task_Y" /></bpmn:process>`,
      ),
    );
    expect(order).toEqual(["Start", "Task_Y", "Task_X", "Again", "End"]);
    expect(handovers).toEqual(["Task_X -> Task_Y (data:angebot)"]);
    expect(findings).toEqual(["C4V-PR-003 Task_Y"]);
  });

  test("parallel branches do not hand over to each other either", async () => {
    const { handovers, findings } = await analyseFiles(
      custom(
        [WRITE, READ],
        `<bpmn:process id="P"><bpmn:startEvent id="Start" />${tasks("Task_X", "Task_Y")}
        <bpmn:parallelGateway id="Fork" /><bpmn:parallelGateway id="Sync" />
        ${chain("Start", "Fork", "Task_X", "Sync")}${chain("Fork", "Task_Y", "Sync")}</bpmn:process>`,
      ),
    );
    expect(handovers).toEqual([]);
    expect(findings).toEqual(["C4V-PR-005 Task_Y"]);
  });

  test("an event sub-process gets its handovers from the flow around it", async () => {
    const { handovers } = await analyseFiles(
      custom(
        [WRITE, READ],
        `<bpmn:process id="P"><bpmn:startEvent id="Start" />${tasks("Task_X")}
        <bpmn:endEvent id="End" />${chain("Start", "Task_X", "End")}
        <bpmn:subProcess id="Fehler" triggeredByEvent="true">
          <bpmn:startEvent id="Fehler_Start" />${tasks("Task_Y")}${chain("Fehler_Start", "Task_Y")}
        </bpmn:subProcess></bpmn:process>`,
      ),
    );
    expect(handovers).toEqual(["Task_X -> Task_Y (data:angebot)"]);
  });

  test("a drawing without flows keeps the step-order findings", async () => {
    const { handovers } = await analyseFiles(
      custom(
        [WRITE, READ],
        `<bpmn:process id="P"><bpmn:startEvent id="Start" />${tasks("Task_X", "Task_Y")}</bpmn:process>`,
      ),
    );
    expect(handovers).toEqual(["Task_X -> Task_Y (data:angebot)"]);
  });

  /** Two pools: Task_X in Pool_A, Task_Y in Pool_B, joined by the given message flows. */
  const pools = (messageFlows: string) =>
    custom(
      [WRITE, READ],
      `<bpmn:collaboration id="C">
        <bpmn:participant id="Pool_A" processRef="PA" /><bpmn:participant id="Pool_B" processRef="PB" />
        ${messageFlows}
      </bpmn:collaboration>
      <bpmn:process id="PA"><bpmn:startEvent id="SA" />${tasks("Task_X")}${chain("SA", "Task_X")}</bpmn:process>
      <bpmn:process id="PB"><bpmn:startEvent id="SB" />${tasks("Task_Y")}${chain("SB", "Task_Y")}</bpmn:process>`,
    );

  test("across pools a message flow carries the handover", async () => {
    const { handovers, findings } = await analyseFiles(
      pools(`<bpmn:messageFlow id="M" sourceRef="Task_X" targetRef="SB" />`),
    );
    expect(handovers).toEqual(["Task_X -> Task_Y (data:angebot)"]);
    expect(findings).toEqual(["C4V-PR-003 Task_Y"]);
  });

  test("a message flow from or to a pool's border stands for every node of that pool", async () => {
    for (const flow of [
      `<bpmn:messageFlow id="M" sourceRef="Pool_A" targetRef="SB" />`,
      `<bpmn:messageFlow id="M" sourceRef="Task_X" targetRef="Pool_B" />`,
      `<bpmn:messageFlow id="M" sourceRef="Pool_A" targetRef="Pool_B" />`,
    ]) {
      const { handovers } = await analyseFiles(pools(flow));
      expect(handovers, flow).toEqual(["Task_X -> Task_Y (data:angebot)"]);
    }
  });

  test("without a message flow an earlier step in another pool no longer counts", async () => {
    // ADR-0030 has no cross-pool exception: only a message flow joins two pools.
    const { handovers, findings } = await analyseFiles(pools(""));
    expect(handovers).toEqual([]);
    expect(findings).toEqual(["C4V-PR-005 Task_Y"]);
  });

  /** As `pools`, but the reader Task_Y sits in the first pool (PA) and the writer in PB below. */
  const writerBelow = (messageFlows: string) =>
    custom(
      [WRITE, READ],
      `<bpmn:collaboration id="C">
        <bpmn:participant id="Pool_A" processRef="PA" /><bpmn:participant id="Pool_B" processRef="PB" />
        ${messageFlows}
      </bpmn:collaboration>
      <bpmn:process id="PA"><bpmn:startEvent id="SA" />${tasks("Task_Y")}${chain("SA", "Task_Y")}</bpmn:process>
      <bpmn:process id="PB"><bpmn:startEvent id="SB" />${tasks("Task_X")}${chain("SB", "Task_X")}</bpmn:process>`,
    );

  test("a writer in a pool drawn below the reader's counts along a message flow", async () => {
    for (const flow of [
      `<bpmn:messageFlow id="M" sourceRef="Task_X" targetRef="SA" />`,
      `<bpmn:messageFlow id="M" sourceRef="Task_X" targetRef="Task_Y" />`,
      `<bpmn:messageFlow id="M" sourceRef="Pool_B" targetRef="Pool_A" />`,
    ]) {
      const { order, handovers, findings } = await analyseFiles(writerBelow(flow));
      // The display order does not change: the reader's pool first, its writer after it.
      expect(order, flow).toEqual(["SA", "Task_Y", "SB", "Task_X"]);
      expect(handovers, flow).toEqual(["Task_X -> Task_Y (data:angebot)"]);
      expect(findings, flow).toEqual(["C4V-PR-003 Task_Y"]);
    }
  });

  test("a writer in a pool below does not count without a message flow to the reader", async () => {
    for (const flow of ["", `<bpmn:messageFlow id="M" sourceRef="Task_Y" targetRef="SB" />`]) {
      const { handovers, findings } = await analyseFiles(writerBelow(flow));
      expect(handovers, flow).toEqual([]);
      expect(findings, flow).toEqual(["C4V-PR-005 Task_Y"]);
    }
  });

  test("a black-box pool passes nothing on", async () => {
    const { handovers } = await analyseFiles(
      custom(
        [WRITE, READ],
        `<bpmn:collaboration id="C">
          <bpmn:participant id="Pool_A" processRef="PA" /><bpmn:participant id="Kunde" />
          <bpmn:participant id="Pool_B" processRef="PB" />
          <bpmn:messageFlow id="M1" sourceRef="Task_X" targetRef="Kunde" />
          <bpmn:messageFlow id="M2" sourceRef="Kunde" targetRef="SB" />
        </bpmn:collaboration>
        <bpmn:process id="PA"><bpmn:startEvent id="SA" />${tasks("Task_X")}${chain("SA", "Task_X")}</bpmn:process>
        <bpmn:process id="PB"><bpmn:startEvent id="SB" />${tasks("Task_Y")}${chain("SB", "Task_Y")}</bpmn:process>`,
      ),
    );
    expect(handovers).toEqual([]);
  });
});
