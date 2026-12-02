import { merge } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { ast, buildPartialModels, type LinkedWorkspace } from "../src/index.js";
import { at, type Built, build, elementOf, elementsOf } from "./build-helpers.js";
import { parse, parseOne, statement } from "./helpers.js";
import { link, only } from "./link-helpers.js";

// Measures (KPIs, spec 1.1, ADR-0040): declared in a department block beside its processes, key
// `measure:<id>` (global ids, as processes), owned by the block's department; never `local`,
// never in the catalog.

const CONTROLLING = "departments/controlling/controlling.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

const NETTOUMSATZ = `department controlling "Controlling" {
  measure nettoumsatz "Nettoumsatz" {
    description "Fakturierter Nettowert nach Gutschriften."
    aliases "Umsatz", "Net sales"
    unit "EUR"
    direction up
    target "+5 % gegenüber dem Vorjahr"
    caveat "Gutschriften sind negative Positionen."
    caveat "Ohne Intercompany."
    question "Wie hoch war der Nettoumsatz im letzten Quartal?"
    tags "Finanzen"
  }
  measure liefertreue "Liefertreue"
}
`;

describe("measure syntax (spec 1.1)", () => {
  test("a department block holds measures beside its processes, each statement a node", () => {
    const department = parseOne(NETTOUMSATZ, ast.isDepartment);
    expect(department.measures.map((m) => [m.name, m.displayName])).toEqual([
      ["nettoumsatz", "Nettoumsatz"],
      ["liefertreue", "Liefertreue"],
    ]);
    const [measure] = department.measures;
    if (measure === undefined) throw new Error("no measure");
    expect(statement(measure, ast.isUnitStatement).value).toBe("EUR");
    expect(statement(measure, ast.isDirectionStatement).value).toBe("up");
    expect(statement(measure, ast.isTargetStatement).value).toBe("+5 % gegenüber dem Vorjahr");
    expect(statement(measure, ast.isAliasesStatement).values).toEqual(["Umsatz", "Net sales"]);
    expect(measure.statements.filter(ast.isCaveatStatement).map((s) => s.value)).toEqual([
      "Gutschriften sind negative Positionen.",
      "Ohne Intercompany.",
    ]);
    expect(statement(measure, ast.isQuestionStatement).value).toBe(
      "Wie hoch war der Nettoumsatz im letzten Quartal?",
    );
  });

  test("outside a department block, as `local` or inside a process it is a syntax error", () => {
    for (const text of [
      `measure m "M" {}`,
      `department d "D" { local measure m "M" }`,
      `department d "D" { process p "P" { measure m "M" } }`,
    ]) {
      expect(
        parse(text).diagnostics.map((d) => d.code),
        text,
      ).toContain("C4V-SYN-001");
    }
  });
});

describe("measure in the model (spec 1.1)", () => {
  let built: Built;
  beforeAll(async () => {
    built = await build({
      [CONTROLLING]: NETTOUMSATZ,
      [VERTRIEB]: `department vertrieb "Vertrieb" {}\n`,
      "departments/vertrieb/more.c4v": `department vertrieb {\n  measure umsatz "Umsatz"\n}\n`,
    });
  });

  test("every statement compiles into the measure, owned by its department", () => {
    expect(built.workspace.diagnostics).toEqual([]);
    const measure = elementOf(built, "measure:nettoumsatz", "measure");
    expect(measure).toEqual({
      kind: "measure",
      key: "measure:nettoumsatz",
      id: "nettoumsatz",
      name: "Nettoumsatz",
      description: "Fakturierter Nettowert nach Gutschriften.",
      tags: ["Finanzen"],
      properties: {},
      department: "org:controlling",
      unit: "EUR",
      direction: "up",
      targetValue: "+5 % gegenüber dem Vorjahr",
      aliases: ["Umsatz", "Net sales"],
      caveats: ["Gutschriften sind negative Positionen.", "Ohne Intercompany."],
      questions: ["Wie hoch war der Nettoumsatz im letzten Quartal?"],
      by: [],
      where: [],
      provenance: expect.objectContaining({
        file: CONTROLLING,
        department: "org:controlling",
        local: false,
      }),
    });
    expect(at(measure.provenance.selectionRange)).toBe("1:10-1:21");
  });

  test("only the name is required: lists are present, absent scalars omitted", () => {
    expect(elementOf(built, "measure:liefertreue", "measure")).toEqual({
      kind: "measure",
      key: "measure:liefertreue",
      id: "liefertreue",
      name: "Liefertreue",
      tags: [],
      properties: {},
      department: "org:controlling",
      aliases: [],
      caveats: [],
      questions: [],
      by: [],
      where: [],
      provenance: expect.objectContaining({ file: CONTROLLING, local: false }),
    });
  });

  test("a contribution block's measure belongs to its department; the key has no department", () => {
    const measure = elementOf(built, "measure:umsatz", "measure");
    expect(measure.department).toBe("org:vertrieb");
    expect(measure.provenance).toMatchObject({ department: "org:vertrieb", local: false });
    expect(elementsOf(built).map((element) => element.key)).not.toContain(
      "measure:vertrieb.umsatz",
    );
  });

  test("a measure outside a department block or marked `local` is no element", async () => {
    const refused = await build({
      "catalog/kpi.c4v": `measure umsatz "Umsatz" {}\n`,
      [CONTROLLING]: `department controlling "Controlling" {\n  local measure dso "DSO"\n}\n`,
    });
    expect(elementsOf(refused).filter((element) => element.kind === "measure")).toEqual([]);
    expect(refused.workspace.diagnostics.map((d) => [d.code, d.source.file])).toEqual(
      expect.arrayContaining([
        ["C4V-SYN-001", "catalog/kpi.c4v"],
        ["C4V-SYN-001", CONTROLLING],
      ]),
    );
  });
});

describe("measure checks", () => {
  let workspace: LinkedWorkspace;
  beforeAll(async () => {
    workspace = await link({
      [CONTROLLING]: `department controlling "Controlling" {
  measure dso "DSO" {
    direction dwn
    unit "Tage"
    unit "Wochen"
  }
}
`,
      [VERTRIEB]: `department vertrieb "Vertrieb" {\n  measure dso "Forderungslaufzeit"\n}\n`,
    });
  });

  test("a direction outside up and down is C4V-VAL-001 with a suggestion, and is dropped", () => {
    expect(only(workspace, "C4V-VAL-001")).toEqual([
      {
        code: "C4V-VAL-001",
        params: {
          value: "dwn",
          keyword: "direction",
          expected: ["up", "down"],
          suggestion: "down",
        },
        at: `${CONTROLLING}:2:14`,
        target: "measure:dso",
      },
    ]);
    const measure = buildPartialModels(workspace)
      .flatMap((partial) => partial.elements)
      .find((element) => element.provenance.file === CONTROLLING && element.kind === "measure");
    expect(measure).toMatchObject({ key: "measure:dso", unit: "Tage" });
    expect(measure).not.toHaveProperty("direction");
  });

  test("a second unit is C4V-SYN-002; the same id in two departments is C4V-ID-001", () => {
    expect(only(workspace, "C4V-SYN-002")).toEqual([
      {
        code: "C4V-SYN-002",
        params: { keyword: "unit" },
        at: `${CONTROLLING}:4:4`,
        target: "measure:dso",
      },
    ]);
    const { diagnostics } = merge(buildPartialModels(workspace));
    expect(diagnostics.map((d) => [d.code, d.target, d.params, d.source?.file])).toEqual([
      ["C4V-ID-001", "measure:dso", { id: "measure:dso", file: CONTROLLING }, VERTRIEB],
    ]);
  });

  test("a measure id beside a process, a role and a department of the same id is no clash", async () => {
    const clean = await link({
      [CONTROLLING]: `department controlling "Controlling" {
  role controlling "Controller"
  process controlling "Controlling" {}
  measure controlling "Controlling"
}
`,
    });
    expect(clean.diagnostics).toEqual([]);
    const keys = buildPartialModels(clean).flatMap((p) => p.elements.map((e) => e.key));
    expect(keys).toEqual([
      "org:controlling",
      "role:controlling.controlling",
      "process:controlling",
      "measure:controlling",
    ]);
  });
});
