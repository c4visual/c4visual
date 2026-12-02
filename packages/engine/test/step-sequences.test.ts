import { compile } from "@c4visual/engine";
import { describe, expect, test } from "vitest";
import { fileSet, summary } from "./helpers";

// The BPMN step sequences of the compile (`stepSequencesOf`): order and flow graph once per file,
// lanes per process.

const CATALOG = {
  "catalog/org.c4v": `company muster "Muster GmbH" { }`,
  "catalog/systems.c4v": `system erp "ERP" { owner vertrieb }`,
};

/** A pool with a lane around a sub-process that has two lanes of its own. */
const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
  <bpmn:collaboration id="C"><bpmn:participant id="Pool" processRef="P" /></bpmn:collaboration>
  <bpmn:process id="P">
    <bpmn:laneSet id="LS">
      <bpmn:lane id="Lane_Vertrieb">
        <bpmn:flowNodeRef>Start</bpmn:flowNodeRef><bpmn:flowNodeRef>Sub</bpmn:flowNodeRef>
        <bpmn:flowNodeRef>End</bpmn:flowNodeRef>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="Start" />
    <bpmn:subProcess id="Sub">
      <bpmn:laneSet id="LS_Sub">
        <bpmn:lane id="Lane_Pruefung"><bpmn:flowNodeRef>Check</bpmn:flowNodeRef></bpmn:lane>
        <bpmn:lane id="Lane_Freigabe"><bpmn:flowNodeRef>Approve</bpmn:flowNodeRef></bpmn:lane>
      </bpmn:laneSet>
      <bpmn:task id="Check" /><bpmn:task id="Approve" />
      <bpmn:sequenceFlow id="F2" sourceRef="Check" targetRef="Approve" />
    </bpmn:subProcess>
    <bpmn:endEvent id="End" />
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Sub" />
    <bpmn:sequenceFlow id="F3" sourceRef="Sub" targetRef="End" />
  </bpmn:process>
</bpmn:definitions>`;

function department(process: string, lanes: readonly string[]): string {
  return [
    `  role pruefer "Prüfer" { uses erp }`,
    `  role freigabe "Freigabe" { uses erp }`,
    `  process ${process} "Prozess ${process}" {`,
    `    bpmn "processes/p.bpmn"`,
    ...lanes,
    `    step Check { system erp }`,
    `    step Approve { system erp }`,
    `  }`,
  ].join("\n");
}

describe("step sequences", () => {
  test("a lane of a sub-process maps its steps' performer (no C4V-PR-002)", async () => {
    const result = await compile(
      fileSet({
        ...CATALOG,
        "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {\n${department("a", [
          `    lane Lane_Pruefung { role pruefer }`,
          `    lane Lane_Vertrieb { role freigabe }`,
        ])}\n}`,
        "departments/vertrieb/processes/p.bpmn": BPMN,
      }),
    );
    expect(summary(result.diagnostics).filter((line) => line.startsWith("error"))).toEqual([]);
    // Check's own lane is mapped; Approve's is not, so its sub-process's lane around it is.
    expect(result.stepSequences["process:a"]?.lanes).toMatchObject({
      Approve: "Lane_Vertrieb",
      Check: "Lane_Pruefung",
    });
  });

  test("processes naming one file share its order and flow graph", async () => {
    const result = await compile(
      fileSet({
        ...CATALOG,
        "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {\n${department("a", [])}\n${department("b", [])}\n}`,
        "departments/vertrieb/processes/p.bpmn": BPMN,
      }),
    );
    const a = result.stepSequences["process:a"];
    const b = result.stepSequences["process:b"];
    expect(a?.order).toEqual(["Start", "Sub", "Check", "Approve", "End"]);
    expect(b?.order).toBe(a?.order);
    expect(b?.flow).toBe(a?.flow);
  });
});
