import { compile } from "@c4visual/engine";
import { compareDiagnostics, type Process, processJourney } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { fileSet, reordered, summary } from "./helpers";

// The orchestration of architecture overview §4 on small workspaces: one shared Langium
// workspace, every stage's findings in one sorted list, and the BPMN step order handed to the
// process rules.

const CATALOG = {
  "catalog/org.c4v": `company muster "Muster GmbH" { }`,
  "catalog/systems.c4v": [
    `system crm "CRM" { owner vertrieb }`,
    `system erp "ERP" { owner vertrieb }`,
  ].join("\n"),
  "catalog/data.c4v": `transactionData angebot "Angebot" { origin crm }`,
};

/** Written in the "wrong" order: the BPMN file says Task_A (writes) runs before Task_B (reads). */
const VERTRIEB = [
  `department vertrieb "Vertrieb" {`,
  `  role innendienst "Innendienst" { uses crm, erp }`,
  `  role leitung "Leitung" { uses crm }`,
  `  process o2c "Order-to-Cash" {`,
  `    bpmn "processes/o2c.bpmn"`,
  `    lane Lane_Leitung { role leitung }`,
  `    lane Pool_O2C { role innendienst }`,
  `    step Task_B { system erp reads angebot }`,
  `    step Task_A { system crm writes angebot }`,
  `  }`,
  `}`,
].join("\n");

/**
 * A pool with nested lanes: Lane_Vertrieb holds Lane_Leitung (mapped) and Lane_Team (not mapped,
 * nor is its parent), so Task_A in Lane_Team falls back to the pool.
 */
const O2C_BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
  <bpmn:collaboration id="C">
    <bpmn:participant id="Pool_O2C" processRef="P" />
  </bpmn:collaboration>
  <bpmn:process id="P">
    <bpmn:laneSet id="LS">
      <bpmn:lane id="Lane_Vertrieb">
        <bpmn:childLaneSet id="LS2">
          <bpmn:lane id="Lane_Team">
            <bpmn:flowNodeRef>Start</bpmn:flowNodeRef>
            <bpmn:flowNodeRef>Task_A</bpmn:flowNodeRef>
          </bpmn:lane>
          <bpmn:lane id="Lane_Leitung">
            <bpmn:flowNodeRef>Task_B</bpmn:flowNodeRef>
          </bpmn:lane>
        </bpmn:childLaneSet>
      </bpmn:lane>
    </bpmn:laneSet>
    <bpmn:startEvent id="Start" />
    <bpmn:userTask id="Task_A" />
    <bpmn:userTask id="Task_B" />
    <bpmn:endEvent id="End" />
    <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Task_A" />
    <bpmn:sequenceFlow id="F2" sourceRef="Task_A" targetRef="Task_B" />
    <bpmn:sequenceFlow id="F3" sourceRef="Task_B" targetRef="End" />
  </bpmn:process>
</bpmn:definitions>`;

const WORKSPACE = fileSet({
  ...CATALOG,
  "departments/vertrieb/vertrieb.c4v": VERTRIEB,
  "departments/vertrieb/processes/o2c.bpmn": O2C_BPMN,
});

describe("one shared Langium workspace", () => {
  test("references resolve across files and folders", async () => {
    const result = await compile(WORKSPACE);
    const process = result.model.elements["process:o2c"] as Process;
    expect(process.steps.map((step) => [step.id, step.system, step.reads, step.writes])).toEqual([
      ["Task_B", "element:erp", ["data:angebot"], []],
      ["Task_A", "element:crm", [], ["data:angebot"]],
    ]);
    expect(result.model.elements["element:crm"]).toMatchObject({ owner: "org:vertrieb" });
    expect(result.stats.elements).toBe(Object.keys(result.model.elements).length);
  });

  test("a reference to a file that is not part of the workspace does not resolve", async () => {
    const result = await compile(
      fileSet({
        ...CATALOG,
        "notes/more-systems.c4v": `system mes "MES" { owner vertrieb }`,
        "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" { uses crm, erp, mes }`,
      }),
    );
    expect(summary(result.diagnostics)).toEqual([
      "error C4V-REF-001 org:vertrieb @departments/vertrieb/vertrieb.c4v:0:48-0:51",
      "warning C4V-FILE-006 - @notes/more-systems.c4v:0:0-0:0",
    ]);
    expect(result.diagnostics[0]?.params).toEqual({ reference: "mes" });
  });
});

describe("BPMN step order", () => {
  test("the process rules follow the BPMN order, not the written one", async () => {
    const result = await compile(WORKSPACE);
    // Task_A writes `angebot` on the CRM before Task_B reads it on the ERP: a Medienbruch. In the
    // written order Task_B would read it first, which is C4V-PR-005 instead.
    expect(result.diagnostics.map((d) => [d.code, d.params])).toEqual([
      [
        "C4V-PR-003",
        {
          process: "process:o2c",
          data: "data:angebot",
          fromStep: "Task_A",
          fromSystem: "element:crm",
          toStep: "Task_B",
          toSystem: "element:erp",
        },
      ],
    ]);
  });

  test("lanes: the closest mapped lane, then the pool; otherwise the innermost lane", async () => {
    const result = await compile(WORKSPACE);
    expect(result.stepSequences).toEqual({
      "process:o2c": {
        order: ["Start", "Task_A", "Task_B", "End"],
        lanes: { End: "Pool_O2C", Start: "Pool_O2C", Task_A: "Pool_O2C", Task_B: "Lane_Leitung" },
        flow: {
          successors: { Start: ["Task_A"], Task_A: ["Task_B"], Task_B: ["End"] },
          pools: { End: "P", Start: "P", Task_A: "P", Task_B: "P" },
          unreached: [],
        },
      },
    });
    const process = result.model.elements["process:o2c"] as Process;
    const journey = processJourney(result.model, process, result.stepSequences["process:o2c"]);
    expect(journey.steps.map((step) => [step.id, step.performer])).toEqual([
      ["Task_A", "role:vertrieb.innendienst"],
      ["Task_B", "role:vertrieb.leitung"],
    ]);
  });

  test("without a mapped lane or pool, a node keeps its innermost lane", async () => {
    const result = await compile(
      fileSet({
        ...CATALOG,
        "departments/vertrieb/vertrieb.c4v": VERTRIEB.replace(
          "    lane Pool_O2C { role innendienst }\n",
          "",
        ),
        "departments/vertrieb/processes/o2c.bpmn": O2C_BPMN,
      }),
    );
    expect(result.stepSequences["process:o2c"]?.lanes).toEqual({
      End: "Pool_O2C",
      Start: "Lane_Team",
      Task_A: "Lane_Team",
      Task_B: "Lane_Leitung",
    });
  });

  test("coverage per process with a parsed BPMN file", async () => {
    const result = await compile(WORKSPACE);
    expect(result.bpmnCoverage).toEqual([
      { process: "process:o2c", total: 2, mapped: ["Task_A", "Task_B"], unmapped: [] },
    ]);
  });

  test("an unreadable BPMN file gives no order: the rules use the written order", async () => {
    const result = await compile(
      fileSet({
        ...CATALOG,
        "departments/vertrieb/vertrieb.c4v": VERTRIEB,
        "departments/vertrieb/processes/o2c.bpmn": "<bpmn:definitions",
      }),
    );
    expect(result.stepSequences).toEqual({});
    expect(result.bpmnCoverage).toEqual([]);
    expect(result.diagnostics.map((d) => d.code)).toEqual(["C4V-PR-007", "C4V-PR-005"]);
  });
});

describe("an unreadable BPMN file (C4V-PR-007)", () => {
  /**
   * A broken export of each kind, with the `reason` it gets: cut off, with a DOCTYPE, and
   * XML that is not BPMN 2.0.
   */
  const UNREADABLE: ReadonlyArray<readonly [string, string]> = [
    ["invalid", O2C_BPMN.slice(0, O2C_BPMN.indexOf("</bpmn:process>"))],
    ["doctype", O2C_BPMN.replace("?>\n", "?>\n<!DOCTYPE bpmn:definitions>\n")],
    ["notBpmn", `<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" />`],
  ];

  test.each(UNREADABLE)(
    "is an error at the process id (reason %s), nothing else comes from it",
    async (reason, xml) => {
      const result = await compile(
        fileSet({
          ...CATALOG,
          "departments/vertrieb/vertrieb.c4v": VERTRIEB,
          "departments/vertrieb/processes/o2c.bpmn": xml,
        }),
      );
      // No PR-002 for the lanes and steps it cannot check, no PR-004, no coverage and no order.
      expect(summary(result.diagnostics)).toEqual([
        "error C4V-PR-007 process:o2c @departments/vertrieb/vertrieb.c4v:3:10-3:13",
        "warning C4V-PR-005 process:o2c @departments/vertrieb/vertrieb.c4v:7:9-7:15",
      ]);
      expect(result.diagnostics[0]?.params).toEqual({
        process: "process:o2c",
        file: "departments/vertrieb/processes/o2c.bpmn",
        reason,
      });
      expect(result.stats.diagnostics).toEqual({ error: 1, warning: 1, info: 0 });
      expect(result.stepSequences).toEqual({});
      expect(result.bpmnCoverage).toEqual([]);
    },
  );
});

describe("diagnostics of every stage, in one sorted list", () => {
  const files = fileSet({
    "catalog/org.c4v": `company muster "Muster GmbH" { }`,
    // merge: the second `erp` in path order is a duplicate (ID-001); dsl: syntax error (SYN-001)
    "catalog/systems.c4v": `system erp "ERP" { }\nsystem {`,
    // rules: a system without owner (SYS-001)
    "catalog/more.c4v": `system erp "ERP 2" { owner vertrieb }\nsystem mes "MES" { }`,
    // bpmn: missing file (PR-001)
    "departments/vertrieb/vertrieb.c4v": [
      `department vertrieb "Vertrieb" {`,
      `  uses erp, mes`,
      `  process o2c "Order-to-Cash" { bpmn "o2c.bpmn" }`,
      `}`,
    ].join("\n"),
  });

  test("dsl, merge, BPMN links and rules all report", async () => {
    const result = await compile(files);
    expect(summary(result.diagnostics)).toEqual([
      "warning C4V-SYS-001 element:mes @catalog/more.c4v:1:7-1:10",
      "error C4V-ID-001 element:erp @catalog/systems.c4v:0:7-0:10",
      "error C4V-SYN-001 - @catalog/systems.c4v:1:7-1:8",
      "error C4V-PR-001 process:o2c @departments/vertrieb/vertrieb.c4v:2:10-2:13",
    ]);
  });

  test("sorted with compareDiagnostics and counted per severity", async () => {
    const result = await compile(files);
    expect([...result.diagnostics].sort(compareDiagnostics)).toEqual(result.diagnostics);
    expect(result.stats.diagnostics).toEqual({ error: 3, warning: 1, info: 0 });
  });

  test("independent of the order of the files", async () => {
    expect(await compile(reordered(files))).toStrictEqual(await compile(files));
  });

  test("concurrent compiles do not see each other", async () => {
    const [a, b, c] = await Promise.all([compile(files), compile(WORKSPACE), compile(files)]);
    expect(a).toStrictEqual(c);
    expect(b).toStrictEqual(await compile(WORKSPACE));
  });
});
