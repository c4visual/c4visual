import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, test } from "vitest";
import { isRenameFailure, type LinkedWorkspace, renameDeclaration } from "../src/index.js";
import type { DeclarationInfo } from "../src/lsp/index.js";
import { buildClean, elementOf } from "./build-helpers.js";
import { roundTrip } from "./edit-helpers.js";
import { link, linkClean, only, targets } from "./link-helpers.js";
import { type LspWorkspace, lspWorkspace } from "./lsp-helpers.js";

// The targets of value streams and stages (spec 1.4, ADR-0043 update 2026-12-12): `expects`,
// `avoids` and `guideline`, their linking and checks, the builder, the language server and the
// rename. The finding C4V-VS-010 and the „Zielbild“ score are @c4visual/model's.

const SYSTEMS = "catalog/systems.c4v";
const STREAMS = "catalog/value-streams.c4v";

const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: [
    'system erp "ERP" {',
    "  category erp",
    '  module vertrieb "Vertrieb"',
    "}",
    'system crm "CRM" { category crm }',
    'system excel "Excel" { category spreadsheet }',
    'system mail "Outlook" { category office }',
    "",
  ].join("\n"),
  [STREAMS]: [
    'valueStream o2c "Order-to-Cash" {',
    "  expects category erp, crm",
    "  expects category erp",
    "  avoids category spreadsheet, office",
    '  guideline "Kundendaten werden nur im CRM gepflegt, Aufträge nur im ERP."',
    '  guideline """',
    "    Angebote entstehen im CRM.",
    '    """',
    '  stage angebot "Angebot" { expects category crm }',
    '  stage auftrag "Auftrag" {',
    "    expects system erp",
    "    avoids system mail, excel",
    '    guideline "Kein Auftrag per E-Mail."',
    "  }",
    '  stage versand "Versand"',
    "}",
    "",
  ].join("\n"),
};

describe("linking (spec §4)", () => {
  let linked: LinkedWorkspace;
  beforeAll(async () => {
    linked = await linkClean(FILES);
  });

  test("`expects system` and `avoids system` resolve catalog systems", () => {
    expect(targets(linked, STREAMS, "erp")).toEqual(["element:erp"]);
    expect(targets(linked, STREAMS, "mail")).toEqual(["element:mail"]);
    expect(targets(linked, STREAMS, "excel")).toEqual(["element:excel"]);
  });
});

describe("the AST → model builder", () => {
  test("the targets of a value stream and its stages, each entry once, in written order", async () => {
    const built = await buildClean(FILES);
    expect(elementOf(built, "valueStream:o2c", "valueStream")).toMatchObject({
      expectsCategories: ["erp", "crm"],
      expectsSystems: [],
      avoidsCategories: ["spreadsheet", "office"],
      avoidsSystems: [],
      guidelines: [
        "Kundendaten werden nur im CRM gepflegt, Aufträge nur im ERP.",
        "Angebote entstehen im CRM.",
      ],
    });
    expect(elementOf(built, "stage:o2c.angebot", "stage")).toMatchObject({
      expectsCategories: ["crm"],
      expectsSystems: [],
      avoidsCategories: [],
      avoidsSystems: [],
      guidelines: [],
    });
    expect(elementOf(built, "stage:o2c.auftrag", "stage")).toMatchObject({
      expectsCategories: [],
      expectsSystems: ["element:erp"],
      avoidsSystems: ["element:mail", "element:excel"],
      guidelines: ["Kein Auftrag per E-Mail."],
    });
    expect(elementOf(built, "stage:o2c.versand", "stage")).toMatchObject({
      expectsCategories: [],
      expectsSystems: [],
      avoidsCategories: [],
      avoidsSystems: [],
      guidelines: [],
    });
  });

  test("a repeated guideline counts once (#432)", async () => {
    const built = await buildClean({
      [SYSTEMS]: FILES[SYSTEMS] ?? "",
      [STREAMS]:
        'valueStream v "V" {\n  guideline "G"\n  guideline "G"\n  stage a "A" { guideline "G" }\n}\n',
    });
    expect(elementOf(built, "valueStream:v", "valueStream")).toMatchObject({ guidelines: ["G"] });
  });
});

describe("checks", () => {
  const stream = (body: string) =>
    link({ [SYSTEMS]: FILES[SYSTEMS] ?? "", [STREAMS]: `valueStream v "V" {\n  ${body}\n}\n` });

  test("an unknown system is C4V-REF-001, a module or an actor C4V-REF-002", async () => {
    expect(only(await stream("expects system sap"), "C4V-REF-001")).toMatchObject([
      { params: { reference: "sap" }, target: "valueStream:v" },
    ]);
    expect(only(await stream("avoids system erp.vertrieb"), "C4V-REF-002")).toMatchObject([
      { params: { reference: "erp.vertrieb", keyword: "avoids", kind: "module" } },
    ]);
    expect(only(await stream("expects system o2c"), "C4V-REF-001")).toHaveLength(1);
  });

  test("a category close to a known one is C4V-VAL-002 at the value, per value", async () => {
    const linked = await stream('stage a "A" { expects category crm, scda, hausintern, cam }');
    expect(only(linked, "C4V-VAL-002")).toEqual([
      {
        code: "C4V-VAL-002",
        params: { value: "scda", suggestion: "scada" },
        at: `${STREAMS}:1:38`,
        target: "stage:v.a",
      },
    ]);
    expect(only(await stream("avoids category spredsheet"), "C4V-VAL-002")).toMatchObject([
      { params: { value: "spredsheet", suggestion: "spreadsheet" } },
    ]);
  });

  test("the statements belong to value streams and stages only", async () => {
    const process = await link({
      "departments/vertrieb/vertrieb.c4v":
        'department vertrieb "V" {\n  process p "P" {\n    expects category erp\n  }\n}\n',
    });
    expect(process.diagnostics.map(({ code }) => code)).toContain("C4V-SYN-001");
    const system = await link({ [SYSTEMS]: 'system s "S" {\n  guideline "G"\n}\n' });
    expect(system.diagnostics.map(({ code }) => code)).toContain("C4V-SYN-001");
  });
});

describe("the soft keywords stay identifiers (spec §2, spec 1.4)", () => {
  test("as ids, references, values and properties keys, without findings", async () => {
    const built = await buildClean({
      [SYSTEMS]: [
        'system expects "Erwartet" {',
        "  category avoids",
        '  properties { guideline "frei"  expects "ja" }',
        "}",
        'actor guideline "Leitlinie" { uses expects }',
        "",
      ].join("\n"),
      [STREAMS]: [
        'valueStream avoids "Gemieden" {',
        "  expects system expects",
        "  avoids category guideline",
        '  stage expects "Erwartet" { avoids system expects }',
        "}",
        "",
      ].join("\n"),
    });
    expect(elementOf(built, "element:expects", "system").category).toBe("avoids");
    expect(elementOf(built, "valueStream:avoids", "valueStream")).toMatchObject({
      expectsSystems: ["element:expects"],
      avoidsCategories: ["guideline"],
    });
    expect(elementOf(built, "stage:avoids.expects", "stage").avoidsSystems).toEqual([
      "element:expects",
    ]);
  });
});

describe("the language server", () => {
  let workspace: LspWorkspace;
  beforeAll(async () => {
    workspace = await lspWorkspace(
      {
        [SYSTEMS]: FILES[SYSTEMS] ?? "",
        [STREAMS]: [
          'valueStream o<|>2c "Order-to-Cash" {',
          "  expects category erp, crm",
          "  avoids system ex<|>cel",
          '  stage auf<|>trag "Auftrag" { expects system erp }',
          "}",
          "",
        ].join("\n"),
      },
      { formatHover: (info) => JSON.stringify(info) },
    );
  });

  test("hover: a value stream and a stage list their own target; a system its declaration", async () => {
    const info = async (n: number) =>
      JSON.parse((await workspace.hover(STREAMS, n)) ?? "{}") as DeclarationInfo;
    expect((await info(0)).facts).toEqual([
      { name: "expects", values: [{ code: "erp" }, { code: "crm" }] },
      { name: "avoids", values: [{ key: "element:excel", name: "Excel" }] },
    ]);
    expect((await info(2)).facts).toEqual([
      { name: "expects", values: [{ key: "element:erp", name: "ERP" }] },
    ]);
    expect(await info(1)).toMatchObject({ kind: "system", key: "element:excel" });
  });

  test("go to definition of an avoided system", async () => {
    expect(await workspace.definition(STREAMS, 1)).toEqual([`${SYSTEMS}:6 excel`]);
  });

  test("completion: the known categories at `category`, the systems at `system`", async () => {
    const labelsAt = async (statement: string) => {
      await workspace.write(STREAMS, `valueStream v "V" {\n  ${statement}\n}\n`);
      return (await workspace.completion(STREAMS, 0)).map((item) => item.label);
    };
    expect(await labelsAt("expects category <|>")).toEqual(
      expect.arrayContaining(["erp", "crm", "spreadsheet", "office"]),
    );
    const systems = await labelsAt("avoids system <|>");
    expect(systems).toEqual(expect.arrayContaining(["erp", "crm", "excel", "mail"]));
    expect(await labelsAt("<|>")).toEqual(
      expect.arrayContaining(["stage", "expects", "avoids", "guideline"]),
    );
  });
});

describe("F2 rename (invariant 3)", () => {
  test("a system rewrites every `expects system` and `avoids system` naming it", async () => {
    const { files, edit } = await roundTrip(
      FILES,
      async (linked) => {
        const result = await renameDeclaration(linked, "element:excel", "tabellen");
        if (isRenameFailure(result)) throw new Error(JSON.stringify(result));
        return result;
      },
      { idempotent: false },
    );
    expect(files[STREAMS]).toContain("    avoids system mail, tabellen\n");
    expect(edit.renamedKeys).toEqual({ "element:excel": "element:tabellen" });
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

  test("the target statements of spec 1.4", () => {
    expect(summary).toContain(
      'Target          = ( "expects" | "avoids" ) ( "category" Value { "," Value } | "system" RefList )',
    );
    expect(summary).toContain('| "guideline" ( STRING | TEXT_BLOCK ) ;');
    expect(summary).toContain(
      "| value stream and stage `expects system`, `avoids system` | system (spec 1.4) |",
    );
    expect(grammar).toMatch(
      /StreamTargetStatement:\s*ExpectsStatement \| AvoidsStatement \| GuidelineStatement;/,
    );
    expect(grammar).toMatch(/GuidelineStatement:\s*'guideline' value=\(STRING \| TEXT_BLOCK\);/);
  });
});
