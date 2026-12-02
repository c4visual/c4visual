import { type BpmnParseResult, parseBpmn } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { pr002 } from "../../src/rules/pr-002";
import { bpmnXml, fixture, process } from "../helpers";

const FILE = "departments/vertrieb/processes/order-to-cash.bpmn";

async function o2c(): Promise<BpmnParseResult> {
  return parseBpmn(fixture("order-to-cash.bpmn"));
}

describe("C4V-PR-002: step or lane id not in the BPMN file", () => {
  test("reports unknown step and lane ids at their declaration, sorted by position", async () => {
    const p = process("o2c", {
      bpmnFile: FILE,
      lanes: ["Lane_Innendienst", "Lane_Lager"],
      steps: ["Task_Angebot", "Task_Angebot_alt", "Task_Rechnung"],
    });
    const diagnostics = pr002.check({ process: p, file: FILE, bpmn: await o2c() });
    expect(diagnostics).toEqual([
      {
        code: "C4V-PR-002",
        severity: "error",
        params: { process: "process:o2c", bpmnId: "Lane_Lager", file: FILE },
        target: "process:o2c",
        source: {
          file: "departments/vertrieb/vertrieb.c4v",
          range: { start: { line: 2, character: 5 }, end: { line: 2, character: 15 } },
        },
      },
      {
        code: "C4V-PR-002",
        severity: "error",
        params: { process: "process:o2c", bpmnId: "Task_Angebot_alt", file: FILE },
        target: "process:o2c",
        source: {
          file: "departments/vertrieb/vertrieb.c4v",
          range: { start: { line: 4, character: 5 }, end: { line: 4, character: 21 } },
        },
      },
    ]);
  });

  test("lanes may name a participant (pool); steps may name events and gateways", async () => {
    const p = process("o2c", {
      bpmnFile: FILE,
      lanes: ["Participant_O2C", "Lane_Versand"],
      steps: ["StartEvent_Anfrage", "Task_Versand", "EndEvent_Abgeschlossen"],
    });
    expect(pr002.check({ process: p, file: FILE, bpmn: await o2c() })).toEqual([]);
  });

  test("a step must be a flow node: lane, pool and flow ids are reported", async () => {
    const p = process("o2c", {
      bpmnFile: FILE,
      steps: ["Lane_Versand", "Participant_O2C", "Flow_1"],
    });
    const diagnostics = pr002.check({ process: p, file: FILE, bpmn: await o2c() });
    expect(diagnostics.map((d) => d.params.bpmnId)).toEqual([
      "Lane_Versand",
      "Participant_O2C",
      "Flow_1",
    ]);
  });

  test("an unknown id declared twice is reported at both declarations", async () => {
    const p = process("o2c", { bpmnFile: FILE, steps: ["Task_X", "Task_Angebot", "Task_X"] });
    const diagnostics = pr002.check({ process: p, file: FILE, bpmn: await o2c() });
    expect(diagnostics.map((d) => [d.params.bpmnId, d.source?.range.start.line])).toEqual([
      ["Task_X", 1],
      ["Task_X", 3],
    ]);
  });

  test("accepts Signavio ids", async () => {
    const file = "departments/qs/processes/reklamation.bpmn";
    const p = process("reklamation", {
      department: "qs",
      bpmnFile: file,
      lanes: ["sid-7F8091A2-B3C4-4D56-E768-F9A0B1C2D3E4"],
      steps: [
        "sid-B2C3D4E5-F6A7-4B8C-9DAE-1F2A3B4C5D6E",
        "sid-B2C3D4E5-0000-4B8C-9DAE-1F2A3B4C5D6E",
      ],
    });
    const bpmn = await parseBpmn(fixture("signavio-reklamation.bpmn"));
    const diagnostics = pr002.check({ process: p, file, bpmn });
    expect(diagnostics.map((d) => d.params.bpmnId)).toEqual([
      "sid-B2C3D4E5-0000-4B8C-9DAE-1F2A3B4C5D6E",
    ]);
  });

  test("a lane of a sub-process is a lane of the file", async () => {
    const p = process("o2c", { bpmnFile: FILE, lanes: ["Lane_Sub", "Lane_Gone"], steps: ["T"] });
    const bpmn = await parseBpmn(
      bpmnXml(`
        <bpmn:subProcess id="Sub">
          <bpmn:laneSet id="LS"><bpmn:lane id="Lane_Sub"><bpmn:flowNodeRef>T</bpmn:flowNodeRef></bpmn:lane></bpmn:laneSet>
          <bpmn:task id="T" />
        </bpmn:subProcess>`),
    );
    const diagnostics = pr002.check({ process: p, file: FILE, bpmn });
    expect(diagnostics.map((d) => d.params.bpmnId)).toEqual(["Lane_Gone"]);
  });

  test("is silent when the file is missing or does not parse", () => {
    const p = process("o2c", { bpmnFile: FILE, steps: ["Task_X"] });
    expect(pr002.check({ process: p, file: FILE, bpmn: undefined })).toEqual([]);
    const broken = { ok: false, error: { reason: "invalid", message: "x" }, warnings: [] } as const;
    expect(pr002.check({ process: p, file: FILE, bpmn: broken })).toEqual([]);
  });
});
