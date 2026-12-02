import { bpmnFilePaths, bpmnLinkRules, checkBpmnLinks, parseBpmnFiles } from "@c4visual/bpmn";
import { compareDiagnostics } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { fixture, modelOf, O2C_STEPS, process } from "./helpers";

const O2C_FILE = "departments/vertrieb/processes/order-to-cash.bpmn";

describe("checkBpmnLinks", () => {
  test("the example's order-to-cash, linked as in departments/vertrieb, has no findings", async () => {
    const model = modelOf(
      process("o2c", {
        bpmnFile: O2C_FILE,
        lanes: ["Lane_Innendienst", "Lane_Versand"],
        steps: [...O2C_STEPS],
      }),
    );
    const files = new Map([[O2C_FILE, fixture("order-to-cash.bpmn")]]);
    const result = checkBpmnLinks(model, await parseBpmnFiles(files, bpmnFilePaths(model)));
    expect(result).toEqual({
      diagnostics: [],
      coverage: [{ process: "process:o2c", total: 6, mapped: [...O2C_STEPS], unmapped: [] }],
    });
  });

  test("checks every process with a BPMN file; output sorted, coverage by process key", async () => {
    const model = modelOf(
      process("zz_partial", { bpmnFile: O2C_FILE, steps: ["Task_Angebot", "Task_Gone"] }),
      process("missing", {
        department: "einkauf",
        bpmnFile: "departments/einkauf/processes/p2p.bpmn",
      }),
      process("no_bpmn", { department: "einkauf", steps: ["bestellen"] }),
      process("broken", { department: "qs", bpmnFile: "departments/qs/processes/broken.bpmn" }),
    );
    const files = new Map([
      [O2C_FILE, fixture("order-to-cash.bpmn")],
      ["departments/qs/processes/broken.bpmn", "<not-bpmn/>"],
    ]);
    const parsed = await parseBpmnFiles(files, bpmnFilePaths(model));
    const { diagnostics, coverage } = checkBpmnLinks(model, parsed);

    expect(diagnostics.map((d) => [d.code, d.target, d.source?.file])).toEqual([
      ["C4V-PR-001", "process:missing", "departments/einkauf/einkauf.c4v"],
      ["C4V-PR-007", "process:broken", "departments/qs/qs.c4v"],
      ["C4V-PR-004", "process:zz_partial", "departments/vertrieb/vertrieb.c4v"],
      ["C4V-PR-002", "process:zz_partial", "departments/vertrieb/vertrieb.c4v"],
    ]);
    expect([...diagnostics].sort(compareDiagnostics)).toEqual(diagnostics);
    // The unparsable file gets C4V-PR-007 only: no PR-002/PR-004 and no coverage.
    expect(coverage.map((c) => [c.process, c.total, c.mapped.length])).toEqual([
      ["process:zz_partial", 6, 1],
    ]);
  });

  test("bpmnFilePaths lists each linked file once, sorted", () => {
    const model = modelOf(
      process("b", { bpmnFile: "departments/vertrieb/processes/b.bpmn" }),
      process("a", { bpmnFile: "departments/vertrieb/processes/b.bpmn" }),
      process("c", { bpmnFile: "departments/vertrieb/processes/a.bpmn" }),
      process("d"),
    );
    expect(bpmnFilePaths(model)).toEqual([
      "departments/vertrieb/processes/a.bpmn",
      "departments/vertrieb/processes/b.bpmn",
    ]);
  });

  test("the rules cover C4V-PR-001, -002, -004 and -007", () => {
    expect(bpmnLinkRules.map((rule) => [rule.code, rule.severity])).toEqual([
      ["C4V-PR-001", "error"],
      ["C4V-PR-002", "error"],
      ["C4V-PR-004", "info"],
      ["C4V-PR-007", "error"],
    ]);
  });
});
