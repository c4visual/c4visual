import { parseBpmn } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { pr007 } from "../../src/rules/pr-007";
import { bpmnXml, fixture, O2C_STEPS, process } from "../helpers";

const FILE = "departments/vertrieb/processes/order-to-cash.bpmn";

/**
 * What a broken BPMN export looks like: each one fails to parse, and the `reason` param says why,
 * so the message can name it.
 */
const UNREADABLE: ReadonlyArray<readonly [string, string, string]> = [
  [
    "malformed XML",
    "invalid",
    `<?xml version="1.0"?>\n<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"`,
  ],
  ["an empty file", "invalid", ""],
  [
    "a DOCTYPE",
    "doctype",
    bpmnXml(`<bpmn:task id="T" />`).replace("?>\n", "?>\n<!DOCTYPE bpmn:definitions>\n"),
  ],
  [
    "XML that is not BPMN 2.0",
    "notBpmn",
    `<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><rect /></svg>`,
  ],
  ["an element id with an umlaut", "unsupportedId", bpmnXml(`<bpmn:task id="Prüfung_1" />`)],
  ["an element id used twice", "invalid", bpmnXml(`<bpmn:task id="T" /><bpmn:task id="T" />`)],
  ["a misspelt BPMN element", "unsupportedElement", bpmnXml(`<bpmn:usertask id="T" />`)],
  [
    "a vendor tag with an umlaut",
    "unsupportedElement",
    bpmnXml(
      `<bpmn:task id="T"><bpmn:extensionElements><x:prüfung xmlns:x="urn:vendor" /></bpmn:extensionElements></bpmn:task>`,
    ),
  ],
];

describe("C4V-PR-007: BPMN file cannot be read", () => {
  test.each(UNREADABLE)("reports %s at the process id, with reason %s", async (_, reason, xml) => {
    const bpmn = await parseBpmn(xml);
    expect(bpmn.ok).toBe(false);
    const o2c = process("o2c", { bpmnFile: FILE, steps: [...O2C_STEPS] });
    expect(pr007.check({ process: o2c, file: FILE, bpmn })).toEqual([
      {
        code: "C4V-PR-007",
        severity: "error",
        params: { process: "process:o2c", file: FILE, reason },
        target: "process:o2c",
        source: {
          file: "departments/vertrieb/vertrieb.c4v",
          range: { start: { line: 0, character: 5 }, end: { line: 0, character: 8 } },
        },
      },
    ]);
  });

  test("is silent when the file parses or is missing (C4V-PR-001)", async () => {
    const o2c = process("o2c", { bpmnFile: FILE });
    const parsed = await parseBpmn(fixture("order-to-cash.bpmn"));
    expect(parsed.ok).toBe(true);
    expect(pr007.check({ process: o2c, file: FILE, bpmn: parsed })).toEqual([]);
    expect(pr007.check({ process: o2c, file: FILE, bpmn: undefined })).toEqual([]);
  });

  test("is registered as an error", () => {
    expect([pr007.code, pr007.severity]).toEqual(["C4V-PR-007", "error"]);
  });
});
