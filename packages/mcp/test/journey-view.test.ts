import { deriveView } from "@c4visual/views";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, connect } from "./helpers";

// The example is compiled once for the file before the first test: on a loaded CI
// runner the first case would otherwise pay for it, and no test gets a higher timeout.
beforeAll(async () => {
  await compiledExample();
});

// The views' journey graph on the compiled example: the views tests use a hand-built
// mirror of the example (packages/views/test/example.ts), so this is the end-to-end check that
// deriveView lists the step names the engine takes from order-to-cash.bpmn, and that the canvas
// and get_process_journey show the same steps.

const session = await connect();
afterAll(() => session.close());

/** The names of the o2c flow nodes in order-to-cash.bpmn, in sequence-flow order. */
const O2C_STEPS = [
  ["Task_Angebot", "Angebot erstellen"],
  ["Task_Auftrag", "Auftrag erfassen"],
  ["Task_Auftragsbestaetigung", "Auftragsbestätigung senden"],
  ["Task_Kommissionieren", "Kommissionieren"],
  ["Task_Versand", "Versand an Spediteur übergeben"],
  ["Task_Rechnung", "Rechnung stellen"],
];

async function o2cJourney() {
  const result = await compiledExample();
  const graph = deriveView(
    result.model,
    { type: "processJourney", focus: "process:o2c", audience: "keyUser", filters: {}, ref: "main" },
    result.diagnostics,
    { stepSequences: result.stepSequences },
  );
  return graph.journey;
}

describe("the o2c journey view of the compiled example", () => {
  test("deriveView lists the steps in BPMN order with the names of their flow nodes", async () => {
    const journey = await o2cJourney();
    expect(journey?.steps.map((step) => [step.number, step.id, step.name])).toEqual(
      O2C_STEPS.map(([id, name], index) => [index + 1, id, name]),
    );
  });

  test("the view and get_process_journey show the same steps", async () => {
    const journey = await o2cJourney();
    const { json } = await session.call("get_process_journey", { process: "process:o2c" });
    const steps = json.steps as readonly { n: number; id: string; name: string }[];
    expect(journey?.steps.map((step) => [step.number, step.id, step.name])).toEqual(
      steps.map((step) => [step.n, step.id, step.name]),
    );
  });
});
