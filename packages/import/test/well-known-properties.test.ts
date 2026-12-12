import { applyOperations, compile } from "@c4visual/engine";
import { getResources, locales } from "@c4visual/i18n";
import { type CompanyModel, wellKnownProperty } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  columnOf,
  DEFAULT_IMPORT_READ_LIMITS,
  type ImportWorkbook,
  importRows,
  importTemplate,
  planImport,
  readImportFile,
} from "../src/index";
import { sameWellKnownValue, wellKnownCell, wellKnownTemplateCell } from "../src/values";

// The well-known properties in the spreadsheet import (spec §5, ADR-0032 update): the
// systems sheet has one column per key, named by its de or en label; a value's de or en word is
// read as the value; the template writes the columns and re-imports with zero operations.

function property(key: string) {
  const found = wellKnownProperty(key, "system");
  if (found === undefined) throw new Error(`not well-known: ${key}`);
  return found;
}

describe("columns of the systems sheet", () => {
  test("a well-known property's label (de, en) or key names its column", () => {
    for (const header of ["Lebenszyklus", "Lifecycle", "lifecycle", " LEBENS zyklus "]) {
      expect(columnOf("systems", header), header).toEqual({ type: "property", key: "lifecycle" });
    }
    expect(columnOf("systems", "Vertragsende")).toEqual({ type: "property", key: "contract_end" });
    expect(columnOf("systems", "Cost per year")).toEqual({
      type: "property",
      key: "cost_per_year",
    });
    expect(columnOf("systems", "Kündigungsfrist (Monate)")).toEqual({
      type: "property",
      key: "notice_period_months",
    });
    expect(columnOf("systems", "Eigenschaft: lifecycle")).toEqual({
      type: "property",
      key: "lifecycle",
    });
  });

  test("another kind's well-known key, a process's review status, is no column of systems (#424)", () => {
    for (const header of ["Status", "Review status", "review_status", "code", "Code"])
      expect(columnOf("systems", header), header).toEqual({ type: "unknown" });
    expect(columnOf("systems", "Eigenschaft: review_status")).toEqual({
      type: "property",
      key: "review_status",
    });
  });

  test("the field columns keep their names, and other sheets have no such columns", () => {
    expect(columnOf("systems", "Verantwortlich")).toEqual({ type: "field", column: "owner" });
    expect(columnOf("systems", "Kategorie")).toEqual({ type: "field", column: "category" });
    expect(columnOf("interfaces", "Lebenszyklus")).toEqual({ type: "unknown" });
    expect(columnOf("masterData", "Kritikalität")).toEqual({ type: "unknown" });
  });
});

describe("cells", () => {
  test("a value: as written, or the de or en word as the value", () => {
    const lifecycle = property("lifecycle");
    expect(wellKnownCell(lifecycle, "active", false)).toBe("active");
    expect(wellKnownCell(lifecycle, "Aktiv", false)).toBe("active");
    expect(wellKnownCell(lifecycle, "end of LIFE", false)).toBe("end_of_life");
    expect(wellKnownCell(lifecycle, "Abgekündigt", false)).toBe("end_of_life");
    expect(wellKnownCell(lifecycle, "läuft", false)).toBeUndefined();
    const criticality = property("criticality");
    expect(wellKnownCell(criticality, "hoch", false)).toBe("hoch");
    expect(wellKnownCell(criticality, "Hoch", false)).toBe("high");
    expect(wellKnownCell(criticality, "Critical", false)).toBe("critical");
    expect(wellKnownCell(property("hosting"), "SaaS (vom Hersteller betrieben)", false)).toBe(
      "saas",
    );
  });

  test("dates, whole numbers and numbers in the spellings a spreadsheet gives", () => {
    const end = property("contract_end");
    expect(wellKnownCell(end, "2028-12-31", false)).toBe("2028-12-31");
    expect(wellKnownCell(end, "31.12.2028", false)).toBe("2028-12-31");
    expect(wellKnownCell(end, "1.2.2028", false)).toBe("2028-02-01");
    expect(wellKnownCell(end, "30.02.2028", false)).toBeUndefined();
    expect(wellKnownCell(end, "12/31/2028", false)).toBeUndefined();
    // A workbook's date cell arrives as its serial number (the readers ignore styles).
    expect(wellKnownCell(end, "47118", false)).toBe("2028-12-31");
    expect(wellKnownCell(end, "10000", false)).toBe("1927-05-18");
    // A bare year is no date.
    expect(wellKnownCell(end, "2028", false)).toBeUndefined();
    const months = property("notice_period_months");
    expect(wellKnownCell(months, "12", false)).toBe("12");
    expect(wellKnownCell(months, "12.0", false)).toBe("12");
    expect(wellKnownCell(months, "12.5", false)).toBeUndefined();
    const cost = property("cost_per_year");
    expect(wellKnownCell(cost, "48000", false)).toBe("48000");
    expect(wellKnownCell(cost, "1250.5", false)).toBe("1250.5");
    expect(wellKnownCell(cost, "1250,50", false)).toBe("1250.50");
    expect(wellKnownCell(cost, "48.000,00", false)).toBeUndefined();
    // Groups of three digits after points: thousands to a German reader, decimals to the DSL.
    // Neither reading is taken, so 184 thousand never becomes 184.
    expect(wellKnownCell(cost, "184.000", false)).toBeUndefined();
    expect(wellKnownCell(cost, "1.250.000", false)).toBeUndefined();
    expect(wellKnownCell(cost, "0.125", false)).toBeUndefined();
    // A workbook's number cell is its value: its point is the decimal point.
    expect(wellKnownCell(cost, "0.125", false, true)).toBe("0.125");
    expect(wellKnownCell(cost, "184.125", false, true)).toBe("184.125");
    expect(wellKnownCell(property("users"), "1.125", false, true)).toBeUndefined();
    expect(wellKnownCell(cost, "1250.000", false)).toBe("1250.000");
    expect(wellKnownCell(cost, "184.00", false)).toBe("184.00");
    expect(wellKnownCell(property("users"), "1.000", false)).toBeUndefined();
    expect(wellKnownCell(property("users"), "12.00", false)).toBeUndefined();
    expect(wellKnownCell(property("users"), "1000", false)).toBe("1000");
    expect(wellKnownCell(property("business_owner"), "Leitung Einkauf", false)).toBe(
      "Leitung Einkauf",
    );
  });

  test("with a scale of the workspace's own, every text is taken as it is", () => {
    expect(wellKnownCell(property("criticality"), "sehr hoch", true)).toBe("sehr hoch");
    expect(wellKnownTemplateCell(property("criticality"), "hoch", true, "en")).toBe("hoch");
    expect(sameWellKnownValue(property("criticality"), "hoch", "high", true)).toBe(false);
  });

  test("the template's word for a value, and what means the same", () => {
    expect(wellKnownTemplateCell(property("lifecycle"), "phase_out", false, "de")).toBe(
      "Auslaufend",
    );
    expect(wellKnownTemplateCell(property("criticality"), "hoch", false, "en")).toBe("High");
    expect(wellKnownTemplateCell(property("lifecycle"), "kaputt", false, "de")).toBe("kaputt");
    expect(wellKnownTemplateCell(property("contract_end"), "2028-12-31", false, "de")).toBe(
      "2028-12-31",
    );
    expect(sameWellKnownValue(property("criticality"), "hoch", "high", false)).toBe(true);
    expect(sameWellKnownValue(property("criticality"), "hoch", "medium", false)).toBe(false);
    expect(sameWellKnownValue(property("contract_end"), "2028-12-31", "2028-12-31", false)).toBe(
      true,
    );
  });
});

const SYSTEMS = `system erp "ERP" {
  properties {
    lifecycle "active"
    criticality "hoch"
    hosting "on_premises"
    business_owner "Leitung Auftragsabwicklung"
    it_owner "IT-Anwendungsbetreuung"
    vendor_support_until "2031-12-31"
    contract_end "2028-12-31"
    notice_period_months "12"
    cost_per_year "184000"
    users "320"
    disposition "invest"
    gdpr "ja"
  }
}
system crm "CRM" {
  properties {
    lifecycle "phase_out"
    lifecycle_until "2027-06-30"
  }
}
system wiki "Wiki" {
}
`;

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0", "currency": "CHF" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  ["catalog/systems.c4v", SYSTEMS],
]);

function read(file: { readonly fileName: string; readonly data: Uint8Array }): ImportWorkbook {
  return readImportFile({ name: file.fileName, data: file.data }, DEFAULT_IMPORT_READ_LIMITS);
}

/** A systems sheet as a `.csv` file (`;`), read as the import reads an upload. */
function csv(...lines: readonly string[]): ImportWorkbook {
  return read({ fileName: "systeme.csv", data: new TextEncoder().encode(lines.join("\r\n")) });
}

function plan(model: CompanyModel, workbook: ImportWorkbook) {
  return importRows({
    model,
    workbook,
    content: undefined,
    excluded: new Set(),
    failed: new Map(),
  });
}

describe("the template", () => {
  test("the systems sheet has a column per well-known property, then the free properties", async () => {
    const { model, diagnostics } = await compile(FILES);
    expect(diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    const workbook = read(importTemplate(model, "main", { format: "xlsx", locale: "de" }));
    const systems = workbook.sheets[0]?.rows.map((row) => row.cells);
    const guide = workbook.sheets
      .find((sheet) => sheet.name === getResources("de", "ui").import.template.guideSheet)
      ?.rows.map((row) => row.cells);
    // Twelve field columns now include Used by; the well-known properties follow Description.
    expect(systems?.[0]?.slice(11)).toEqual([
      "Beschreibung",
      "Lebenszyklus",
      "Phase endet am",
      "Kritikalität",
      "Hosting",
      "Fachlich verantwortlich",
      "IT-verantwortlich",
      "Herstellersupport bis",
      "Vertragsende",
      "Kündigungsfrist (Monate)",
      "Kosten pro Jahr",
      "Nutzerzahl",
      "Strategie",
      "Eigenschaft: gdpr",
    ]);
    expect(systems?.[1]?.slice(12)).toEqual([
      "Aktiv",
      "",
      "Hoch",
      "Im eigenen Haus (On-Premises)",
      "Leitung Auftragsabwicklung",
      "IT-Anwendungsbetreuung",
      "2031-12-31",
      "2028-12-31",
      "12",
      "184000",
      "320",
      "Ausbauen",
      "ja",
    ]);
    expect(systems?.[2]?.slice(12, 14)).toEqual(["Auslaufend", "2027-06-30"]);
    // A system without properties has trailing empty cells, which the readers drop.
    expect((systems?.[3] ?? []).slice(12).join("")).toBe("");
    const guideRows = (guide ?? []).filter((cells) => cells[0] === "Systeme");
    expect(guideRows.find((cells) => cells[1] === "Lebenszyklus")?.[2]).toContain(
      "planned (Geplant), active (Aktiv), phase_out (Auslaufend), end_of_life (Abgekündigt)",
    );
    expect(guideRows.find((cells) => cells[1] === "Kosten pro Jahr")?.[2]).toContain("CHF");
    expect(guideRows.find((cells) => cells[1] === "Vertragsende")?.[2]).toContain("JJJJ-MM-TT");
  });

  test("the .xlsx and the systems .csv re-import with zero operations, in both languages", async () => {
    const { model } = await compile(FILES);
    for (const locale of locales) {
      for (const query of [
        { format: "xlsx", locale } as const,
        { format: "csv", content: "systems", locale } as const,
      ]) {
        const rows = plan(model, read(importTemplate(model, "main", query)));
        expect(rows.operations, JSON.stringify(query)).toEqual([]);
        expect(rows.rows.filter((row) => row.action !== "unchanged")).toEqual([]);
        expect(rows.rows).toHaveLength(3);
        expect(rows.infos.filter((info) => info.code !== "ignored_sheet")).toEqual([]);
      }
    }
  });

  test("a declared scale: the template writes the company's words and round-trips", async () => {
    const files = new Map([
      ...FILES,
      ["catalog/scales.c4v", 'propertyScale criticality "niedrig", "mittel", "hoch"\n'],
    ]);
    const { model } = await compile(files);
    const template = read(importTemplate(model, "main", { format: "xlsx", locale: "en" }));
    const header = template.sheets[0]?.rows[0]?.cells ?? [];
    expect(template.sheets[0]?.rows[1]?.cells[header.indexOf("Criticality")]).toBe("hoch");
    expect(plan(model, template).operations).toEqual([]);
    const guide =
      template.sheets
        .find((sheet) => sheet.name === getResources("en", "ui").import.template.guideSheet)
        ?.rows.map((row) => row.cells) ?? [];
    expect(guide.find((cells) => cells[1] === "Criticality")?.[2]).toContain(
      "niedrig, mittel, hoch",
    );
  });
});

describe("rows", () => {
  test("filled cells set the properties: words as values, German dates as ISO dates", async () => {
    const base = await compile(FILES);
    const workbook = csv(
      "ID;Name;Lebenszyklus;Phase endet am;Kritikalität;Hosting;Vertragsende;Kosten pro Jahr;Nutzerzahl;Strategie;IT-verantwortlich",
      "wiki;Wiki;Aktiv;;Mittel;SaaS;31.03.2029;4800,50;85;Beibehalten;IT-Service",
      "crm;CRM;Abgekündigt;2027-06-30;;;;;;;",
      "neu;Neues Portal;geplant;01.01.2028;;;;;;;",
    );
    const { rows, applied } = await planImport({
      model: base.model,
      workbook,
      apply: (operations) => applyOperations(FILES, operations, { base }),
    });
    expect(rows.rows.flatMap((row) => row.issues)).toEqual([]);
    expect(rows.operations).toEqual([
      { op: "setProperty", element: "element:wiki", key: "lifecycle", value: "active" },
      { op: "setProperty", element: "element:wiki", key: "criticality", value: "medium" },
      { op: "setProperty", element: "element:wiki", key: "hosting", value: "saas" },
      { op: "setProperty", element: "element:wiki", key: "contract_end", value: "2029-03-31" },
      { op: "setProperty", element: "element:wiki", key: "cost_per_year", value: "4800.50" },
      { op: "setProperty", element: "element:wiki", key: "users", value: "85" },
      { op: "setProperty", element: "element:wiki", key: "disposition", value: "keep" },
      { op: "setProperty", element: "element:wiki", key: "it_owner", value: "IT-Service" },
      { op: "setProperty", element: "element:crm", key: "lifecycle", value: "end_of_life" },
      { op: "addSystem", name: "Neues Portal", id: "neu" },
      { op: "setProperty", element: "element:neu", key: "lifecycle", value: "planned" },
      { op: "setProperty", element: "element:neu", key: "lifecycle_until", value: "2028-01-01" },
    ]);
    const after = await compile(new Map([...FILES, ...(applied?.files ?? [])]));
    expect(after.diagnostics.filter((diagnostic) => diagnostic.code.startsWith("C4V-VAL"))).toEqual(
      [],
    );
    expect(after.model.elements["element:wiki"]?.properties).toEqual({
      lifecycle: "active",
      criticality: "medium",
      hosting: "saas",
      contract_end: "2029-03-31",
      cost_per_year: "4800.50",
      users: "85",
      disposition: "keep",
      it_owner: "IT-Service",
    });
    expect(after.model.currency).toBe("CHF");
  });

  test("a value that means what the element says plans nothing", async () => {
    const { model } = await compile(FILES);
    const rows = plan(
      model,
      csv("ID;Name;Criticality;Lifecycle;Property: lifecycle", "erp;ERP;High;active;"),
    );
    expect(rows.operations).toEqual([]);
    expect(rows.rows.map((row) => row.action)).toEqual(["unchanged"]);
  });

  test("a cell that does not fit skips the row as invalid_value, naming the column", async () => {
    const { model } = await compile(FILES);
    const rows = plan(
      model,
      csv(
        "ID;Name;Lebenszyklus;Vertragsende;Kündigungsfrist (Monate)",
        "wiki;Wiki;läuft noch;Ende 2028;ein Quartal",
        "crm;CRM;;;3",
      ),
    );
    expect(rows.rows[0]?.action).toBe("skipped");
    expect(rows.rows[0]?.issues).toEqual([
      expect.objectContaining({ code: "invalid_value", column: "Lebenszyklus" }),
      expect.objectContaining({ code: "invalid_value", column: "Vertragsende" }),
      expect.objectContaining({ code: "invalid_value", column: "Kündigungsfrist (Monate)" }),
    ]);
    expect(rows.operations).toEqual([
      { op: "setProperty", element: "element:crm", key: "notice_period_months", value: "3" },
    ]);
  });

  test("a workbook's number cell with three decimals is taken, the same digits typed as text are not", async () => {
    const { model } = await compile(FILES);
    const workbook: ImportWorkbook = {
      format: "xlsx",
      hiddenSheets: [],
      sheets: [
        {
          name: "Systeme",
          overLimit: false,
          rows: [
            { number: 1, cells: ["ID", "Name", "Kosten pro Jahr"] },
            { number: 2, cells: ["wiki", "Wiki", "184.125"], numeric: [2] },
            { number: 3, cells: ["crm", "CRM", "184.125"] },
          ],
        },
      ],
    };
    const rows = plan(model, workbook);
    expect(rows.operations).toEqual([
      { op: "setProperty", element: "element:wiki", key: "cost_per_year", value: "184.125" },
    ]);
    expect(rows.rows[1]?.issues).toEqual([
      expect.objectContaining({ code: "invalid_value", column: "Kosten pro Jahr" }),
    ]);
  });

  test("with a scale of the workspace's own, the cell is written as it is", async () => {
    const files = new Map([
      ...FILES,
      ["catalog/scales.c4v", 'propertyScale criticality "niedrig", "mittel", "hoch"\n'],
    ]);
    const { model } = await compile(files);
    const rows = plan(model, csv("ID;Name;Kritikalität", "wiki;Wiki;mittel", "crm;CRM;Hoch"));
    expect(rows.operations).toEqual([
      { op: "setProperty", element: "element:wiki", key: "criticality", value: "mittel" },
      { op: "setProperty", element: "element:crm", key: "criticality", value: "Hoch" },
    ]);
  });

  test("a systems sheet's „Status“ is no review status: unknown and not read (#424)", async () => {
    const { model } = await compile(FILES);
    const rows = plan(model, csv("ID;Name;Status", "wiki;Wiki;aktiv"));
    expect(rows.operations).toEqual([]);
    expect(rows.infos).toContainEqual(
      expect.objectContaining({ code: "unknown_column", column: "Status" }),
    );
  });

  test("free property columns and other sheets are read as before", async () => {
    const { model } = await compile(FILES);
    const rows = plan(model, csv("ID;Name;Eigenschaft: gdpr", "wiki;Wiki;läuft noch"));
    expect(rows.operations).toEqual([
      { op: "setProperty", element: "element:wiki", key: "gdpr", value: "läuft noch" },
    ]);
  });
});
