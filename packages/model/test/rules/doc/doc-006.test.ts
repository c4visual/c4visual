import { describe, expect, test } from "vitest";
import {
  type InstructionWarningSettings,
  instructionWarningsOf,
  processesWithoutInstruction,
} from "../../../src/analysis/work-instructions";
import type { ModelElement } from "../../../src/model";
import { doc006 } from "../../../src/rules/doc/doc-006";
import { document, model, stage, valueStream } from "../../builders";
import { compact, proc, withStream } from "../vs/fixture";

const PLACED = { stages: ["o2c.auftrag"] };
const instruction = (id: string, target: string, step?: string) =>
  document(`vertrieb.${id}`, {
    kind: "work_instruction",
    describes: [{ target: `process:${target}`, ...(step === undefined ? {} : { step }) }],
  });

/** The processes with the warning, where every department is told from the start. */
function targets(...elements: readonly ModelElement[]): (string | undefined)[] {
  return told({ company: "always" }, ...elements);
}

function told(
  workInstructionWarnings: InstructionWarningSettings | undefined,
  ...elements: readonly ModelElement[]
): (string | undefined)[] {
  const built = withStream(...elements);
  return doc006
    .check(workInstructionWarnings === undefined ? built : { ...built, workInstructionWarnings })
    .map(({ target }) => target);
}

describe("C4V-DOC-006: a process on a stage without a work instruction", () => {
  test("without any document: one warning per process, with its first stage in stream order", () => {
    const found = doc006.check({
      ...model(
        valueStream("a"),
        stage("a.eins", 0),
        stage("a.zwei", 1),
        valueStream("b"),
        stage("b.drei", 0),
        // Written the other way round, and in both streams: still one, for the first stream.
        proc("p", { stages: ["b.drei", "a.zwei", "a.eins"] }),
        proc("hilfe", { stages: ["b.drei"], category: "support" }),
        proc("frei"),
      ),
      workInstructionWarnings: { company: "always" },
    });
    expect(compact(found)).toEqual([
      ["process:hilfe", { process: "process:hilfe", stage: "stage:b.drei" }],
      ["process:p", { process: "process:p", stage: "stage:a.zwei" }],
    ]);
    expect(new Set(found.map(({ severity }) => severity))).toEqual(new Set(["warning"]));
  });

  test("an instruction for the process or one step answers, also by url or with its own finding", () => {
    expect(
      targets(
        proc("ganz", PLACED),
        proc("schritt", PLACED),
        proc("schritt_weg", PLACED),
        instruction("a", "ganz"),
        instruction("b", "schritt", "schritt_schritt"),
        // C4V-DOC-004 says that the step is gone: one mistake, one finding.
        instruction("c", "schritt_weg", "fehlt"),
      ),
    ).toEqual([]);
  });

  test("a test case, a document without a kind and one of the whole department do not", () => {
    const describes = [{ target: "process:p" }] as const;
    expect(
      targets(
        proc("p", PLACED),
        document("vertrieb.test", { kind: "test_case", describes }),
        document("vertrieb.ohne", { describes }),
        document("vertrieb.alle", { kind: "work_instruction" }),
        // Another department's document relates nothing (C4V-REF-001).
        document("logistik.fremd", { kind: "work_instruction", describes }),
      ),
    ).toEqual(["process:p"]);
  });

  test("the instruction of a process a step calls answers, not of one that it calls in turn", () => {
    expect(
      targets(
        proc("p", { ...PLACED, calls: "teil" }),
        proc("q", { ...PLACED, calls: "zwischen" }),
        proc("zwischen", { calls: "teil" }),
        proc("teil"),
        instruction("a", "teil", "teil_schritt"),
      ),
    ).toEqual(["process:q"]);
  });

  test("an archived process gets none, nor does a stage that does not exist place one", () => {
    expect(
      targets(
        proc("alt", { ...PLACED, properties: { lifecycle: "end_of_life" } }),
        proc("unbekannt", { stages: ["o2c.fehlt"] }),
      ),
    ).toEqual([]);
  });
});

describe("who is told (ADR-0050)", () => {
  const lager = { ...PLACED, department: "logistik" };
  const both = [proc("p", PLACED), proc("q", lager)];
  const missing = (...elements: readonly ModelElement[]) =>
    processesWithoutInstruction(withStream(...elements)).map(({ process }) => process);

  test("by default only a department with an instruction of its own, a text or a link", () => {
    expect(told(undefined, ...both)).toEqual([]);
    expect(told(undefined, ...both, document("logistik.a", { kind: "work_instruction" }))).toEqual([
      "process:q",
    ]);
    const url = "https://dms.example.com/7";
    expect(
      told(undefined, ...both, document("vertrieb.a", { kind: "work_instruction", url })),
    ).toEqual(["process:p"]);
    expect(told({ company: "automatic" }, ...both)).toEqual([]);
  });

  test("a test case, a guide of the catalog and a document without a kind are no instruction", () => {
    expect(
      told(
        undefined,
        ...both,
        document("vertrieb.test", { kind: "test_case" }),
        document("vertrieb.ohne", {}),
        document("anleitung", { kind: "system_guide" }),
      ),
    ).toEqual([]);
  });

  test("one about another department's process, or with a finding of its own, counts for its department", () => {
    const describes = [{ target: "process:q" }] as const;
    expect(
      told(undefined, ...both, document("vertrieb.a", { kind: "work_instruction", describes })),
    ).toEqual(["process:p"]);
  });

  test("a called process with an instruction answers, but does not make the caller's department one that writes", () => {
    const elements = [
      proc("p", { ...PLACED, calls: "teil" }),
      proc("r", PLACED),
      proc("teil", { department: "logistik" }),
      document("logistik.a", {
        kind: "work_instruction",
        describes: [{ target: "process:teil" }],
      }),
    ];
    expect(told(undefined, ...elements)).toEqual([]);
    expect(told({ company: "always" }, ...elements)).toEqual(["process:r"]);
  });

  test("a department's own choice comes before the company's", () => {
    const departments = { "org:logistik": "never", "org:gibt_es_nicht": "always" } as const;
    expect(told({ company: "always", departments }, ...both)).toEqual(["process:p"]);
    expect(told({ company: "never", departments: { "org:logistik": "always" } }, ...both)).toEqual([
      "process:q",
    ]);
    const written = [...both, document("logistik.a", { kind: "work_instruction" })];
    expect(told({ departments }, ...written)).toEqual([]);
    expect(
      told({ company: "never", departments: { "org:logistik": "automatic" } }, ...written),
    ).toEqual(["process:q"]);
    expect(instructionWarningsOf({}, "toString")).toBe("automatic");
  });

  test("what is missing does not depend on the choice", () => {
    expect(missing(...both)).toEqual(["process:p", "process:q"]);
  });
});
