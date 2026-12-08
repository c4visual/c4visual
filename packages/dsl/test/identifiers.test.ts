import { describe, expect, test } from "vitest";
import { link, only } from "./link-helpers.js";

// C4V-ID-002 (naming convention) and C4V-ID-003 (department id = top-level element or data id).
// C4V-ID-001 (duplicates) is the merge's: packages/model/test/merge.test.ts.

describe("C4V-ID-002: lower_snake_case", () => {
  test("every kind of declaration, with the lower_snake_case form as suggestion", async () => {
    const workspace = await link({
      "model/a.c4v": `
        company Muster "M" { legalEntity MM_GmbH "MM"  site Nord "N" }
        actor KundeB2B "K"
        system ERPSystem "ERP" {
          external
          module PPS "PPS"
          container appServer "App" { component Api "API" }
        }
        masterData Material "M" { group dispo_ "Dispo" { leading ERPSystem } }
        transactionData order2cash "O2C"
        interface Erp_Mes ERPSystem -> ERPSystem.PPS "I" {}
        capability Supply_Chain "SC" { capability beschaffung__x "B" }
        zone OT "OT"
        asset cnc01 "CNC"
        department Vertrieb "V" {
          role InnenDienst "I"
          local system Tool "T" { category spreadsheet }
          process O2C "O2C" { step Schritt1 "S" }
        }`,
    });
    expect(
      only(workspace, "C4V-ID-002").map((diagnostic) => {
        const { params, target } = diagnostic as { params: unknown; target: unknown };
        return [params, target];
      }),
    ).toEqual([
      [{ id: "Muster", suggestion: "muster" }, "org:Muster"],
      [{ id: "MM_GmbH", suggestion: "mm_gmb_h" }, "org:MM_GmbH"],
      [{ id: "Nord", suggestion: "nord" }, "org:Nord"],
      [{ id: "KundeB2B", suggestion: "kunde_b2b" }, "element:KundeB2B"],
      [{ id: "ERPSystem", suggestion: "erp_system" }, "element:ERPSystem"],
      [{ id: "PPS", suggestion: "pps" }, "element:ERPSystem.PPS"],
      [{ id: "appServer", suggestion: "app_server" }, "element:ERPSystem.appServer"],
      [{ id: "Api", suggestion: "api" }, "element:ERPSystem.appServer.Api"],
      [{ id: "Material", suggestion: "material" }, "data:Material"],
      [{ id: "dispo_", suggestion: "dispo" }, "data:Material.dispo_"],
      [{ id: "Erp_Mes", suggestion: "erp_mes" }, "interface:Erp_Mes"],
      [{ id: "Supply_Chain", suggestion: "supply_chain" }, "capability:Supply_Chain"],
      [{ id: "beschaffung__x", suggestion: "beschaffung_x" }, "capability:beschaffung__x"],
      [{ id: "OT", suggestion: "ot" }, "element:OT"],
      [{ id: "Vertrieb", suggestion: "vertrieb" }, "org:Vertrieb"],
      [{ id: "InnenDienst", suggestion: "innen_dienst" }, "role:Vertrieb.InnenDienst"],
      [{ id: "Tool", suggestion: "tool" }, "element:Vertrieb.Tool"],
      [{ id: "O2C", suggestion: "o2c" }, "process:O2C"],
      // A step of a process without BPMN has a plain id; it has no key of its own.
      [{ id: "Schritt1", suggestion: "schritt1" }, "process:O2C"],
    ]);
  });

  test("severity info, at the identifier", async () => {
    const workspace = await link({ "model/a.c4v": `actor  Kunde "Kunde"` });
    expect(workspace.diagnostics).toEqual([
      {
        code: "C4V-ID-002",
        severity: "info",
        params: { id: "Kunde", suggestion: "kunde" },
        target: "element:Kunde",
        source: {
          file: "model/a.c4v",
          range: { start: { line: 0, character: 7 }, end: { line: 0, character: 12 } },
        },
      },
    ]);
  });

  test("conforming ids: lowercase words and digits separated by single underscores", async () => {
    const workspace = await link({
      "model/a.c4v": `actor a "A" actor cnc_01 "C" actor bde_mde "B" actor p2p "P" actor x1y "X"`,
    });
    expect(workspace.diagnostics).toEqual([]);
  });

  test("an id without a lower_snake_case form gets no suggestion", async () => {
    const workspace = await link({ "model/a.c4v": `actor _1 "A"` });
    expect(only(workspace, "C4V-ID-002")).toEqual([
      { code: "C4V-ID-002", params: { id: "_1" }, at: "model/a.c4v:0:6", target: "element:_1" },
    ]);
  });

  test("a department id is reported once, at its declaration, not at contributions", async () => {
    const workspace = await link({
      "departments/Vertrieb/a.c4v": `department Vertrieb { uses crm }`,
      "departments/Vertrieb/b.c4v": `department Vertrieb "Vertrieb" {}`,
      "catalog/systems.c4v": `system crm "CRM" { external }`,
    });
    expect(only(workspace, "C4V-ID-002")).toEqual([
      {
        code: "C4V-ID-002",
        params: { id: "Vertrieb", suggestion: "vertrieb" },
        at: "departments/Vertrieb/b.c4v:0:11",
        target: "org:Vertrieb",
      },
    ]);
  });

  test("BPMN ids are exempt: lanes, steps of processes with BPMN, steps written as strings", async () => {
    const workspace = await link({
      "departments/vertrieb/vertrieb.c4v": `
        department vertrieb "Vertrieb" {
          role innendienst "Innendienst"
          process o2c "Order-to-Cash" {
            bpmn "o2c.bpmn"
            lane Lane_Innendienst { role innendienst }
            step Task_Angebot {}
          }
          process manuell "Manuell" {
            lane Lane_X { role innendienst }
            step "sid-4F2A-91C3" "Schritt"
          }
        }`,
    });
    expect(workspace.diagnostics).toEqual([]);
  });
});

describe("C4V-ID-003: department id = top-level element or data object id", () => {
  test("reported at the department's declaration, with both keys", async () => {
    const workspace = await link({
      "catalog/systems.c4v": `system vertrieb "Vertriebssystem" { external }`,
      "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {}`,
    });
    expect(workspace.diagnostics).toEqual([
      {
        code: "C4V-ID-003",
        severity: "error",
        params: { department: "org:vertrieb", element: "element:vertrieb" },
        target: "org:vertrieb",
        source: {
          file: "departments/vertrieb/vertrieb.c4v",
          range: { start: { line: 0, character: 11 }, end: { line: 0, character: 19 } },
        },
      },
    ]);
  });

  test("actors, zones and assets are top-level elements too", async () => {
    const workspace = await link({
      "catalog/a.c4v": `actor a "A"  zone b "B"  asset c "C"`,
      "departments/a/a.c4v": `department a "A" {}`,
      "departments/b/b.c4v": `department b "B" {}`,
      "departments/c/c.c4v": `department c "C" {}`,
    });
    expect(
      only(workspace, "C4V-ID-003").map((diagnostic) => (diagnostic as { at: string }).at),
    ).toEqual(["departments/a/a.c4v:0:11", "departments/b/b.c4v:0:11", "departments/c/c.c4v:0:11"]);
  });

  test("once per department: not at contributions, nor at a second declaration", async () => {
    const workspace = await link({
      "catalog/systems.c4v": `system vertrieb "Vertriebssystem" { external }`,
      "departments/vertrieb/a.c4v": `department vertrieb { uses vertrieb }`,
      "departments/vertrieb/b.c4v": `department vertrieb "Vertrieb" {}`,
      "departments/vertrieb/c.c4v": `department vertrieb "Vertrieb (c)" {}`,
    });
    expect(
      only(workspace, "C4V-ID-003").map((diagnostic) => (diagnostic as { at: string }).at),
    ).toEqual(["departments/vertrieb/b.c4v:0:11"]);
  });

  test("only contributed: reported at the first block", async () => {
    const workspace = await link({
      "catalog/systems.c4v": `system vertrieb "Vertriebssystem" { external }`,
      "departments/vertrieb/b.c4v": `department vertrieb {}`,
      "departments/vertrieb/a.c4v": `department vertrieb {}`,
    });
    expect(
      only(workspace, "C4V-ID-003").map((diagnostic) => (diagnostic as { at: string }).at),
    ).toEqual(["departments/vertrieb/a.c4v:0:11"]);
  });

  test("master data and transaction data are compared too, with the data key", async () => {
    const workspace = await link({
      "catalog/data.c4v": `
        masterData kunde "Kunde" { leading erp }
        transactionData auftrag "Auftrag"`,
      "catalog/systems.c4v": `system erp "ERP" { external }`,
      "departments/auftrag/auftrag.c4v": `department auftrag "Auftragsabwicklung" {}`,
      "departments/kunde/kunde.c4v": `department kunde "Kundendienst" {}`,
    });
    expect(workspace.diagnostics).toEqual([
      {
        code: "C4V-ID-003",
        severity: "error",
        params: { department: "org:auftrag", element: "data:auftrag" },
        target: "org:auftrag",
        source: {
          file: "departments/auftrag/auftrag.c4v",
          range: { start: { line: 0, character: 11 }, end: { line: 0, character: 18 } },
        },
      },
      {
        code: "C4V-ID-003",
        severity: "error",
        params: { department: "org:kunde", element: "data:kunde" },
        target: "org:kunde",
        source: {
          file: "departments/kunde/kunde.c4v",
          range: { start: { line: 0, character: 11 }, end: { line: 0, character: 16 } },
        },
      },
    ]);
  });

  test("a catalog object's field and the department's local object under one path (#361)", async () => {
    // Both are `kunde.umsatz` at `from`, and the catalog field wins by file path.
    const workspace = await link({
      "catalog/data.c4v": `masterData kunde "Kunde" { leading erp  field umsatz "Umsatz" }`,
      "catalog/systems.c4v": `system erp "ERP" { external }`,
      "departments/kunde/kunde.c4v": `
        department kunde "Kundendienst" {
          local transactionData umsatz "Umsatz"
          measure summe "Summe" { from kunde.umsatz }
        }`,
    });
    expect(only(workspace, "C4V-ID-003")).toEqual([
      {
        code: "C4V-ID-003",
        params: { department: "org:kunde", element: "data:kunde" },
        at: "departments/kunde/kunde.c4v:1:19",
        target: "org:kunde",
      },
    ]);
  });

  test("once per department, with the element when the id is an element's and a data object's", async () => {
    const workspace = await link({
      "catalog/data.c4v": `transactionData vertrieb "Vertriebsbeleg"`,
      "catalog/systems.c4v": `system vertrieb "Vertriebssystem" { external }`,
      "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {}`,
    });
    expect(
      only(workspace, "C4V-ID-003").map((diagnostic) => (diagnostic as { params: unknown }).params),
    ).toEqual([{ department: "org:vertrieb", element: "element:vertrieb" }]);
  });

  test("parts, groups, local declarations and other namespaces do not collide", async () => {
    const workspace = await link({
      "catalog/systems.c4v": `system erp "ERP" { external  module vertrieb "Vertrieb" }`,
      "catalog/data.c4v": `
        masterData material "Material" { group einkauf "Einkauf" { leading erp } }`,
      "catalog/capabilities.c4v": `capability produktion "Produktion"`,
      "catalog/streams.c4v": `valueStream logistik "Logistik" { stage versand "Versand" }`,
      "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {}`,
      "departments/einkauf/einkauf.c4v": `
        department einkauf "Einkauf" {
          local system produktion "P" { category spreadsheet }
          local transactionData logistik "L"
        }`,
      "departments/logistik/logistik.c4v": `department logistik "Logistik" {}`,
      "departments/produktion/produktion.c4v": `department produktion "Produktion" {}`,
    });
    expect(workspace.diagnostics).toEqual([]);
  });
});
