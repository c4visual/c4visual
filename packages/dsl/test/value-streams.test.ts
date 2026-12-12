import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import { isRenameFailure, type LinkedWorkspace, renameDeclaration } from "../src/index.js";
import type { DeclarationInfo } from "../src/lsp/index.js";
import { buildClean, elementOf, elementsOf } from "./build-helpers.js";
import { roundTrip } from "./edit-helpers.js";
import { link, linkClean, only, targets } from "./link-helpers.js";
import { type LspWorkspace, lspWorkspace } from "./lsp-helpers.js";

// Value streams, stages and process hand-offs (spec 1.3, ADR-0043): parsing, linking, keys and
// the AST → model builder, the language server at the new positions and the F2 rename. The rules
// (C4V-VS-*) are another story's (#229); here only the linking findings of spec §4 and §15.

const STREAMS = "catalog/value-streams.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const LOGISTIK = "departments/logistik/logistik.c4v";

const FILES: Readonly<Record<string, string>> = {
  [STREAMS]: [
    'valueStream o2c "Order-to-Cash" {',
    '  description "Vom Angebot bis zur Zahlung"',
    '  stage angebot "Angebot"',
    '  stage auftrag "Auftrag" {',
    '    description "Auftrag erfassen und bestätigen"',
    "  }",
    '  stage versand "Versand"',
    "}",
    "",
    'valueStream p2p "Procure-to-Pay" {',
    '  stage bestellung "Bestellung"',
    "}",
    "",
  ].join("\n"),
  [VERTRIEB]: [
    'department vertrieb "Vertrieb" {',
    '  process auftrag_erfassen "Auftrag erfassen" {',
    "    stage o2c.auftrag",
    "    triggers lieferung_abwickeln",
    "    notTriggers auftrag_aendern",
    "  }",
    '  process auftrag_aendern "Auftrag ändern" {',
    "    stage o2c.auftrag",
    "    triggers lieferung_abwickeln, lieferung_abwickeln",
    "  }",
    "}",
    "",
  ].join("\n"),
  [LOGISTIK]: [
    'department logistik "Logistik" {',
    '  process lieferung_abwickeln "Lieferung abwickeln" {',
    "    stage o2c.versand",
    "    stage p2p.bestellung",
    "  }",
    "}",
    "",
  ].join("\n"),
};

describe("linking (spec §4)", () => {
  let linked: LinkedWorkspace;
  beforeAll(async () => {
    linked = await linkClean(FILES);
  });

  test("a process's `stage` resolves to the catalog stage by its full path", () => {
    expect(targets(linked, VERTRIEB, "o2c.auftrag")).toEqual([
      "stage:o2c.auftrag",
      "stage:o2c.auftrag",
    ]);
    expect(targets(linked, LOGISTIK, "p2p.bestellung")).toEqual(["stage:p2p.bestellung"]);
  });

  test("`triggers` and `notTriggers` resolve processes of the own and other departments", () => {
    expect(targets(linked, VERTRIEB, "lieferung_abwickeln")).toEqual([
      "process:lieferung_abwickeln",
      "process:lieferung_abwickeln",
      "process:lieferung_abwickeln",
    ]);
    expect(targets(linked, VERTRIEB, "auftrag_aendern")).toEqual(["process:auftrag_aendern"]);
  });
});

describe("unresolved and wrong-kind references (C4V-REF-001, C4V-REF-002)", () => {
  const process = (body: string) =>
    `department vertrieb "Vertrieb" {\n  process p "P" {\n    ${body}\n  }\n}\n`;
  const check = async (body: string) =>
    link({ [STREAMS]: FILES[STREAMS] ?? "", [VERTRIEB]: process(body) });

  test("a bare stage id is unknown: stages go by `<stream>.<stage>`, suggested", async () => {
    expect(only(await check("stage auftrag"), "C4V-REF-001")).toEqual([
      {
        code: "C4V-REF-001",
        params: { reference: "auftrag", suggestion: "o2c.auftrag" },
        at: `${VERTRIEB}:2:10`,
        target: "process:p",
      },
    ]);
  });

  test("a value stream, a process's department or a stage of nothing are wrong or unknown", async () => {
    const stream = await check("stage o2c");
    expect(only(stream, "C4V-REF-002")).toMatchObject([
      { params: { reference: "o2c", keyword: "stage", kind: "valueStream" } },
    ]);
    const department = await check("triggers vertrieb");
    expect(only(department, "C4V-REF-002")).toMatchObject([
      { params: { reference: "vertrieb", keyword: "triggers", kind: "department" } },
    ]);
    const declines = await check("notTriggers o2c.auftrag");
    expect(only(declines, "C4V-REF-002")).toMatchObject([
      { params: { reference: "o2c.auftrag", keyword: "notTriggers", kind: "stage" } },
    ]);
    expect(only(await check("triggers nirgendwo"), "C4V-REF-001")).toMatchObject([
      { params: { reference: "nirgendwo" } },
    ]);
  });
});

describe("placement (spec §3, ADR-0043 §1)", () => {
  test("a value stream in a department file is C4V-FILE-002", async () => {
    const linked = await link({
      "departments/vertrieb/streams.c4v": 'valueStream o2c "Order-to-Cash" {\n  stage a "A"\n}\n',
    });
    expect(only(linked, "C4V-FILE-002")).toMatchObject([
      { params: { kind: "valueStream", id: "o2c" }, target: "valueStream:o2c" },
    ]);
  });

  test("in a department block, as `local` or as a stage in a process it does not parse", async () => {
    for (const body of [
      'valueStream o2c "O2C" {}',
      'local valueStream o2c "O2C" {}',
      'process p "P" {\n    stage a "A"\n  }',
    ]) {
      const linked = await link({ [VERTRIEB]: `department vertrieb "V" {\n  ${body}\n}\n` });
      expect(
        linked.diagnostics.map(({ code }) => code),
        body,
      ).toContain("C4V-SYN-001");
    }
  });
});

describe("the soft keywords stay identifiers (spec §2, spec 1.3)", () => {
  test("as ids, references, properties keys and BPMN-less step ids, without findings", async () => {
    await linkClean({
      "catalog/systems.c4v": [
        'system stage "Stufe" {',
        '  properties { valueStream "o2c"  triggers "manuell"  notTriggers "nein" }',
        "}",
        'actor triggers "Auslöser" { uses stage }',
        "",
      ].join("\n"),
      [VERTRIEB]: [
        'department vertrieb "Vertrieb" {',
        '  process stage "Prozess" {',
        '    step triggers "Schritt" { system stage }',
        "  }",
        "}",
        "",
      ].join("\n"),
    });
  });

  test("a camelCase soft keyword as a declaration id is the info C4V-ID-002, as any camelCase id", async () => {
    const linked = await link({ "catalog/systems.c4v": 'system valueStream "V" {}\n' });
    expect(linked.diagnostics.map(({ code, severity }) => `${severity} ${code}`)).toEqual([
      "info C4V-ID-002",
    ]);
  });
});

describe("the AST → model builder", () => {
  test("value streams, their stages in written order, a process's stages and hand-offs", async () => {
    const built = await buildClean(FILES);
    expect(elementOf(built, "valueStream:o2c", "valueStream")).toMatchObject({
      id: "o2c",
      name: "Order-to-Cash",
      description: "Vom Angebot bis zur Zahlung",
      provenance: { file: STREAMS },
    });
    expect(
      elementsOf(built)
        .filter((element) => element.kind === "stage")
        .map((stage) => [stage.key, stage.name, stage.parent, stage.order]),
    ).toEqual([
      ["stage:o2c.angebot", "Angebot", "valueStream:o2c", 0],
      ["stage:o2c.auftrag", "Auftrag", "valueStream:o2c", 1],
      ["stage:o2c.versand", "Versand", "valueStream:o2c", 2],
      ["stage:p2p.bestellung", "Bestellung", "valueStream:p2p", 0],
    ]);
    expect(elementOf(built, "stage:o2c.auftrag", "stage").description).toBe(
      "Auftrag erfassen und bestätigen",
    );
    const erfassen = elementOf(built, "process:auftrag_erfassen", "process");
    expect([erfassen.stages, erfassen.triggers, erfassen.notTriggers]).toEqual([
      ["stage:o2c.auftrag"],
      ["process:lieferung_abwickeln"],
      ["process:auftrag_aendern"],
    ]);
    // As written: a list statement keeps its duplicates (spec §14, step 3).
    expect(elementOf(built, "process:auftrag_aendern", "process").triggers).toEqual([
      "process:lieferung_abwickeln",
      "process:lieferung_abwickeln",
    ]);
    expect(elementOf(built, "process:lieferung_abwickeln", "process").stages).toEqual([
      "stage:o2c.versand",
      "stage:p2p.bestellung",
    ]);
  });

  test("unresolved references stay as dangling keys of their namespace (spec §14, step 3)", async () => {
    const linked = await link({
      [VERTRIEB]: [
        'department vertrieb "Vertrieb" {',
        '  process p "P" {',
        "    stage o2c.fehlt",
        "    triggers fehlt",
        "  }",
        "}",
        "",
      ].join("\n"),
    });
    const { buildPartialModels } = await import("../src/index.js");
    const process = buildPartialModels(linked)
      .flatMap((partial) => partial.elements)
      .find((element) => element.key === "process:p");
    expect(process).toMatchObject({ stages: ["stage:o2c.fehlt"], triggers: ["process:fehlt"] });
  });
});

describe("the language server", () => {
  let workspace: LspWorkspace;
  beforeAll(async () => {
    workspace = await lspWorkspace(
      {
        [STREAMS]: FILES[STREAMS] ?? "",
        [VERTRIEB]: [
          'department vertrieb "Vertrieb" {',
          '  process auftrag_erfassen "Auftrag erfassen" {',
          "    stage o2c.au<|>ftrag",
          "    triggers lieferung_<|>abwickeln",
          "  }",
          "}",
          "",
        ].join("\n"),
        [LOGISTIK]: [
          'department logistik "Logistik" {',
          '  process lieferung_<|>abwickeln "Lieferung abwickeln" {',
          "    stage o<|>2c.versand",
          "  }",
          "}",
          "",
        ].join("\n"),
      },
      { formatHover: (info) => JSON.stringify(info) },
    );
  });

  test("go to definition: a stage, its value stream segment and a triggered process", async () => {
    expect(await workspace.definition(VERTRIEB, 0)).toEqual([`${STREAMS}:4 auftrag`]);
    expect(await workspace.definition(VERTRIEB, 1)).toEqual([`${LOGISTIK}:2 lieferung_abwickeln`]);
    expect(await workspace.definition(LOGISTIK, 1)).toEqual([`${STREAMS}:1 o2c`]);
  });

  test("find references: the processes that trigger one", async () => {
    expect(await workspace.references(LOGISTIK, 0)).toEqual([`${VERTRIEB}:4 lieferung_abwickeln`]);
  });

  test("hover: a stage, its value stream and a triggered process, each with kind and key", async () => {
    const info = async (file: string, n: number) =>
      JSON.parse((await workspace.hover(file, n)) ?? "{}") as DeclarationInfo;
    expect(await info(VERTRIEB, 0)).toMatchObject({
      name: "Auftrag",
      kind: "stage",
      key: "stage:o2c.auftrag",
      description: "Auftrag erfassen und bestätigen",
      file: STREAMS,
    });
    expect(await info(LOGISTIK, 1)).toMatchObject({
      name: "Order-to-Cash",
      kind: "valueStream",
      key: "valueStream:o2c",
    });
    expect(await info(VERTRIEB, 1)).toMatchObject({
      name: "Lieferung abwickeln",
      kind: "process",
      key: "process:lieferung_abwickeln",
      file: LOGISTIK,
    });
  });

  test("completion: the stages at `stage`, the processes at `triggers`", async () => {
    const labelsAt = async (statement: string) => {
      await workspace.write(
        VERTRIEB,
        `department vertrieb "V" {\n  process p "P" {\n    ${statement}\n  }\n}\n`,
      );
      return (await workspace.completion(VERTRIEB, 0)).map((item) => item.label);
    };
    const stages = await labelsAt("stage <|>");
    expect(stages).toEqual(
      expect.arrayContaining(["o2c.angebot", "o2c.auftrag", "o2c.versand", "p2p.bestellung"]),
    );
    expect(stages).not.toContain("o2c");
    const processes = await labelsAt("triggers <|>");
    expect(processes).toEqual(expect.arrayContaining(["lieferung_abwickeln", "p"]));
  });
});

describe("F2 rename (invariant 3)", () => {
  const rename = (key: Parameters<typeof renameDeclaration>[1], newId: string) =>
    roundTrip(
      FILES,
      async (linked) => {
        const result = await renameDeclaration(linked, key, newId);
        if (isRenameFailure(result)) throw new Error(JSON.stringify(result));
        return result;
      },
      { idempotent: false },
    );

  test("a value stream rewrites the stream segment of every `stage` and renames its stages", async () => {
    const { files, edit } = await rename("valueStream:o2c", "auftragsabwicklung");
    expect(files[STREAMS]).toContain('valueStream auftragsabwicklung "Order-to-Cash" {');
    expect(files[VERTRIEB]).toContain("    stage auftragsabwicklung.auftrag\n");
    expect(files[LOGISTIK]).toContain("    stage auftragsabwicklung.versand\n");
    expect(edit.renamedKeys).toEqual({
      "valueStream:o2c": "valueStream:auftragsabwicklung",
      "stage:o2c.angebot": "stage:auftragsabwicklung.angebot",
      "stage:o2c.auftrag": "stage:auftragsabwicklung.auftrag",
      "stage:o2c.versand": "stage:auftragsabwicklung.versand",
    });
  });

  test("a stage rewrites its own segment only", async () => {
    const { files, edit } = await rename("stage:o2c.auftrag", "bestellung");
    expect(files[STREAMS]).toContain('  stage bestellung "Auftrag" {');
    expect(files[VERTRIEB]?.match(/stage o2c\.bestellung/g)).toHaveLength(2);
    expect(files[LOGISTIK]).toContain("stage p2p.bestellung");
    expect(edit.renamedKeys).toEqual({ "stage:o2c.auftrag": "stage:o2c.bestellung" });
  });

  test("a process rewrites every `triggers` and `notTriggers` naming it", async () => {
    const triggered = await rename("process:lieferung_abwickeln", "versand_abwickeln");
    expect(triggered.files[VERTRIEB]).toContain("    triggers versand_abwickeln\n");
    expect(triggered.files[VERTRIEB]).toContain(
      "    triggers versand_abwickeln, versand_abwickeln\n",
    );
    expect(triggered.edit.renamedKeys).toEqual({
      "process:lieferung_abwickeln": "process:versand_abwickeln",
    });
    const declined = await rename("process:auftrag_aendern", "auftrag_korrigieren");
    expect(declined.files[VERTRIEB]).toContain("    notTriggers auftrag_korrigieren\n");
  });
});

describe("spec §16 (the grammar summary) matches the grammar", () => {
  // The spec is a test input of this package (packages/dsl/turbo.json).
  const spec = readFileSync(
    new URL("../../../docs/reference/language-specification.md", import.meta.url),
    "utf8",
  ).replaceAll("\r\n", "\n");
  const summary = spec.split(/^## 16\. /m)[1]?.split(/^## /m)[0] ?? "";
  const grammar = readFileSync(new URL("../src/c4visual.langium", import.meta.url), "utf8");

  test("the value stream, its stages and the process statements of spec 1.3", () => {
    expect(summary).toMatch(/\| Schema \| ValueStream\s*\n\s*\| PropertyScale ;/);
    expect(summary).toContain(
      'ValueStream     = "valueStream" Id STRING "{" { Stage | Target | Common } "}" ;',
    );
    expect(summary).toContain('Stage           = "stage" Id STRING [ Block<Target | Common> ] ;');
    expect(summary).toContain('| "capabilities" RefList | "stage" Ref | "triggers" RefList');
    expect(summary).toContain('| "notTriggers" RefList | Lane | Step | Common } "}" ;');
    expect(summary).toContain("| process `stage` | stage (by `<stream>.<stage>`, spec 1.3) |");
    expect(summary).toContain("| process `triggers`, `notTriggers` | process (spec 1.3) |");
    // The grammar has exactly these shapes.
    expect(grammar).toMatch(/CatalogDeclaration:[^;]*\| Schema \| ValueStream;/);
    expect(grammar).toMatch(
      /ValueStream:\s*'valueStream' name=Id displayName=STRING '\{'\s*\(stages\+=Stage \| statements\+=\(StreamTargetStatement \| CommonStatement\)\)\*\s*'\}';/,
    );
    expect(grammar).toMatch(
      /Stage:\s*'stage' name=Id displayName=STRING \('\{'\s*statements\+=\(StreamTargetStatement \| CommonStatement\)\*\s*'\}'\)\?;/,
    );
    expect(grammar).toMatch(/StageStatement:\s*'stage' target=\[Stage:QualifiedName\];/);
    expect(grammar).toMatch(/TriggersStatement:\s*'triggers' targets\+=\[Process:QualifiedName\]/);
    expect(grammar).toMatch(
      /NotTriggersStatement:\s*'notTriggers' targets\+=\[Process:QualifiedName\]/,
    );
  });
});
