import { beforeAll, describe, expect, test } from "vitest";
import {
  type DeclarationInfo,
  escapeMarkdown,
  HOVER_FACT_NAMES,
  type HoverLabels,
  hoverMarkdown,
} from "../src/lsp/index.js";
import { type LspWorkspace, lspWorkspace } from "./lsp-helpers.js";

// Hover: name, kind, key, owner, description and file of the declaration under the cursor
// or named by the reference (per dot-path segment), rendered by the injected formatter. Nothing
// for BPMN ids, keywords and unresolved references.

const files = {
  "catalog/systems.c4v": `
system <|>erp "SAP S/4HANA" {
  owner it
  description """
    Das führende ERP-System.
    Alle Werke.
    """
  module pps "Produktionsplanung"
}
system mes "MES" { owner itt }
interface erp_mes erp -> mes "Aufträge" { owner it }`,
  "catalog/data.c4v": `
masterData material "Materialstamm" {
  owner it
  group dispo "Disposition" { leading <|>erp.<|>pps }
}`,
  "departments/einkauf/einkauf.c4v": `
department einkauf "Einkauf" {
  role disponent "Disponent" { uses e<|>inkauf.tabelle }
}`,
  "departments/einkauf/tools.c4v": `
department einkauf {
  local system <|>tabelle "Lieferantenliste" { description "Excel auf dem Share" }
  process p2p "Beschaffung" {
    bpmn "p2p.bpmn"
    lane <|>Lane_Einkauf { role <|>disponent }
    step <|>Task_Bestellen { system erp }
  }
}`,
  "departments/it/it.c4v": `department it "IT" { }`,
};

let workspace: LspWorkspace;

beforeAll(async () => {
  // The formatter receives the facts; the JSON makes them visible to the assertions.
  workspace = await lspWorkspace(files, { formatHover: (info) => JSON.stringify(info) });
});

async function infoAt(file: string, n = 0): Promise<DeclarationInfo | undefined> {
  const hover = await workspace.hover(file, n);
  return hover === undefined ? undefined : (JSON.parse(hover) as DeclarationInfo);
}

describe("the injected formatter gets the declaration's facts", () => {
  test("on a declaration's identifier: name, kind, key, owner, description, file", async () => {
    expect(await infoAt("catalog/systems.c4v")).toEqual({
      name: "SAP S/4HANA",
      kind: "system",
      key: "element:erp",
      owner: { key: "org:it", name: "IT" },
      description: "Das führende ERP-System.\nAlle Werke.",
      file: "catalog/systems.c4v",
    });
  });

  test("on a reference, per dot-path segment", async () => {
    expect((await infoAt("catalog/data.c4v", 0))?.key).toBe("element:erp");
    expect(await infoAt("catalog/data.c4v", 1)).toEqual({
      name: "Produktionsplanung",
      kind: "module",
      key: "element:erp.pps",
      file: "catalog/systems.c4v",
    });
    // The department segment of a local path: the department's declaring block.
    expect(await infoAt("departments/einkauf/einkauf.c4v")).toEqual({
      name: "Einkauf",
      kind: "department",
      key: "org:einkauf",
      file: "departments/einkauf/einkauf.c4v",
    });
    expect(await infoAt("departments/einkauf/tools.c4v", 2)).toEqual({
      name: "Disponent",
      kind: "role",
      key: "role:einkauf.disponent",
      file: "departments/einkauf/einkauf.c4v",
    });
  });

  test("a local system's owner is its department, named by the declaring block", async () => {
    // tools.c4v holds a contribution (no display name); einkauf.c4v the declaration.
    expect(await infoAt("departments/einkauf/tools.c4v")).toEqual({
      name: "Lieferantenliste",
      kind: "system",
      key: "element:einkauf.tabelle",
      owner: { key: "org:einkauf", name: "Einkauf" },
      description: "Excel auf dem Share",
      file: "departments/einkauf/tools.c4v",
    });
  });

  test("a contribution's identifier names the department by its declaring block", async () => {
    // a.c4v sorts before einkauf.c4v and holds a contribution without a display name.
    const contributed = await lspWorkspace(
      {
        "departments/einkauf/a.c4v": "department <|>einkauf { }",
        "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" { }`,
      },
      { formatHover: (info) => JSON.stringify(info) },
    );
    const hover = await contributed.hover("departments/einkauf/a.c4v");
    expect(hover === undefined ? undefined : JSON.parse(hover)).toEqual({
      name: "Einkauf",
      kind: "department",
      key: "org:einkauf",
      file: "departments/einkauf/a.c4v",
    });
  });

  test("an unresolved owner keeps its text as key, without a name (as in the model)", async () => {
    await workspace.write("catalog/probe.c4v", `system <|>x "X" { owner itt }`);
    expect((await infoAt("catalog/probe.c4v"))?.owner).toEqual({ key: "org:itt" });
    await workspace.remove("catalog/probe.c4v");
  });

  test("a lone `owner` (no reference parsed): the owner falls back as in the model", async () => {
    await workspace.write("catalog/probe.c4v", `system <|>x "X" {\n  owner\n}`);
    expect(await infoAt("catalog/probe.c4v")).toMatchObject({ key: "element:x" });
    expect((await infoAt("catalog/probe.c4v"))?.owner).toBeUndefined();
    await workspace.remove("catalog/probe.c4v");
    const local = "departments/einkauf/probe.c4v";
    await workspace.write(
      local,
      'department einkauf {\n  local system <|>y "Y" {\n    owner\n  }\n}',
    );
    expect((await infoAt(local))?.owner).toEqual({ key: "org:einkauf", name: "Einkauf" });
    await workspace.remove(local);
  });

  test("no hover on BPMN ids (lanes, steps)", async () => {
    expect(await workspace.hover("departments/einkauf/tools.c4v", 1)).toBeUndefined();
    expect(await workspace.hover("departments/einkauf/tools.c4v", 3)).toBeUndefined();
  });

  test("no hover on keywords, strings and unresolved references", async () => {
    await workspace.write("catalog/probe.c4v", `sys<|>tem x "<|>X" { owner i<|>tt }`);
    for (const n of [0, 1, 2]) {
      expect(await workspace.hover("catalog/probe.c4v", n), `marker ${n}`).toBeUndefined();
    }
    await workspace.remove("catalog/probe.c4v");
  });
});

describe("hoverMarkdown", () => {
  const info: DeclarationInfo = {
    name: "SAP S/4HANA [Produktiv]",
    kind: "system",
    key: "element:erp",
    owner: { key: "org:it", name: "IT & Orga" },
    description: "Das *führende* System.\nAlle Werke.",
    file: "catalog/systems.c4v",
  };

  test("without labels (the default formatter): no words, free text escaped", async () => {
    expect(hoverMarkdown(info)).toBe(
      [
        "**SAP S/4HANA \\[Produktiv\\]** `system`",
        "Das \\*führende\\* System\\.  \nAlle Werke\\.",
        "`element:erp`  \nIT \\& Orga `org:it`  \ncatalog/systems\\.c4v",
      ].join("\n\n"),
    );
  });

  test("with labels in the UI language, a translated kind, no owner or description", () => {
    const labels: HoverLabels = {
      key: "Schlüssel",
      owner: "Verantwortlich",
      file: "Datei",
      facts: Object.fromEntries(
        HOVER_FACT_NAMES.map((name) => [name, name]),
      ) as HoverLabels["facts"],
      kind: (keyword) => (keyword === "module" ? "Modul" : keyword),
    };
    expect(
      hoverMarkdown(
        { name: "PPS", kind: "module", key: "element:erp.pps", file: "catalog/systems.c4v" },
        labels,
      ),
    ).toBe("**PPS** Modul\n\nSchlüssel: `element:erp.pps`  \nDatei: catalog/systems\\.c4v");
    expect(hoverMarkdown(info, labels)).toContain("Verantwortlich: IT \\& Orga `org:it`");
  });

  test("is the default formatter of the services", async () => {
    const plain = await lspWorkspace({ "catalog/systems.c4v": `system <|>erp "ERP" { }` });
    expect(await plain.hover("catalog/systems.c4v")).toBe(
      hoverMarkdown({
        name: "ERP",
        kind: "system",
        key: "element:erp",
        file: "catalog/systems.c4v",
      }),
    );
  });

  test("escapeMarkdown leaves letters, digits and spaces alone", () => {
    expect(escapeMarkdown("Werk B 2")).toBe("Werk B 2");
    expect(escapeMarkdown("<b>`x`</b>")).toBe("\\<b\\>\\`x\\`\\</b\\>");
  });
});

// Spec 1.1: what a measure, a report and a field add to their hover.
describe("measures, reports and fields add their facts", () => {
  let kpis: LspWorkspace;
  const DATA = "catalog/data.c4v";
  const CONTROLLING = "departments/controlling/controlling.c4v";

  beforeAll(async () => {
    kpis = await lspWorkspace(
      {
        "catalog/systems.c4v": `system erp "ERP"\nsystem crm "CRM"\nsystem bi "BI"`,
        [DATA]: `
masterData kunde "Kundenstamm" {
  group allgemein "Allgemeine Daten" {
    leading crm
    field <|>nummer "Kundennummer" { key  type text }
  }
}
masterData material "Materialstamm" { leading erp  field <|>nr "Materialnummer" { key } }
transactionData rechnung "Ausgangsrechnung" {
  origin erp
  field <|>auftraggeber "Auftraggeber" { references kunde }
  field waehrung "Währung" { type code }
  field <|>netto "Nettowert" { type amount  unit waehrung }
}`,
        [CONTROLLING]: `
department controlling "Controlling" {
  measure <|>umsatz "Nettoumsatz" {
    description "Fakturierter Nettowert."
    unit "EUR"
    from rechnung.netto
    aggregation sum
  }
  measure <|>wert "Wert" { unit rechnung.waehrung }
  measure <|>quote "Quote" { }
  report <|>monat "Monatsbericht" { system bi  measures umsatz, quote  measures umsatz }
  report <|>leer "Leer" { system nichts  measures fehlt }
}`,
      },
      { formatHover: (info) => JSON.stringify(info) },
    );
  });

  async function factsAt(file: string, n: number): Promise<DeclarationInfo | undefined> {
    const hover = await kpis.hover(file, n);
    return hover === undefined ? undefined : (JSON.parse(hover) as DeclarationInfo);
  }

  test("a measure: its definition, owner, unit and aggregation", async () => {
    expect(await factsAt(CONTROLLING, 0)).toEqual({
      name: "Nettoumsatz",
      kind: "measure",
      key: "measure:umsatz",
      owner: { key: "org:controlling", name: "Controlling" },
      description: "Fakturierter Nettowert.",
      facts: [
        { name: "unit", values: [{ text: "EUR" }] },
        { name: "aggregation", values: [{ code: "sum" }] },
      ],
      file: CONTROLLING,
    });
    // A unit from a field: the path as written; no facts without statements.
    expect((await factsAt(CONTROLLING, 1))?.facts).toEqual([
      { name: "unit", values: [{ code: "rechnung.waehrung" }] },
    ]);
    expect((await factsAt(CONTROLLING, 2))?.facts).toBeUndefined();
  });

  test("a report: its tool and KPIs, each once; unresolved ones are left out", async () => {
    expect((await factsAt(CONTROLLING, 3))?.facts).toEqual([
      { name: "tool", values: [{ key: "element:bi", name: "BI" }] },
      {
        name: "measures",
        values: [
          { key: "measure:umsatz", name: "Nettoumsatz" },
          { key: "measure:quote", name: "Quote" },
        ],
      },
    ]);
    expect((await factsAt(CONTROLLING, 3))?.owner).toEqual({
      key: "org:controlling",
      name: "Controlling",
    });
    expect((await factsAt(CONTROLLING, 4))?.facts).toBeUndefined();
  });

  test("a field: type, key flag, reference, the group's leading system or the origin", async () => {
    expect(await factsAt(DATA, 0)).toEqual({
      name: "Kundennummer",
      kind: "field",
      key: "field:kunde.nummer",
      facts: [
        { name: "type", values: [{ code: "text" }] },
        { name: "keyField", values: [] },
        { name: "leading", values: [{ key: "element:crm", name: "CRM" }] },
      ],
      file: DATA,
    });
    // The implicit group of a masterData without groups leads at object level.
    expect((await factsAt(DATA, 1))?.facts).toEqual([
      { name: "keyField", values: [] },
      { name: "leading", values: [{ key: "element:erp", name: "ERP" }] },
    ]);
    expect((await factsAt(DATA, 2))?.facts).toEqual([
      { name: "references", values: [{ key: "data:kunde", name: "Kundenstamm" }] },
      { name: "origin", values: [{ key: "element:erp", name: "ERP" }] },
    ]);
    expect((await factsAt(DATA, 3))?.facts?.map((fact) => fact.name)).toEqual(["type", "origin"]);
  });
});

describe("hoverMarkdown of the kinds' facts", () => {
  const info: DeclarationInfo = {
    name: "Nettoumsatz",
    kind: "measure",
    key: "measure:umsatz",
    facts: [
      { name: "unit", values: [{ text: "EUR [netto]" }] },
      { name: "aggregation", values: [{ code: "sum" }] },
      { name: "keyField", values: [] },
      {
        name: "measures",
        values: [{ key: "measure:a", name: "A & B" }, { key: "measure:b" }],
      },
    ],
    file: "departments/controlling/c.c4v",
  };

  test("without labels: each fact named by its DSL statement, before the key", () => {
    expect(hoverMarkdown(info).split("\n\n")[1]).toBe(
      [
        "`unit` EUR \\[netto\\]",
        "`aggregation` `sum`",
        "`key`",
        "`measures` A \\& B `measure:a`, `measure:b`",
        "`measure:umsatz`",
        "departments/controlling/c\\.c4v",
      ].join("  \n"),
    );
  });

  test("with labels: the fact's word, a flag alone", () => {
    const facts = Object.fromEntries(HOVER_FACT_NAMES.map((name) => [name, `L-${name}`]));
    const labels = {
      key: "Schlüssel",
      owner: "Eigentümer",
      file: "Datei",
      facts: facts as HoverLabels["facts"],
    };
    const lines = hoverMarkdown(info, labels).split("\n\n")[1]?.split("  \n");
    expect(lines?.slice(0, 4)).toEqual([
      "L\\-unit: EUR \\[netto\\]",
      "L\\-aggregation: `sum`",
      "L\\-keyField",
      "L\\-measures: A \\& B `measure:a`, `measure:b`",
    ]);
  });
});
