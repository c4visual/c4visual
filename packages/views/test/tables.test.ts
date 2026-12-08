import { elementsOfKind } from "@c4visual/model";
import {
  deriveInterfaceCatalog,
  deriveProcessSystemMatrix,
  filterInterfaceCatalog,
  filterProcessSystemMatrix,
  guardCsvFormula,
  type InterfaceCatalogFilter,
  interfaceDepartment,
  processSystemTotals,
  tableCsv,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { finding, iface, model, module, process, system } from "./builders";
import { exampleDiagnostics, exampleElements, exampleModel, exampleStepSequences } from "./example";

// The two tables of "Architektur": the interface catalogue and the process × system
// matrix, derived from the example (examples/muster-fertigung as test/example.ts mirrors it),
// and the CSV text of their downloads.

function catalog() {
  return deriveInterfaceCatalog(exampleModel(), exampleDiagnostics());
}

function matrix() {
  return deriveProcessSystemMatrix(exampleModel(), { stepSequences: exampleStepSequences() });
}

describe("interface catalogue", () => {
  test("one row per interface: the landscape's KPIs (20 interfaces, 2 manual)", () => {
    const { rows } = catalog();
    const interfaces = elementsOfKind(exampleModel(), "interface");
    expect(rows).toHaveLength(20);
    expect(rows).toHaveLength(interfaces.length);
    expect(rows.filter((row) => row.manual)).toHaveLength(2);
    expect(
      rows
        .filter((row) => row.manual)
        .map((row) => row.interface)
        .sort(),
    ).toEqual(interfaces.filter((item) => item.protocol === "manual").map((item) => item.key));
    expect(rows.filter((row) => row.local).map((row) => row.interface)).toEqual([
      "interface:einkauf.erp_bewertung",
    ]);
  });

  test("rows are sorted by name, then key", () => {
    const { rows } = catalog();
    const names = rows.map((row) => row.name);
    expect(names).toEqual([...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
    expect(names.slice(0, 2)).toEqual(["Artikel und Preise (Excel-Export)", "BDE-Buchungen"]);
    // Three interfaces share the name "Maschinendaten": they follow in key order.
    expect(rows.filter((row) => row.name === "Maschinendaten").map((row) => row.interface)).toEqual(
      ["interface:cnc_01_edge", "interface:cnc_02_edge", "interface:edge_mes"],
    );
    // A page orders by its locale: the comparison is a parameter.
    const reversed = deriveInterfaceCatalog(exampleModel(), [], (a, b) => (a < b ? 1 : -1));
    expect(reversed.rows[0]?.name).toBe("Warenbewegungen");
  });

  test("a row says between what, carrying what, by which means", () => {
    const row = catalog().rows.find((r) => r.interface === "interface:erp_mes_fa");
    expect(row).toEqual({
      interface: "interface:erp_mes_fa",
      name: "Fertigungsaufträge",
      from: "element:erp",
      to: "element:mes",
      fromSystem: "element:erp",
      toSystem: "element:mes",
      bidirectional: false,
      carries: [
        "data:fertigungsauftrag",
        "data:material",
        "data:arbeitsplan",
        "data:stueckliste.fertigung",
      ],
      protocol: "rest",
      manual: false,
      format: "json",
      trigger: { kind: "schedule", schedule: "alle 15 Minuten" },
      owner: "org:it",
      local: false,
      findings: { error: 0, warning: 0, info: 0 },
      declaredAt: row?.declaredAt,
    });
    expect(row?.declaredAt.file).toEqual(expect.any(String));
    const cad = catalog().rows.find((r) => r.interface === "interface:cad_plm");
    expect(cad?.bidirectional).toBe(true);
    expect(cad?.format).toBeUndefined();
  });

  test("a local interface: its department is the owner; findings counted per severity", () => {
    const row = catalog().rows.find((r) => r.interface === "interface:einkauf.erp_bewertung");
    expect(row).toMatchObject({
      local: true,
      manual: true,
      owner: "org:einkauf",
      department: "org:einkauf",
      to: "element:einkauf.lieferantenbewertung",
      findings: { error: 0, warning: 1, info: 1 },
      severity: "warning",
      codes: ["C4V-IF-002", "C4V-LOC-001"],
    });
    const bypass = catalog().rows.find((r) => r.interface === "interface:sps_erp_direkt");
    expect(bypass).toMatchObject({
      findings: { error: 0, warning: 1, info: 0 },
      severity: "warning",
      codes: ["C4V-OT-001"],
    });
    // A catalog interface without an owner is filed under no department.
    const cnc = catalog().rows.find((r) => r.interface === "interface:cnc_01_edge");
    expect(cnc?.owner).toBeUndefined();
    expect(cnc === undefined ? "?" : interfaceDepartment(cnc)).toBeUndefined();
    expect(cnc?.severity).toBeUndefined();
    expect(cnc?.codes).toBeUndefined();
  });

  test("endpoints inside a system collapse to it for the from/to filters", () => {
    const built = model(
      system("erp"),
      module("erp.fibu", { name: "Finanzbuchhaltung" }),
      system("dms"),
      iface("belege", "erp.fibu", "dms"),
    );
    const { rows, refs } = deriveInterfaceCatalog(built);
    expect(rows[0]).toMatchObject({
      from: "element:erp.fibu",
      fromSystem: "element:erp",
      to: "element:dms",
      toSystem: "element:dms",
    });
    expect(refs["element:erp.fibu"]).toEqual({
      kind: "module",
      name: "Finanzbuchhaltung",
      system: "element:erp",
    });
    expect(Object.keys(refs)).toEqual(["element:dms", "element:erp", "element:erp.fibu"]);
  });

  test("refs name every endpoint, data (a group's object too), owner and department", () => {
    const { refs } = catalog();
    expect(refs["data:material.vertrieb"]?.kind).toBe("attributeGroup");
    expect(refs["data:material"]?.name).toBe("Materialstamm");
    expect(refs["org:einkauf"]?.name).toBe("Einkauf");
    expect(refs["element:einkauf.lieferantenbewertung"]?.kind).toBe("system");
    expect(Object.keys(refs)).toEqual([...Object.keys(refs)].sort());
  });

  test("objects: every carried attribute group with its master-data object, in key order", () => {
    const { objects, rows } = catalog();
    expect(objects["data:material.vertrieb"]).toBe("data:material");
    expect(objects["data:kunde.kontakt"]).toBe("data:kunde");
    // An object carried as a whole, and transaction data, have no entry.
    expect(objects["data:material"]).toBeUndefined();
    const carried = new Set(rows.flatMap((row) => row.carries));
    const groups = [...carried].filter(
      (key) => exampleModel().elements[key]?.kind === "attributeGroup",
    );
    expect(Object.keys(objects)).toEqual(groups.sort());
  });

  test("the derivation is deterministic and independent of the element order", () => {
    const reversed = model(...[...exampleElements()].reverse());
    expect(deriveInterfaceCatalog(reversed, [...exampleDiagnostics()].reverse())).toEqual(
      catalog(),
    );
    expect(JSON.parse(JSON.stringify(catalog()))).toEqual(catalog());
  });
});

describe("interface catalogue filters", () => {
  const shown = (filter: InterfaceCatalogFilter) =>
    filterInterfaceCatalog(catalog(), filter).map((row) => row.interface);

  test("no filter keeps every row in order", () => {
    expect(filterInterfaceCatalog(catalog(), {})).toEqual(catalog().rows);
  });

  test("only manual, only local, only with findings", () => {
    expect(shown({ manual: true })).toEqual([
      "interface:erp_webshop_preise",
      "interface:einkauf.erp_bewertung",
    ]);
    expect(shown({ local: true })).toEqual(["interface:einkauf.erp_bewertung"]);
    expect(shown({ findings: true })).toEqual([
      "interface:erp_webshop_preise",
      "interface:sps_erp_direkt",
      "interface:einkauf.erp_bewertung",
    ]);
    expect(shown({ manual: true, local: true, findings: true })).toEqual([
      "interface:einkauf.erp_bewertung",
    ]);
  });

  test("from and to compare systems; a bidirectional interface counts for both ends", () => {
    expect(shown({ from: "element:wms" })).toEqual([
      "interface:wms_spedition",
      "interface:wms_erp",
    ]);
    expect(shown({ to: "element:wms" })).toEqual(["interface:erp_wms"]);
    expect(shown({ from: "element:erp", to: "element:crm" })).toEqual(["interface:erp_crm_kunde"]);
    // CAD <-> PLM: data leaves and reaches both.
    expect(shown({ from: "element:plm" })).toEqual([
      "interface:cad_plm",
      "interface:plm_erp_freigabe",
    ]);
    expect(shown({ to: "element:cad" })).toEqual(["interface:cad_plm"]);
  });

  test("the department is the owner, for a local interface its own department", () => {
    expect(shown({ department: "org:einkauf" })).toEqual(["interface:einkauf.erp_bewertung"]);
    expect(shown({ department: "org:logistik" })).toEqual(["interface:wms_spedition"]);
    expect(shown({ department: "org:nope" })).toEqual([]);
  });

  test("text: every word in the name, an endpoint or the data, by name or DSL path", () => {
    expect(shown({ text: "  " })).toHaveLength(20);
    expect(shown({ text: "edifact" })).toEqual([
      "interface:edi_lieferant_bestellung",
      "interface:erp_kunde_lieferavis",
    ]);
    // An endpoint's name, case-insensitive.
    expect(shown({ text: "webshop" })).toEqual(["interface:erp_webshop_preise"]);
    // A carried attribute group by its name and by its path.
    expect(shown({ text: "Konstruktionsstückliste" })).toEqual([
      "interface:cad_plm",
      "interface:plm_erp_freigabe",
    ]);
    expect(shown({ text: "stueckliste.fertigung" })).toEqual(["interface:erp_mes_fa"]);
    // A carried attribute group by its master-data object's name, as the Daten column shows it
    // ("Kundenstamm · Kontakt- und Vertriebsdaten"), and by the object's path.
    expect(shown({ text: "Kundenstamm" })).toEqual([
      "interface:erp_crm_kunde",
      "interface:crm_erp_kunde",
    ]);
    expect([...shown({ text: "Materialstamm" })].sort()).toEqual([
      "interface:erp_mes_fa",
      "interface:erp_webshop_preise",
      "interface:erp_wms",
      "interface:plm_erp_freigabe",
    ]);
    // The object's and the group's name together: one cell of the Daten column.
    expect(shown({ text: "kundenstamm vertriebsdaten" })).toEqual(["interface:crm_erp_kunde"]);
    // The interface's own DSL path; two words must both match.
    expect(shown({ text: "sps_erp_direkt" })).toEqual(["interface:sps_erp_direkt"]);
    expect(shown({ text: "lagerverwaltung lieferschein" })).toEqual([
      "interface:wms_spedition",
      "interface:wms_erp",
    ]);
    expect(shown({ text: "lagerverwaltung nichts" })).toEqual([]);
    // The namespace of a key is no match: "interface" would list everything.
    expect(shown({ text: "interface:" })).toEqual([]);
  });
});

describe("process × system matrix", () => {
  test("rows by department then process, columns catalog first by name", () => {
    const { rows, systems, refs } = matrix();
    expect(rows.map((row) => [row.department, row.process])).toEqual([
      ["org:einkauf", "process:p2p"],
      ["org:produktion", "process:plan_to_produce"],
      ["org:vertrieb", "process:o2c"],
    ]);
    expect(systems.map((system) => refs[system]?.name)).toEqual([
      "CRM",
      "EDI-Konverter",
      "ERP",
      "Lagerverwaltung (LVS)",
      "MES",
    ]);
  });

  test("a cell counts the steps on a system; modules roll up and are named", () => {
    const p2p = matrix().rows.find((row) => row.process === "process:p2p");
    expect(p2p).toEqual({
      process: "process:p2p",
      department: "org:einkauf",
      steps: 6,
      // "Bestellung freigeben (Unterschrift)" runs on no system.
      withoutSystem: [3],
      cells: [
        { system: "element:edi", steps: [4], parts: [] },
        {
          system: "element:erp",
          steps: [1, 2, 6],
          parts: ["element:erp.einkauf", "element:erp.fibu", "element:erp.pps"],
        },
        { system: "element:wms", steps: [5], parts: [] },
      ],
    });
    expect(matrix().refs["element:erp.pps"]).toMatchObject({
      kind: "module",
      system: "element:erp",
    });
  });

  test("step numbers are the journey's: the BPMN order of Order-to-Cash", () => {
    const o2c = matrix().rows.find((row) => row.process === "process:o2c");
    expect(o2c?.steps).toBe(6);
    expect(o2c?.cells).toEqual([
      { system: "element:crm", steps: [1], parts: [] },
      {
        system: "element:erp",
        steps: [2, 3, 6],
        parts: ["element:erp.fibu", "element:erp.vertrieb"],
      },
      { system: "element:wms", steps: [4, 5], parts: [] },
    ]);
    // Without the BPMN order the written order numbers the steps; a sequence that leaves a step
    // out does not count it (the journey does not number it either, C4V-PR-002).
    const partial = deriveProcessSystemMatrix(exampleModel(), {
      stepSequences: { "process:o2c": { order: ["Task_Rechnung", "Task_Angebot"] } },
    }).rows.find((row) => row.process === "process:o2c");
    expect(partial?.steps).toBe(2);
    expect(partial?.cells).toEqual([
      { system: "element:crm", steps: [2], parts: [] },
      { system: "element:erp", steps: [1], parts: ["element:erp.fibu"] },
    ]);
  });

  test("column totals count processes; a department filter narrows rows and columns", () => {
    expect(processSystemTotals(matrix())).toEqual({
      "element:crm": 1,
      "element:edi": 1,
      "element:erp": 3,
      "element:mes": 1,
      "element:wms": 2,
    });
    const produktion = filterProcessSystemMatrix(matrix(), { department: "org:produktion" });
    expect(produktion.rows.map((row) => row.process)).toEqual(["process:plan_to_produce"]);
    expect(produktion.systems).toEqual(["element:erp", "element:mes"]);
    expect(processSystemTotals(produktion)).toEqual({ "element:erp": 1, "element:mes": 1 });
    const full = matrix();
    expect(filterProcessSystemMatrix(full, {})).toBe(full);
    const none = filterProcessSystemMatrix(matrix(), { department: "org:it" });
    expect(none.rows).toEqual([]);
    expect(none.systems).toEqual([]);
  });

  test("local systems come after the catalog's; a process without systems has an empty row", () => {
    const built = model(
      system("zeta"),
      system("einkauf.alpha", { local: true, name: "Alpha.xlsx" }),
      process("bestellen", {
        department: "einkauf",
        steps: [
          { id: "a", name: "A", system: "einkauf.alpha" },
          { id: "b", name: "B", system: "zeta" },
          { id: "c", name: "C", system: "zeta" },
        ],
      }),
      process("ablage", {
        department: "einkauf",
        steps: [{ id: "a", name: "Ablegen", manual: true }],
      }),
    );
    const derived = deriveProcessSystemMatrix(built);
    expect(derived.systems).toEqual(["element:zeta", "element:einkauf.alpha"]);
    expect(derived.rows.map((row) => row.process)).toEqual(["process:ablage", "process:bestellen"]);
    expect(derived.rows[0]).toMatchObject({ steps: 1, withoutSystem: [1], cells: [] });
    expect(derived.rows[1]?.cells).toEqual([
      { system: "element:einkauf.alpha", steps: [1], parts: [] },
      { system: "element:zeta", steps: [2, 3], parts: [] },
    ]);
  });

  test("an archived process (lifecycle end_of_life, #272) is no row and adds no column", () => {
    const built = model(
      system("alt"),
      system("neu"),
      process("archiviert", {
        department: "einkauf",
        properties: { lifecycle: "end_of_life" },
        steps: [{ id: "a", name: "A", system: "alt" }],
      }),
      process("aktiv", {
        department: "einkauf",
        properties: { lifecycle: "phase_out" },
        steps: [{ id: "a", name: "A", system: "neu" }],
      }),
    );
    const derived = deriveProcessSystemMatrix(built);
    expect(derived.rows.map((row) => row.process)).toEqual(["process:aktiv"]);
    expect(derived.systems).toEqual(["element:neu"]);
  });

  test("the derivation is deterministic and independent of the element order", () => {
    const reversed = model(...[...exampleElements()].reverse());
    expect(deriveProcessSystemMatrix(reversed, { stepSequences: exampleStepSequences() })).toEqual(
      matrix(),
    );
    expect(JSON.parse(JSON.stringify(matrix()))).toEqual(matrix());
  });
});

describe("CSV text of a table", () => {
  test("byte order mark, semicolons, CRLF after every record", () => {
    expect(
      tableCsv([
        ["Name", "Von"],
        ["Belege", "ERP"],
      ]),
    ).toBe("﻿Name;Von\r\nBelege;ERP\r\n");
    expect(tableCsv([])).toBe("﻿");
  });

  test("quotes a field with a delimiter, a comma, a tab, a quote or a line break", () => {
    // A comma and a tab too: an Excel with another list separator splits the line there.
    expect(tableCsv([["a;b", 'say "hi"', "two\nlines", "plain, comma", "a\tb", "plain"]])).toBe(
      '﻿"a;b";"say ""hi""";"two\nlines";"plain, comma";"a\tb";plain\r\n',
    );
  });

  test("the formula guard inside a field: after a comma, a tab and a line break", () => {
    // ADR-0032, update of 2026-12-08: an Excel whose list separator is `,` starts a cell there.
    expect(guardCsvFormula("x,=cmd|'/c calc'!A1,y")).toBe("x,'=cmd|'/c calc'!A1,y");
    expect(guardCsvFormula("a, -b, c, +d")).toBe("a, '-b, c, '+d");
    expect(guardCsvFormula("x\t@a")).toBe("x\t'@a");
    expect(guardCsvFormula("one\r\n=two")).toBe("one\r\n'=two");
    // Past whitespace and double quotes, at the start as inside; after apostrophes as well.
    expect(guardCsvFormula(" =1+1")).toBe(" '=1+1");
    expect(guardCsvFormula('a,"=1+1"')).toBe('a,"\'=1+1"');
    expect(guardCsvFormula("a,'=b")).toBe("a,''=b");
    // `;` is the file's own delimiter (the field is quoted), and other places start no cell.
    expect(guardCsvFormula("a;=b")).toBe("a;=b");
    expect(guardCsvFormula("a=b, c-d, e@f")).toBe("a=b, c-d, e@f");
    expect(tableCsv([["x,=1+1", "a, -b"]])).toBe('﻿"x,\'=1+1";"a, \'-b"\r\n');
  });

  test("the guard reads a long run of tabs, line breaks or apostrophes in one pass", () => {
    // Tabs and line breaks are a cell break and whitespace at once: each run is passed once.
    const run = "\t\r\n ".repeat(100_000);
    expect(guardCsvFormula(`${run}x`)).toBe(`${run}x`);
    expect(guardCsvFormula(`${run}=x`)).toBe(`${run}'=x`);
    const apostrophes = "'".repeat(400_000);
    expect(guardCsvFormula(`a,${apostrophes}x`)).toBe(`a,${apostrophes}x`);
    expect(guardCsvFormula(`a,${apostrophes}=x`)).toBe(`a,'${apostrophes}=x`);
  });

  test("the formula guard of ADR-0032: =, +, - and @ never start a field", () => {
    expect(guardCsvFormula("=1+1")).toBe("'=1+1");
    expect(guardCsvFormula("+49 30")).toBe("'+49 30");
    expect(guardCsvFormula("-1")).toBe("'-1");
    expect(guardCsvFormula("@SUM(A1)")).toBe("'@SUM(A1)");
    // After apostrophes too, so a guarded text stays distinct from one that had the apostrophe.
    expect(guardCsvFormula("'=x")).toBe("''=x");
    expect(guardCsvFormula("ERP")).toBe("ERP");
    expect(guardCsvFormula("a=b")).toBe("a=b");
    expect(guardCsvFormula("")).toBe("");
    expect(tableCsv([['=HYPERLINK("x";"y")']])).toBe('﻿"\'=HYPERLINK(""x"";""y"")"\r\n');
  });

  test("an interface named like a formula is guarded in a table built from the catalogue", () => {
    const built = model(
      system("a"),
      system("b"),
      iface("x", "a", "b", { name: "=cmd|' /C calc'!A0" }),
    );
    const { rows } = deriveInterfaceCatalog(built, [
      finding("C4V-IF-001", "warning", "interface:x"),
    ]);
    expect(tableCsv(rows.map((row) => [row.name, String(row.findings.warning)]))).toBe(
      "﻿'=cmd|' /C calc'!A0;1\r\n",
    );
  });
});
