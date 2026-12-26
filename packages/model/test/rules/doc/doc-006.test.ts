import { describe, expect, test } from "vitest";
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

function targets(...elements: readonly ModelElement[]): (string | undefined)[] {
  return doc006.check(withStream(...elements)).map(({ target }) => target);
}

describe("C4V-DOC-006: a process on a stage without a work instruction", () => {
  test("without any document: one warning per process, with its first stage in stream order", () => {
    const found = doc006.check(
      model(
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
    );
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
