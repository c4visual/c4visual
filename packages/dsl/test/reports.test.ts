import { merge } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { ast, buildPartialModels, type LinkedWorkspace } from "../src/index.js";
import { type Built, build, elementOf, elementsOf } from "./build-helpers.js";
import { parse, parseOne, statement } from "./helpers.js";
import { link, only } from "./link-helpers.js";

// Reports (spec 1.1, ADR-0040): declared in a department block beside its measures, key
// `report:<id>` (global ids, as processes and measures), owned by the block's department; never
// `local`, never in the catalog. `system` accepts only systems, `measures` measures and
// `recipients` departments, roles and actors (C4V-REF-002 for any other kind).

const CATALOG = "catalog/systems.c4v";
const CONTROLLING = "departments/controlling/controlling.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

const SYSTEMS = `system bi "BI" {
  category bi
  owner controlling
  module planung "Planung"
}
actor hausbank "Hausbank"
`;

const MONATSBERICHT = `department controlling "Controlling" {
  role controller "Controller/in"
  local system liste "Kennzahlen.xlsx" {
    category spreadsheet
  }
  measure nettoumsatz "Nettoumsatz" { description "Fakturierter Nettowert." }
  report monatsbericht "Monatsbericht" {
    description "Kennzahlen des Vormonats."
    aliases "Monatsreport", "Monthly report"
    system bi
    measures nettoumsatz, umsatz
    measures nettoumsatz
    recipients geschaeftsfuehrung, controller
    recipients vertrieb.innendienst, hausbank
    trigger schedule "monatlich, 3. Werktag"
    tags "Finanzen"
  }
  report excel "Excel-Bericht" {
    system liste
    trigger ondemand
  }
  report leer "Leerer Bericht"
}
`;

const WORKSPACE = {
  [CATALOG]: SYSTEMS,
  [CONTROLLING]: MONATSBERICHT,
  "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v": `department geschaeftsfuehrung "GF" {}\n`,
  [VERTRIEB]: `department vertrieb "Vertrieb" {
  role innendienst "Innendienst"
  measure umsatz "Umsatz" { description "Auftragswert." }
}
`,
  "departments/vertrieb/more.c4v": `department vertrieb {\n  report wochenbericht "Wochenbericht"\n}\n`,
};

describe("report syntax (spec 1.1)", () => {
  test("a department block holds reports beside its measures, each statement a node", () => {
    const department = parseOne(MONATSBERICHT, ast.isDepartment);
    expect(department.reports.map((r) => [r.name, r.displayName])).toEqual([
      ["monatsbericht", "Monatsbericht"],
      ["excel", "Excel-Bericht"],
      ["leer", "Leerer Bericht"],
    ]);
    const [report] = department.reports;
    if (report === undefined) throw new Error("no report");
    expect(statement(report, ast.isSystemStatement).target.$refText).toBe("bi");
    expect(
      report.statements
        .filter(ast.isMeasuresStatement)
        .map((s) => s.targets.map((t) => t.$refText)),
    ).toEqual([["nettoumsatz", "umsatz"], ["nettoumsatz"]]);
    expect(
      report.statements
        .filter(ast.isRecipientsStatement)
        .map((s) => s.targets.map((t) => t.$refText)),
    ).toEqual([
      ["geschaeftsfuehrung", "controller"],
      ["vertrieb.innendienst", "hausbank"],
    ]);
    expect(statement(report, ast.isTriggerStatement)).toMatchObject({
      value: "schedule",
      schedule: "monatlich, 3. Werktag",
    });
    expect(statement(report, ast.isAliasesStatement).values).toEqual([
      "Monatsreport",
      "Monthly report",
    ]);
  });

  test("outside a department block, as `local` or inside a measure it is a syntax error", () => {
    for (const text of [
      `report r "R" {}`,
      `department d "D" { local report r "R" }`,
      `department d "D" { measure m "M" { report r "R" } }`,
      `department d "D" { process p "P" { report r "R" } }`,
    ]) {
      expect(
        parse(text).diagnostics.map((d) => d.code),
        text,
      ).toContain("C4V-SYN-001");
    }
  });
});

describe("report in the model (spec 1.1)", () => {
  let built: Built;
  beforeAll(async () => {
    built = await build(WORKSPACE);
  });

  test("every statement compiles into the report, owned by its department", () => {
    expect(built.workspace.diagnostics).toEqual([]);
    expect(elementOf(built, "report:monatsbericht", "report")).toEqual({
      kind: "report",
      key: "report:monatsbericht",
      id: "monatsbericht",
      name: "Monatsbericht",
      description: "Kennzahlen des Vormonats.",
      tags: ["Finanzen"],
      properties: {},
      department: "org:controlling",
      system: "element:bi",
      measures: ["measure:nettoumsatz", "measure:umsatz", "measure:nettoumsatz"],
      recipients: [
        "org:geschaeftsfuehrung",
        "role:controlling.controller",
        "role:vertrieb.innendienst",
        "element:hausbank",
      ],
      trigger: { kind: "schedule", schedule: "monatlich, 3. Werktag" },
      aliases: ["Monatsreport", "Monthly report"],
      provenance: expect.objectContaining({
        file: CONTROLLING,
        department: "org:controlling",
        local: false,
      }),
    });
  });

  test("a local tool keeps its department path; only the name is required", () => {
    expect(elementOf(built, "report:excel", "report")).toMatchObject({
      system: "element:controlling.liste",
      trigger: { kind: "ondemand" },
    });
    expect(elementOf(built, "report:leer", "report")).toEqual({
      kind: "report",
      key: "report:leer",
      id: "leer",
      name: "Leerer Bericht",
      tags: [],
      properties: {},
      department: "org:controlling",
      measures: [],
      recipients: [],
      aliases: [],
      provenance: expect.objectContaining({ file: CONTROLLING, local: false }),
    });
  });

  test("a contribution block's report belongs to its department; the key has no department", () => {
    const report = elementOf(built, "report:wochenbericht", "report");
    expect(report.department).toBe("org:vertrieb");
    expect(report.provenance).toMatchObject({ department: "org:vertrieb", local: false });
    expect(elementsOf(built).map((element) => element.key)).not.toContain(
      "report:vertrieb.wochenbericht",
    );
  });

  test("a report outside a department block or marked `local` is no element", async () => {
    const refused = await build({
      "catalog/berichte.c4v": `report r "R" {}\n`,
      [CONTROLLING]: `department controlling "Controlling" {\n  local report dso "DSO"\n}\n`,
    });
    expect(elementsOf(refused).filter((element) => element.kind === "report")).toEqual([]);
    expect(refused.workspace.diagnostics.map((d) => [d.code, d.source.file])).toEqual(
      expect.arrayContaining([
        ["C4V-SYN-001", "catalog/berichte.c4v"],
        ["C4V-SYN-001", CONTROLLING],
      ]),
    );
  });
});

describe("report checks", () => {
  let workspace: LinkedWorkspace;
  const found = (code: string) => workspace.diagnostics.filter((d) => d.code === code);
  beforeAll(async () => {
    workspace = await link({
      [CATALOG]: SYSTEMS,
      [CONTROLLING]: `department controlling "Controlling" {
  process abschluss "Monatsabschluss" {}
  report falsch "Falsch" {
    system bi.planung
    measures controlling
    recipients bi, werk_a
    trigger monthly
    system bi
  }
  report unbekannt "Unbekannt" {
    system fehlt
    measures fehlt
    recipients fehlt
  }
}
`,
      [VERTRIEB]: `department vertrieb "Vertrieb" {\n  report falsch "Doppelt"\n}\n`,
      "catalog/organization.c4v": `company c "C" {\n  site werk_a "Werk A"\n}\n`,
    });
  });

  test("a module, a department, a system or a site where the report expects others is C4V-REF-002", () => {
    expect(
      found("C4V-REF-002").map((d) => [
        d.params.reference,
        d.params.kind,
        d.params.keyword,
        d.params.expected,
        d.target,
      ]),
    ).toEqual([
      ["bi.planung", "module", "system", ["system"], "report:falsch"],
      ["controlling", "department", "measures", ["measure"], "report:falsch"],
      ["bi", "system", "recipients", ["department", "role", "actor"], "report:falsch"],
      ["werk_a", "site", "recipients", ["department", "role", "actor"], "report:falsch"],
    ]);
  });

  test("an unknown tool, measure or recipient is C4V-REF-001 and stays a dangling key", () => {
    expect(found("C4V-REF-001").map((d) => [d.params.reference, d.target])).toEqual([
      ["fehlt", "report:unbekannt"],
      ["fehlt", "report:unbekannt"],
      ["fehlt", "report:unbekannt"],
    ]);
    const report = buildPartialModels(workspace)
      .flatMap((partial) => partial.elements)
      .find((element) => element.key === "report:unbekannt");
    expect(report).toMatchObject({
      system: "element:fehlt",
      measures: ["measure:fehlt"],
      recipients: ["role:fehlt"],
    });
  });

  test("an unknown trigger is C4V-VAL-001 and dropped; a second system is C4V-SYN-002", () => {
    expect(found("C4V-VAL-001").map((d) => [d.params.value, d.target])).toEqual([
      ["monthly", "report:falsch"],
    ]);
    expect(only(workspace, "C4V-SYN-002")).toEqual([
      {
        code: "C4V-SYN-002",
        params: { keyword: "system" },
        at: `${CONTROLLING}:7:4`,
        target: "report:falsch",
      },
    ]);
    const report = buildPartialModels(workspace)
      .flatMap((partial) => partial.elements)
      .find((element) => element.provenance.file === CONTROLLING && element.kind === "report");
    expect(report).toMatchObject({ key: "report:falsch", system: "element:bi.planung" });
    expect(report).not.toHaveProperty("trigger");
  });

  test("the same report id in two departments is C4V-ID-001; beside a process id no clash", () => {
    const { diagnostics } = merge(buildPartialModels(workspace));
    expect(
      diagnostics
        .filter((d) => d.code === "C4V-ID-001")
        .map((d) => [d.target, d.params, d.source?.file]),
    ).toEqual([["report:falsch", { id: "report:falsch", file: CONTROLLING }, VERTRIEB]]);
    expect(diagnostics.map((d) => d.code)).not.toContain("C4V-ID-002");
  });
});
