import { parseBpmn, processCoverage } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { bpmnXml, documentOf, O2C_STEPS, parseFixture, process } from "./helpers";

describe("processCoverage", () => {
  test("the example's order-to-cash is fully mapped", async () => {
    const document = await parseFixture("order-to-cash.bpmn");
    const o2c = process("o2c", { steps: [...O2C_STEPS] });
    expect(processCoverage(o2c, document)).toEqual({
      process: "process:o2c",
      total: 6,
      mapped: [...O2C_STEPS],
      unmapped: [],
    });
  });

  test("lists unmapped tasks in step order; events and gateways do not count", async () => {
    const document = await parseFixture("order-to-cash.bpmn");
    const o2c = process("o2c", {
      steps: ["Task_Rechnung", "StartEvent_Anfrage", "Task_Angebot", "Unknown_Id"],
    });
    expect(processCoverage(o2c, document)).toEqual({
      process: "process:o2c",
      total: 6,
      mapped: ["Task_Angebot", "Task_Rechnung"],
      unmapped: [
        "Task_Auftrag",
        "Task_Auftragsbestaetigung",
        "Task_Kommissionieren",
        "Task_Versand",
      ],
    });
  });

  test("counts tasks of every pool and inside sub-processes, not expanded sub-processes", async () => {
    const document = await parseFixture("collaboration-pools.bpmn");
    const coverage = processCoverage(process("bestellung", { steps: ["Task_Auftrag"] }), document);
    expect(coverage).toEqual({
      process: "process:bestellung",
      total: 5,
      mapped: ["Task_Auftrag"],
      unmapped: ["SubProcess_Bonitaet", "Task_Entnehmen", "Task_Verpacken", "Task_Versenden"],
    });
  });

  test("counts a call activity like any task, whatever it calls", async () => {
    const document = documentOf(
      await parseBpmn(
        bpmnXml(
          '<bpmn:callActivity id="Call_1" calledElement="Process_Pruefung" /><bpmn:callActivity id="Call_2" />',
        ),
      ),
    );
    expect(processCoverage(process("wareneingang", { steps: ["Call_2"] }), document)).toEqual({
      process: "process:wareneingang",
      total: 2,
      mapped: ["Call_2"],
      unmapped: ["Call_1"],
    });
  });

  test("a file without tasks is fully covered", async () => {
    const document = await parseFixture("order-to-cash.bpmn");
    const eventsOnly = {
      ...document,
      flowNodes: document.flowNodes.filter((node) => !node.task),
    };
    expect(processCoverage(process("o2c"), eventsOnly)).toEqual({
      process: "process:o2c",
      total: 0,
      mapped: [],
      unmapped: [],
    });
  });
});
