import { unknownLinkIds } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { O2C_STEPS, parseFixture, process } from "./helpers";

const FILE = "departments/vertrieb/processes/order-to-cash.bpmn";

describe("unknownLinkIds", () => {
  test("is empty when every step and lane exists", async () => {
    const p = process("o2c", {
      bpmnFile: FILE,
      lanes: ["Lane_Innendienst", "Lane_Versand"],
      steps: [...O2C_STEPS],
    });
    expect(unknownLinkIds(p, await parseFixture("order-to-cash.bpmn"))).toEqual({
      steps: [],
      lanes: [],
    });
  });

  test("returns the missing step and lane ids sorted and once each", async () => {
    const p = process("o2c", {
      bpmnFile: FILE,
      lanes: ["Lane_Weg", "Lane_Innendienst", "Lane_Alt", "Lane_Weg"],
      steps: ["Task_Zz", "Task_Angebot", "Task_Aa", "Task_Zz", "Task_B"],
    });
    expect(unknownLinkIds(p, await parseFixture("order-to-cash.bpmn"))).toEqual({
      steps: ["Task_Aa", "Task_B", "Task_Zz"],
      lanes: ["Lane_Alt", "Lane_Weg"],
    });
  });

  test("sorts in code-unit order, not by locale", async () => {
    const p = process("o2c", { bpmnFile: FILE, steps: ["b", "a", "B", "Ä"] });
    expect(unknownLinkIds(p, await parseFixture("order-to-cash.bpmn")).steps).toEqual([
      "B",
      "a",
      "b",
      "Ä",
    ]);
  });

  test("a step may be any flow node; a lane may be a lane or a pool", async () => {
    const document = await parseFixture("collaboration-pools.bpmn");
    const nodes = document.flowNodes.map((node) => node.id);
    const lanes = [
      ...document.lanes.map((lane) => lane.id),
      ...document.participants.map((pool) => pool.id),
    ];
    expect(nodes.length).toBeGreaterThan(0);
    expect(lanes).toContain("Participant_Kunde");
    const p = process("bestellung", { bpmnFile: FILE, steps: nodes, lanes });
    expect(unknownLinkIds(p, document)).toEqual({ steps: [], lanes: [] });
  });

  test("a step must be a flow node: lane, pool and flow ids are unknown steps", async () => {
    const p = process("o2c", {
      bpmnFile: FILE,
      lanes: ["Task_Angebot", "Flow_1"],
      steps: ["Lane_Versand", "Participant_O2C", "Flow_1"],
    });
    expect(unknownLinkIds(p, await parseFixture("order-to-cash.bpmn"))).toEqual({
      steps: ["Flow_1", "Lane_Versand", "Participant_O2C"],
      lanes: ["Flow_1", "Task_Angebot"],
    });
  });

  test("accepts GUID ids of a file without DI", async () => {
    const document = await parseFixture("no-di.bpmn");
    const [first] = document.flowNodes;
    const p = process("wareneingang", {
      department: "lager",
      bpmnFile: "departments/lager/processes/wareneingang.bpmn",
      steps: [first?.id ?? "", "Id_00000000-0000-4000-8000-000000000000"],
    });
    expect(unknownLinkIds(p, document)).toEqual({
      steps: ["Id_00000000-0000-4000-8000-000000000000"],
      lanes: [],
    });
  });
});
