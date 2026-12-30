import type { FileSet } from "@c4visual/model";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledModel, connect, exampleContext } from "./helpers";

// Linked processes (spec 1.5, ADR-0048, #492): get_process_journey names the process a step
// calls, get_element on a process the steps that call it, and the descriptions name the limit.

/** Logistik's goods receipt calls Qualität's inspection; two more callers, one of them archived. */
function workspace(calls: string): FileSet {
  return new Map([
    ["c4visual.json", '{ "dslVersion": "0" }\n'],
    ["catalog/org.c4v", 'company muster "Muster GmbH" { }\n'],
    [
      "catalog/systems.c4v",
      'system wms "WMS" { owner logistik }\nsystem qms "QMS" { owner qualitaet }\n',
    ],
    ["catalog/data.c4v", 'transactionData pruefbefund "Prüfbefund" { origin qms }\n'],
    [
      "catalog/interfaces.c4v",
      'interface qms_wms qms -> wms "Befunde" { protocol rest carries pruefbefund }\n',
    ],
    [
      "catalog/value-streams.c4v",
      'valueStream auftrag "Auftrag" { stage beschaffung "Beschaffung" }\n',
    ],
    [
      "departments/logistik/logistik.c4v",
      `department logistik "Logistik" {
  uses wms
  role lager "Lager" { }
  process wareneingang "Wareneingang" {
    stage auftrag.beschaffung
    step annehmen "Lieferung annehmen" { system wms role lager }
    step pruefen "Ware prüfen lassen" { system wms reads pruefbefund via qms_wms role lager ${calls} }
  }
  process ruecksendung "Rücksendung" {
    stage auftrag.beschaffung
    bpmn "processes/ruecksendung.bpmn"
    step Task_Pruefen { system wms calls ware_pruefen }
  }
  process alt "Wareneingang alt" {
    properties { lifecycle "end_of_life" }
    step pruefen "Prüfen lassen" { system wms calls ware_pruefen }
  }
}
`,
    ],
    [
      "departments/logistik/processes/ruecksendung.bpmn",
      `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
  <bpmn:process id="P">
    <bpmn:startEvent id="S" />
    <bpmn:task id="Task_Pruefen" name="Rückware prüfen" />
    <bpmn:sequenceFlow id="F" sourceRef="S" targetRef="Task_Pruefen" />
  </bpmn:process>
</bpmn:definitions>
`,
    ],
    [
      "departments/qualitaet/qualitaet.c4v",
      `department qualitaet "Qualität" {
  uses qms
  process ware_pruefen "Ware prüfen" {
    step befund "Befund erfassen" { system qms writes pruefbefund }
  }
}
`,
    ],
  ]);
}

const LINKED = workspace("calls ware_pruefen");
const UNLINKED = workspace("");
const DANGLING = workspace("calls gibt_es_nicht");

beforeAll(async () => {
  const [linked] = await Promise.all([LINKED, UNLINKED, DANGLING].map(compiledModel));
  // The fixture is sound: it compiles without an error.
  expect(linked?.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
});

const session = await connect(exampleContext({ model: LINKED }));
const unlinked = await connect(exampleContext({ model: UNLINKED }));
afterAll(() => Promise.all([session.close(), unlinked.close()]));

describe("get_process_journey: the called process of a step", () => {
  test("its key and department per step, its name in names; the data flows stay the same", async () => {
    const { json, isError, text } = await session.call("get_process_journey", {
      process: "wareneingang",
    });
    expect(isError, text).toBe(false);
    expect(json.steps[0]).not.toHaveProperty("calls");
    expect(json.steps[1]).toEqual({
      n: 2,
      id: "pruefen",
      name: "Ware prüfen lassen",
      system: "element:wms",
      performer: "role:logistik.lager",
      reads: ["data:pruefbefund"],
      via: ["interface:qms_wms"],
      calls: { process: "process:ware_pruefen", department: "org:qualitaet" },
    });
    expect(json.names).toMatchObject({
      "process:ware_pruefen": "Ware prüfen",
      "org:qualitaet": "Qualität",
    });

    // Additive: without the link the answer differs in this one field only.
    const { json: before } = await unlinked.call("get_process_journey", {
      process: "wareneingang",
    });
    expect(before.steps[1]).not.toHaveProperty("calls");
    for (const field of ["systems", "interfaces", "flows", "process", "ref"]) {
      expect(json[field], field).toEqual(before[field]);
    }
  });

  test("a step of a process with a BPMN file", async () => {
    const { json } = await session.call("get_process_journey", { process: "ruecksendung" });
    expect(json.process.order).toBe("bpmn");
    expect(json.steps).toEqual([
      {
        n: 1,
        id: "Task_Pruefen",
        name: "Rückware prüfen",
        system: "element:wms",
        calls: { process: "process:ware_pruefen", department: "org:qualitaet" },
      },
    ]);
  });

  test("a call that names no process keeps the key, without a department or a name", async () => {
    const dangling = await connect(exampleContext({ model: DANGLING }));
    const outcome = await dangling.call("get_process_journey", { process: "wareneingang" });
    await dangling.close();
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json.steps[1].calls).toEqual({ process: "process:gibt_es_nicht" });
    expect(outcome.json.names).not.toHaveProperty("process:gibt_es_nicht");
  });
});

describe("get_element: the steps that call a process", () => {
  test("every step of another, active process, with the process names; no usedBy", async () => {
    const { json, isError, text } = await session.call("get_element", { key: "ware_pruefen" });
    expect(isError, text).toBe(false);
    // The archived process „Wareneingang alt“ calls it too and is left out.
    expect(json.steps).toEqual([
      { process: "process:ruecksendung", step: "Task_Pruefen", uses: ["calls"] },
      { process: "process:wareneingang", step: "pruefen", uses: ["calls"] },
    ]);
    expect(json.names).toMatchObject({
      "process:ruecksendung": "Rücksendung",
      "process:wareneingang": "Wareneingang",
    });
    expect(json).not.toHaveProperty("usedBy");
    // A call makes neither process the other's follow-up, predecessor or hint.
    expect(json.handOffs).toEqual({ stages: [], followUps: [], predecessors: [], hints: [] });
  });

  test("the calling process: its own step names the call, and nobody calls it", async () => {
    const { json } = await session.call("get_element", { key: "process:wareneingang" });
    expect(json.element.steps).toContainEqual(
      expect.objectContaining({ id: "pruefen", calls: "process:ware_pruefen" }),
    );
    expect(json.names).toMatchObject({ "process:ware_pruefen": "Ware prüfen" });
    expect(json).not.toHaveProperty("steps");
  });

  test("a system still names an archived process, and says that it is archived (#784)", async () => {
    const { json } = await session.call("get_element", { key: "wms" });
    expect(json.usedBy).toEqual([
      "org:logistik",
      "process:alt",
      "process:ruecksendung",
      "process:wareneingang",
    ]);
    expect(json.archivedProcesses).toEqual(["process:alt"]);
    const other = await session.call("get_element", { key: "qms" });
    expect(other.json).not.toHaveProperty("archivedProcesses");
  });

  test("a system's steps and usedBy do not change with the call", async () => {
    for (const key of ["element:wms", "element:qms"]) {
      const { json } = await session.call("get_element", { key });
      const { json: before } = await unlinked.call("get_element", { key });
      expect(json.usedBy, key).toEqual(before.usedBy);
      expect(json.steps, key).toEqual(before.steps);
    }
  });
});

describe("get_process_map: a called process without a stage", () => {
  test("stays under unplaced, also when the call keeps C4V-VS-006 silent", async () => {
    const { json } = await session.call("get_process_map");
    expect(json.unplaced).toEqual(["process:ware_pruefen"]);
    const findings = await session.call("list_diagnostics", { code: ["C4V-VS-006"] });
    expect(findings.json.items).toEqual([]);
  });
});

describe("the descriptions", () => {
  test("say what a call is, that its data is not checked, and what usedBy means", async () => {
    const { tools } = await session.client.listTools();
    const tool = (name: string) => tools.find((listed) => listed.name === name);
    for (const name of ["get_process_journey", "get_element"]) {
      expect(tool(name)?.description, name).toContain(
        "data is not checked against the called process",
      );
    }
    const element = tool("get_element")?.description;
    expect(element).toContain('uses ["calls"]');
    expect(element).toContain("(only for a system; who calls a process is in steps)");
    // A call answers a hint and silences C4V-VS-006 (#487), so the map's texts name it.
    const map = JSON.stringify(tool("get_process_map"));
    expect(map).toContain("without a call between the two");
    expect(map).toContain("because a step of a placed process calls them");
    for (const name of ["get_process_journey", "get_element"]) {
      expect(JSON.stringify(tool(name)?.outputSchema), name).toContain(
        "with no step of one calling the other",
      );
    }
    expect(tool("get_value_stream_maturity")?.description).toContain(
      "one without a stage that a placed process calls is not counted",
    );
  });
});
