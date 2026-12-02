import { applyOperations, compile, createCompiler } from "@c4visual/engine";
import { departmentFindingFilter, type FileSet } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { fileSet, reordered, summary } from "./helpers";

// C4V-FILE-006 (spec §3) and C4V-PR-008 (spec §13): the engine reports the `.c4v` and
// `.bpmn` files the layout leaves out, at the start of each file.

const COMPANY = { "catalog/org.c4v": `company muster "Muster GmbH" { }` };

const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
  <bpmn:process id="P">
    <bpmn:startEvent id="Start" />
  </bpmn:process>
</bpmn:definitions>`;

/** A department `vertrieb` with process `o2c`, whose `bpmn` statement names `bpmn` if given. */
function vertrieb(bpmn?: string): string {
  return [
    `department vertrieb "Vertrieb" {`,
    `  process o2c "Order-to-Cash" {`,
    ...(bpmn === undefined ? [] : [`    bpmn "${bpmn}"`]),
    `  }`,
    `}`,
  ].join("\n");
}

describe("C4V-FILE-006: a .c4v or .bpmn file outside the workspace layout", () => {
  test.each([
    "systems.c4v",
    "departments/x.c4v",
    "departments//x.c4v",
    "other/catalog/systems.c4v",
    "catalog/o2c.bpmn",
    "process.bpmn",
    "departments/o2c.bpmn",
  ])("%s is reported at the start of the file", async (file) => {
    const result = await compile(fileSet({ ...COMPANY, [file]: "not { parsed" }));
    expect(result.diagnostics).toEqual([
      {
        code: "C4V-FILE-006",
        severity: "warning",
        params: { file },
        source: {
          file,
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
        },
      },
    ]);
    expect(result.stats.files.ignored).toBe(1);
    expect(result.stats.diagnostics).toEqual({ error: 0, warning: 1, info: 0 });
  });

  test.each([
    "README.md",
    "catalog/README.md",
    "departments/einkauf/logo.png",
    "catalog/systems.C4V",
    "catalog/c4visual.json",
    "notes/o2c.bpmn.bak",
  ])("%s is ignored without a finding", async (file) => {
    const result = await compile(fileSet({ ...COMPANY, [file]: "anything {" }));
    expect(result.diagnostics).toEqual([]);
  });

  test("its declarations stay out of the model, and a process naming the file gets PR-001 too", async () => {
    const result = await compile(
      fileSet({
        ...COMPANY,
        "systems.c4v": `system crm "CRM" { }`,
        "departments/o2c.bpmn": BPMN,
        "departments/vertrieb/vertrieb.c4v": vertrieb("../o2c.bpmn"),
      }),
    );
    expect(result.model.elements["element:crm"]).toBeUndefined();
    expect(summary(result.diagnostics)).toEqual([
      "warning C4V-FILE-006 - @departments/o2c.bpmn:0:0-0:0",
      "error C4V-PR-001 process:o2c @departments/vertrieb/vertrieb.c4v:1:10-1:13",
      "warning C4V-FILE-006 - @systems.c4v:0:0-0:0",
    ]);
  });

  test("an unsupported dslVersion is still the only finding", async () => {
    const result = await compile(
      fileSet({ ...COMPANY, "systems.c4v": "" }, `{ "dslVersion": "9" }`),
    );
    expect(result.diagnostics.map((d) => d.code)).toEqual(["C4V-FILE-005"]);
  });
});

describe("C4V-PR-008: a department .bpmn file that no process names", () => {
  test("is reported at the start of the file; a named one is not", async () => {
    const result = await compile(
      fileSet({
        ...COMPANY,
        "departments/vertrieb/vertrieb.c4v": vertrieb("processes/o2c.bpmn"),
        "departments/vertrieb/processes/o2c.bpmn": BPMN,
        "departments/vertrieb/processes/o2c-alt.bpmn": BPMN,
      }),
    );
    const file = "departments/vertrieb/processes/o2c-alt.bpmn";
    expect(result.diagnostics).toEqual([
      {
        code: "C4V-PR-008",
        severity: "info",
        params: { file },
        source: {
          file,
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
        },
      },
    ]);
  });

  test("a file named by another department's process counts as named", async () => {
    const result = await compile(
      fileSet({
        ...COMPANY,
        "departments/vertrieb/vertrieb.c4v": vertrieb("../einkauf/o2c.bpmn"),
        "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" { }`,
        "departments/einkauf/o2c.bpmn": BPMN,
      }),
    );
    expect(result.diagnostics).toEqual([]);
  });

  test("an unnamed file is not read: one that would not parse gets PR-008 only", async () => {
    const result = await compile(
      fileSet({
        ...COMPANY,
        "departments/vertrieb/vertrieb.c4v": vertrieb(),
        "departments/vertrieb/broken.bpmn": "<bpmn:definitions",
      }),
    );
    expect(summary(result.diagnostics)).toEqual([
      "info C4V-PR-008 - @departments/vertrieb/broken.bpmn:0:0-0:0",
    ]);
  });

  test("concerns the department whose folder holds the file", async () => {
    const result = await compile(
      fileSet({
        ...COMPANY,
        "departments/vertrieb/vertrieb.c4v": vertrieb(),
        "departments/vertrieb/o2c.bpmn": BPMN,
      }),
    );
    const [finding] = result.diagnostics;
    expect(finding?.code).toBe("C4V-PR-008");
    if (finding === undefined) return;
    expect(departmentFindingFilter(result.model, ["org:vertrieb"])(finding)).toBe(true);
    expect(departmentFindingFilter(result.model, ["org:einkauf"])(finding)).toBe(false);
  });

  test("pointing a process at a new diagram introduces PR-008 for the replaced one", async () => {
    // "Mein neues Diagramm" leaves the other `.bpmn` without any reference.
    const files = fileSet({
      ...COMPANY,
      "departments/vertrieb/vertrieb.c4v": vertrieb("processes/o2c.bpmn"),
      "departments/vertrieb/processes/o2c.bpmn": BPMN,
    });
    const applied = await applyOperations(
      files,
      [
        {
          op: "setProcessBpmn",
          process: "process:o2c",
          bpmn: "departments/vertrieb/processes/o2c-neu.bpmn",
        },
      ],
      {
        extraChanges: {
          upsert: [{ path: "departments/vertrieb/processes/o2c-neu.bpmn", content: BPMN }],
          delete: [],
        },
      },
    );
    if (!applied.ok) throw new Error(`refused: ${JSON.stringify(applied)}`);
    expect(summary(applied.introduced)).toEqual([
      "info C4V-PR-008 - @departments/vertrieb/processes/o2c.bpmn:0:0-0:0",
    ]);
    expect(applied.resolved).toEqual([]);
  });
});

describe("layout findings stay deterministic and incremental", () => {
  const FILES: FileSet = fileSet({
    ...COMPANY,
    "systems.c4v": "",
    "departments/vertrieb/vertrieb.c4v": vertrieb(),
    "departments/vertrieb/b.bpmn": BPMN,
    "departments/vertrieb/a.bpmn": BPMN,
    "catalog/o2c.bpmn": BPMN,
  });

  test("a reordered FileSet gives the same result", async () => {
    const result = await compile(FILES);
    expect(summary(result.diagnostics)).toEqual([
      "warning C4V-FILE-006 - @catalog/o2c.bpmn:0:0-0:0",
      "info C4V-PR-008 - @departments/vertrieb/a.bpmn:0:0-0:0",
      "info C4V-PR-008 - @departments/vertrieb/b.bpmn:0:0-0:0",
      "warning C4V-FILE-006 - @systems.c4v:0:0-0:0",
    ]);
    expect(await compile(reordered(FILES))).toStrictEqual(result);
  });

  test("the incremental compiler adds and drops them as files come and go", async () => {
    const compiler = createCompiler();
    await compiler.load(FILES);
    const steps = [
      { delete: ["systems.c4v", "catalog/o2c.bpmn"] },
      { upsert: [["departments/vertrieb/vertrieb.c4v", vertrieb("a.bpmn")]] as [string, string][] },
      { upsert: [["departments/x.c4v", "system y { }"]] as [string, string][] },
    ];
    for (const change of steps) {
      const result = await compiler.update(change);
      expect(result).toStrictEqual(await compile(compiler.files()));
    }
    expect(summary((await compile(compiler.files())).diagnostics)).toEqual([
      "info C4V-PR-008 - @departments/vertrieb/b.bpmn:0:0-0:0",
      "warning C4V-FILE-006 - @departments/x.c4v:0:0-0:0",
    ]);
  });
});
