import { type CompileResult, compile } from "@c4visual/engine";
import { type Process, processJourney, sequenceOf } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { fileSet, reordered } from "./helpers";

// Steps of a BPMN process take the names of their flow nodes when the DSL gives none (spec §13:
// "names come from the BPMN file"), so views show them without loading the BPMN file.

const CATALOG = {
  "catalog/org.c4v": `company muster "Muster GmbH" { }`,
  "catalog/systems.c4v": `system crm "CRM" { owner vertrieb }`,
};

/** Flow nodes with and without names; the labels carry modeler line breaks. */
const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
  <bpmn:process id="P">
    <bpmn:startEvent id="Start" name="Anfrage&#10;eingegangen" />
    <bpmn:userTask id="Task_A" name="Angebot&#10;  erstellen" />
    <bpmn:userTask id="Task_B" name="Auftrag erfassen" />
    <bpmn:userTask id="Task_C" name="Rechnung stellen" />
    <bpmn:userTask id="Task_D" />
    <bpmn:exclusiveGateway id="Gateway" name="   " />
    <bpmn:endEvent id="End" name="Erledigt" />
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Task_A" />
    <bpmn:sequenceFlow id="F2" sourceRef="Task_A" targetRef="Task_B" />
    <bpmn:sequenceFlow id="F3" sourceRef="Task_B" targetRef="Task_C" />
    <bpmn:sequenceFlow id="F4" sourceRef="Task_C" targetRef="Task_D" />
    <bpmn:sequenceFlow id="F5" sourceRef="Task_D" targetRef="Gateway" />
    <bpmn:sequenceFlow id="F6" sourceRef="Gateway" targetRef="End" />
  </bpmn:process>
</bpmn:definitions>`;

function vertrieb(steps: readonly string[], bpmn = `bpmn "o2c.bpmn"`): string {
  return [
    `department vertrieb "Vertrieb" {`,
    `  uses crm`,
    `  process o2c "Order-to-Cash" {`,
    `    ${bpmn}`,
    ...steps.map((step) => `    ${step}`),
    `  }`,
    `}`,
  ].join("\n");
}

function workspace(steps: readonly string[], bpmn: string | null = BPMN) {
  return fileSet({
    ...CATALOG,
    "departments/vertrieb/vertrieb.c4v": vertrieb(steps),
    ...(bpmn === null ? {} : { "departments/vertrieb/o2c.bpmn": bpmn }),
  });
}

function stepsOf(result: CompileResult): readonly [string, string | undefined][] {
  const process = result.model.elements["process:o2c"] as Process;
  return process.steps.map((step) => [step.id, step.name]);
}

describe("BPMN step names", () => {
  test("a step without a DSL name gets the name of its flow node, whitespace collapsed", async () => {
    const result = await compile(workspace([`step Task_A { system crm }`, `step Task_B { }`]));
    expect(stepsOf(result)).toEqual([
      ["Task_A", "Angebot erstellen"],
      ["Task_B", "Auftrag erfassen"],
    ]);
  });

  test("the DSL name wins over the BPMN name", async () => {
    const result = await compile(workspace([`step Task_A "Angebot kalkulieren" { system crm }`]));
    expect(stepsOf(result)).toEqual([["Task_A", "Angebot kalkulieren"]]);
  });

  test("a blank DSL name counts as none", async () => {
    const result = await compile(workspace([`step Task_A "  " { system crm }`]));
    expect(stepsOf(result)).toEqual([["Task_A", "Angebot erstellen"]]);
  });

  test("steps on events and gateways get their names too, unnamed flow nodes give none", async () => {
    const result = await compile(
      workspace([`step Start { }`, `step Task_D { }`, `step Gateway { }`, `step End { }`]),
    );
    expect(stepsOf(result)).toEqual([
      ["Start", "Anfrage eingegangen"],
      ["Task_D", undefined],
      ["Gateway", undefined],
      ["End", "Erledigt"],
    ]);
  });

  test("a step that is no flow node (C4V-PR-002) keeps no name", async () => {
    const result = await compile(workspace([`step Task_A { }`, `step Task_X { }`]));
    expect(stepsOf(result)).toEqual([
      ["Task_A", "Angebot erstellen"],
      ["Task_X", undefined],
    ]);
    expect(result.diagnostics.map((d) => [d.code, d.params.bpmnId])).toContainEqual([
      "C4V-PR-002",
      "Task_X",
    ]);
  });

  test("a missing or unreadable BPMN file leaves the steps as written", async () => {
    const steps = [`step Task_A "Angebot" { }`, `step Task_B { }`];
    for (const bpmn of [null, "<bpmn:definitions"]) {
      const result = await compile(workspace(steps, bpmn));
      expect(stepsOf(result)).toEqual([
        ["Task_A", "Angebot"],
        ["Task_B", undefined],
      ]);
    }
  });

  test("processes without BPMN are untouched: their steps still need a DSL name", async () => {
    const result = await compile(
      fileSet({
        ...CATALOG,
        "departments/vertrieb/vertrieb.c4v": vertrieb(
          [`step Task_A { system crm }`, `step angebot "Angebot erstellen" { system crm }`],
          `category core`,
        ),
        "departments/vertrieb/o2c.bpmn": BPMN,
      }),
    );
    expect(stepsOf(result)).toEqual([
      ["Task_A", undefined],
      ["angebot", "Angebot erstellen"],
    ]);
    // (Task_A is no lower_snake_case DSL identifier either: C4V-ID-002; and no process names the
    // BPMN file now: C4V-PR-008.)
    const processFindings = result.diagnostics.filter((d) => d.code.startsWith("C4V-PR-"));
    expect(processFindings.map((d) => [d.code, d.params.step])).toEqual([
      ["C4V-PR-008", undefined],
      ["C4V-PR-006", "Task_A"],
    ]);
  });

  test("the name sits next to the id, as the DSL builder writes it", async () => {
    const result = await compile(workspace([`step Task_A { system crm manual }`]));
    const process = result.model.elements["process:o2c"] as Process;
    expect(Object.keys(process.steps[0] ?? {}).slice(0, 3)).toEqual(["id", "name", "system"]);
  });

  test("the journey lists the steps with their names, in BPMN order", async () => {
    const result = await compile(
      workspace([`step Task_C { }`, `step Task_A "Angebot kalkulieren" { }`, `step Task_B { }`]),
    );
    const process = result.model.elements["process:o2c"] as Process;
    const journey = processJourney(result.model, process, sequenceOf(result, process.key));
    expect(journey.steps.map((step) => [step.id, step.name])).toEqual([
      ["Task_A", "Angebot kalkulieren"],
      ["Task_B", "Auftrag erfassen"],
      ["Task_C", "Rechnung stellen"],
    ]);
  });

  test("deterministic: the same names whatever the order of the files", async () => {
    const files = workspace([`step Task_A { }`, `step Task_B { }`]);
    expect(await compile(reordered(files))).toStrictEqual(await compile(files));
  });
});
