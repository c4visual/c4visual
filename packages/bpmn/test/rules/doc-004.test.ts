import { checkBpmnLinks, parseBpmn } from "@c4visual/bpmn";
import type { CompanyModel, DocumentTarget, ModelDocument, Process } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { bpmnXml, process } from "../helpers";

const FILE = "departments/vertrieb/p.bpmn";
const XML = bpmnXml(`
  <bpmn:startEvent id="Start" />
  <bpmn:userTask id="Task_A" />
  <bpmn:callActivity id="Call_B" />
  <bpmn:exclusiveGateway id="Gate" />`);

const describing = (steps: readonly string[], document = "vertrieb.d"): ModelDocument => ({
  kind: "document",
  key: `document:${document}`,
  id: "d",
  name: "D",
  tags: [],
  properties: {},
  department: "org:vertrieb",
  documentKind: "work_instruction",
  describes: steps.map((step): DocumentTarget => ({ target: "process:p", step })),
  provenance: {
    file: "departments/vertrieb/vertrieb.c4v",
    range: { start: { line: 9, character: 2 }, end: { line: 11, character: 3 } },
    selectionRange: { start: { line: 9, character: 11 }, end: { line: 9, character: 12 } },
    local: false,
  },
});

function workspace(of: Process, document: ModelDocument): CompanyModel {
  const owned = { ...of, department: "org:vertrieb" as const };
  return {
    elements: {
      [owned.key]: owned,
      [document.key]: document,
    } as unknown as CompanyModel["elements"],
  };
}

async function unknown(of: Process, document: ModelDocument, xml = XML) {
  const files = new Map([[FILE, await parseBpmn(xml)]]);
  return checkBpmnLinks(workspace(of, document), files).diagnostics.filter(
    ({ code }) => code === "C4V-DOC-004",
  );
}

describe("C4V-DOC-004: a document describes a step the process does not have", () => {
  const drawn = process("p", { bpmnFile: FILE, steps: ["Task_A", "Gate"] });

  test("a declared step and a drawn task are steps; an event only with a step", async () => {
    const found = await unknown(drawn, describing(["Task_A", "Call_B", "Gate", "Start", "Fehlt"]));
    expect(found).toEqual(
      ["Fehlt", "Start"].map((step) => ({
        code: "C4V-DOC-004",
        severity: "warning",
        params: { document: "document:vertrieb.d", process: "process:p", step },
        target: "document:vertrieb.d",
        source: {
          file: "departments/vertrieb/vertrieb.c4v",
          range: { start: { line: 9, character: 11 }, end: { line: 9, character: 12 } },
        },
      })),
    );
  });

  test("silent while the drawing is missing or cannot be read", async () => {
    expect(checkBpmnLinks(workspace(drawn, describing(["Fehlt"])), new Map()).diagnostics).toEqual([
      expect.objectContaining({ code: "C4V-PR-001" }),
    ]);
    expect(await unknown(drawn, describing(["Fehlt"]), "<kaputt")).toEqual([]);
  });

  test("a process without bpmn has the steps of its .c4v file", async () => {
    const plain = process("p", { steps: ["anlegen"] });
    const found = await unknown(plain, describing(["anlegen", "Task_A"]));
    expect(found.map(({ params }) => params.step)).toEqual(["Task_A"]);
  });

  test("another department's document relates nothing (C4V-REF-001)", async () => {
    const foreign = { ...describing(["Fehlt"], "logistik.d"), department: "org:logistik" as const };
    expect(await unknown(drawn, foreign)).toEqual([]);
  });
});
