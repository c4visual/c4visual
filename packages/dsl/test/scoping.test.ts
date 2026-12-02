import { describe, expect, test } from "vitest";
import { linkWorkspace } from "../src/index.js";
import { link, linkClean, only, summary, target, targets } from "./link-helpers.js";

// Scoping and linking (spec §4): typed namespaces, dot paths for parts, bare part references
// inside their system, department-local-first resolution and `<department>.<id>` paths.

const organization = `
company muster "Muster" {
  legalEntity mf_gmbh "Muster GmbH"
  site werk_a "Werk A" { legalEntity mf_gmbh }
}`;

const systems = `
system erp "ERP" {
  owner it
  module einkauf "Einkauf"
  module pps "PPS"
  container app "App" {
    component api "API"
  }
  container db "DB"
  app -> db
  app.api -> erp.db
}
system crm "CRM" { owner vertrieb }`;

const data = `
masterData kunde "Kundenstamm" {
  group kontakt "Kontakt" { leading crm }
  group einkauf "Einkaufsdaten" { leading erp.einkauf  maintainedBy einkauf }
}
transactionData auftrag "Auftrag" { origin erp }`;

const actors = `
actor kunde "Kunde" { uses crm }`;

const it = `department it "IT" {}`;

describe("typed namespaces", () => {
  test("the same id in different namespaces resolves by the position's namespace", async () => {
    const workspace = await linkClean({
      "catalog/actors.c4v": actors,
      "catalog/data.c4v": data,
      "catalog/systems.c4v": systems,
      "catalog/interfaces.c4v": `
        interface crm_kunde crm -> kunde "Kundendaten" { carries kunde, kunde.kontakt }`,
      "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {}`,
      "departments/it/it.c4v": it,
      "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {}`,
    });
    const file = "catalog/interfaces.c4v";
    // `kunde` is an actor (element) and a masterData object (data).
    expect(targets(workspace, file, "kunde")).toEqual(["element:kunde", "data:kunde"]);
    expect(target(workspace, file, "kunde.kontakt")).toBe("data:kunde.kontakt");
    // `einkauf` is a department (org), an ERP module (element) and an attribute group (data).
    expect(target(workspace, "catalog/data.c4v", "einkauf")).toBe("org:einkauf");
    expect(target(workspace, "catalog/data.c4v", "erp.einkauf")).toBe("element:erp.einkauf");
  });

  test("org references reach the company's legal entities and sites by bare id", async () => {
    const workspace = await linkClean({
      "catalog/organization.c4v": organization,
      "catalog/systems.c4v": `system erp "ERP" { external  sites werk_a }`,
    });
    expect(target(workspace, "catalog/organization.c4v", "mf_gmbh")).toBe("org:mf_gmbh");
    expect(target(workspace, "catalog/systems.c4v", "werk_a")).toBe("org:werk_a");
  });

  test("nested capabilities are global, without dot paths", async () => {
    const workspace = await linkClean({
      "catalog/capabilities.c4v": `
        capability supply_chain "Supply Chain" {
          capability beschaffung "Beschaffung" { capability bestellung "Bestellung" }
        }`,
      "catalog/systems.c4v": `system erp "ERP" { external  supports beschaffung, bestellung }`,
    });
    expect(target(workspace, "catalog/systems.c4v", "bestellung")).toBe("capability:bestellung");
  });
});

describe("parts", () => {
  test("parts are referenced by dot path from anywhere", async () => {
    const workspace = await linkClean({
      "catalog/systems.c4v": systems,
      "catalog/data.c4v": data,
      "catalog/interfaces.c4v": `
        interface api_crm erp.app.api -> crm "Kunden" { carries kunde.kontakt }
        interface pps_crm erp.pps -> crm "Termine" { carries auftrag }`,
      "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {}`,
      "departments/it/it.c4v": it,
      "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {}`,
    });
    expect(target(workspace, "catalog/interfaces.c4v", "erp.app.api")).toBe("element:erp.app.api");
    expect(target(workspace, "catalog/interfaces.c4v", "erp.pps")).toBe("element:erp.pps");
    expect(target(workspace, "catalog/data.c4v", "erp.einkauf")).toBe("element:erp.einkauf");
  });

  test("inside their system, parts are referenced by bare id or path relative to it", async () => {
    const workspace = await linkClean({
      "catalog/systems.c4v": systems,
      "departments/it/it.c4v": it,
      "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {}`,
    });
    const file = "catalog/systems.c4v";
    expect(target(workspace, file, "app")).toBe("element:erp.app");
    expect(target(workspace, file, "db")).toBe("element:erp.db");
    expect(target(workspace, file, "app.api")).toBe("element:erp.app.api");
    expect(target(workspace, file, "erp.db")).toBe("element:erp.db");
  });

  test("outside their system, a bare part id is unknown and suggests the dot path", async () => {
    const workspace = await link({
      "catalog/systems.c4v": `${systems}
        system mes "MES" {
          external
          container app "App"
          container cache "Cache"
          app -> db
        }`,
      "catalog/interfaces.c4v": `interface pps_mes pps -> mes "Aufträge" {}`,
      "departments/it/it.c4v": it,
      "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {}`,
    });
    expect(summary(workspace.diagnostics)).toEqual([
      {
        code: "C4V-REF-001",
        params: { reference: "pps", suggestion: "erp.pps" },
        at: "catalog/interfaces.c4v:0:18",
        target: "interface:pps_mes",
      },
      {
        // The bare `db` of another system is no part of `mes`; the suggestion is its dot path.
        code: "C4V-REF-001",
        params: { reference: "db", suggestion: "erp.db" },
        at: "catalog/systems.c4v:17:17",
        target: "element:mes",
      },
    ]);
  });

  test("attribute groups are parts of their masterData object", async () => {
    const workspace = await link({
      "catalog/data.c4v": data,
      "catalog/systems.c4v": systems,
      "catalog/interfaces.c4v": `interface i erp -> crm "Kontakte" { carries kontakt }`,
      "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {}`,
      "departments/it/it.c4v": it,
      "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {}`,
    });
    expect(only(workspace, "C4V-REF-001")).toEqual([
      {
        code: "C4V-REF-001",
        params: { reference: "kontakt", suggestion: "kunde.kontakt" },
        at: "catalog/interfaces.c4v:0:44",
        target: "interface:i",
      },
    ]);
  });
});

describe("department-scoped elements", () => {
  const catalog = {
    "catalog/organization.c4v": organization,
    "catalog/systems.c4v": systems,
    "catalog/data.c4v": data,
    "departments/it/it.c4v": it,
  };

  const einkauf = `
    department einkauf "Einkauf" {
      role einkaeufer "Einkäufer/in" { uses erp.einkauf, bewertung, bewertung.tabelle }
      local system bewertung "Bewertung.xlsx" {
        category spreadsheet
        container tabelle "Tabelle"
        container makro "Makro"
        makro -> tabelle
      }
      local interface erp_bewertung erp -> bewertung "Umsätze" { carries kunde }
      process p2p "Procure-to-Pay" {
        step bestellen "Bestellen" { role einkaeufer  via erp_bewertung }
        step pruefen "Prüfen" { role vertrieb.innendienst }
      }
    }`;

  const vertrieb = `
    department vertrieb "Vertrieb" {
      role innendienst "Innendienst" { uses crm, einkauf.bewertung }
    }`;

  test("inside their department they are referenced by bare id, elsewhere by path", async () => {
    const workspace = await linkClean({
      ...catalog,
      "departments/einkauf/einkauf.c4v": einkauf,
      "departments/vertrieb/vertrieb.c4v": vertrieb,
    });
    const file = "departments/einkauf/einkauf.c4v";
    expect(target(workspace, file, "einkaeufer")).toBe("role:einkauf.einkaeufer");
    expect(targets(workspace, file, "bewertung")).toEqual([
      "element:einkauf.bewertung",
      "element:einkauf.bewertung",
    ]);
    expect(target(workspace, file, "bewertung.tabelle")).toBe("element:einkauf.bewertung.tabelle");
    expect(target(workspace, file, "erp_bewertung")).toBe("interface:einkauf.erp_bewertung");
    expect(target(workspace, file, "vertrieb.innendienst")).toBe("role:vertrieb.innendienst");
    // Parts of a local system, inside that system.
    expect(target(workspace, file, "makro")).toBe("element:einkauf.bewertung.makro");
    expect(target(workspace, "departments/vertrieb/vertrieb.c4v", "einkauf.bewertung")).toBe(
      "element:einkauf.bewertung",
    );
  });

  test("other departments' elements need the department path (did you mean …?)", async () => {
    const workspace = await link({
      ...catalog,
      "departments/einkauf/einkauf.c4v": einkauf,
      "departments/vertrieb/vertrieb.c4v": `
        department vertrieb "Vertrieb" {
          role innendienst "Innendienst" { uses bewertung }
          process o2c "Order-to-Cash" { step s "S" { role einkaeufer } }
        }`,
    });
    expect(summary(workspace.diagnostics)).toEqual([
      {
        code: "C4V-REF-001",
        params: { reference: "bewertung", suggestion: "einkauf.bewertung" },
        at: "departments/vertrieb/vertrieb.c4v:2:48",
        target: "role:vertrieb.innendienst",
      },
      {
        code: "C4V-REF-001",
        params: { reference: "einkaeufer", suggestion: "einkauf.einkaeufer" },
        at: "departments/vertrieb/vertrieb.c4v:3:58",
        target: "process:o2c",
      },
    ]);
  });

  test("the department's own elements come first, then the global namespace", async () => {
    const workspace = await linkClean({
      ...catalog,
      "departments/einkauf/einkauf.c4v": `
        department einkauf "Einkauf" {
          role r "R" { uses erp, crm }
          local system erp "ERP (Excel)" { category spreadsheet }
        }`,
      "departments/vertrieb/vertrieb.c4v": `
        department vertrieb "Vertrieb" { role r "R" { uses erp } }`,
    });
    expect(target(workspace, "departments/einkauf/einkauf.c4v", "erp")).toBe("element:einkauf.erp");
    expect(target(workspace, "departments/einkauf/einkauf.c4v", "crm")).toBe("element:crm");
    expect(target(workspace, "departments/vertrieb/vertrieb.c4v", "erp")).toBe("element:erp");
  });

  test("bare ids reach the department's elements in all of its files", async () => {
    const workspace = await linkClean({
      ...catalog,
      "departments/vertrieb/vertrieb.c4v": `
        department vertrieb "Vertrieb" {
          process o2c "Order-to-Cash" { step s "S" { role innendienst  system tool } }
        }`,
      "departments/vertrieb/rollen.c4v": `
        department vertrieb {
          role innendienst "Innendienst"
          local system tool "Tool" { category spreadsheet }
        }`,
      "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {}`,
    });
    const file = "departments/vertrieb/vertrieb.c4v";
    expect(target(workspace, file, "innendienst")).toBe("role:vertrieb.innendienst");
    expect(target(workspace, file, "tool")).toBe("element:vertrieb.tool");
  });

  test("local masterData groups are referenced relative to the department", async () => {
    const workspace = await linkClean({
      ...catalog,
      "departments/einkauf/einkauf.c4v": `
        department einkauf "Einkauf" {
          local masterData liste "Liste" { group g "G" { leading erp } }
          process p "P" { step s "S" { reads liste.g, einkauf.liste } }
        }`,
      "departments/vertrieb/vertrieb.c4v": `department vertrieb "Vertrieb" {}`,
    });
    const file = "departments/einkauf/einkauf.c4v";
    expect(target(workspace, file, "liste.g")).toBe("data:einkauf.liste.g");
    expect(target(workspace, file, "einkauf.liste")).toBe("data:einkauf.liste");
  });
});

describe("duplicates and determinism", () => {
  test("a duplicated id resolves to the first declaration by file path, then position", async () => {
    // The merge keeps the same declaration and reports the others (C4V-ID-001).
    const files = {
      "catalog/b.c4v": `system erp "ERP (b)" { external }`,
      "catalog/a.c4v": `system crm "CRM" { external } system erp "ERP (a1)" { external } system erp "ERP (a2)" { external }`,
      "catalog/c.c4v": `interface i crm -> erp "I" {}`,
    };
    const workspace = await link(files);
    const reference = workspace.files
      .find((file) => file.file === "catalog/c.c4v")
      ?.ast.declarations.find((declaration) => declaration.$type === "Interface");
    expect(reference?.$type === "Interface" && reference.target.ref?.displayName).toBe("ERP (a1)");
    expect(workspace.diagnostics).toEqual([]);
  });

  test("the result does not depend on the order of the files", async () => {
    const files = {
      ...{ "catalog/systems.c4v": systems, "catalog/data.c4v": data },
      "departments/it/it.c4v": it,
      "departments/vertrieb/vertrieb.c4v": `
        department vertrieb "Vertrieb" { role r "R" { uses erp.pps, pps, crmm } }`,
      "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {}`,
    };
    const forward = await link(files);
    const backward = await linkWorkspace(Object.entries(files).reverse());
    expect(backward.diagnostics).toEqual(forward.diagnostics);
    expect(backward.files.map((file) => file.file)).toEqual(forward.files.map((file) => file.file));
    expect(summary(forward.diagnostics)).toEqual([
      {
        code: "C4V-REF-001",
        params: { reference: "pps", suggestion: "erp.pps" },
        at: "departments/vertrieb/vertrieb.c4v:1:68",
        target: "role:vertrieb.r",
      },
      {
        code: "C4V-REF-001",
        params: { reference: "crmm", suggestion: "crm" },
        at: "departments/vertrieb/vertrieb.c4v:1:73",
        target: "role:vertrieb.r",
      },
    ]);
  });

  test("files other than .c4v are skipped", async () => {
    const workspace = await linkWorkspace([
      ["c4visual.json", `{ "dslVersion": "0" }`],
      ["departments/vertrieb/p.bpmn", "<definitions/>"],
      ["catalog/systems.c4v", `system erp "ERP" { external }`],
    ]);
    expect(workspace.files.map((file) => file.file)).toEqual(["catalog/systems.c4v"]);
  });

  test("concurrent calls are independent workspaces", async () => {
    const [a, b] = await Promise.all([
      link({ "catalog/a.c4v": `system erp "ERP" { external }  actor x "X" { uses erp }` }),
      link({ "catalog/b.c4v": `actor y "Y" { uses erp }` }),
    ]);
    expect(a.diagnostics).toEqual([]);
    expect(only(b, "C4V-REF-001")).toEqual([
      {
        code: "C4V-REF-001",
        params: { reference: "erp" },
        at: "catalog/b.c4v:0:19",
        target: "element:y",
      },
    ]);
  });

  test("a file with syntax errors still links; its SYN-001 comes with the linking findings", async () => {
    const workspace = await link({
      "catalog/a.c4v": `system erp "ERP" { external }`,
      "catalog/b.c4v": `actor x "X" { uses erp, crm }  actor y "Y" {`,
    });
    expect(workspace.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "C4V-REF-001",
      "C4V-SYN-001",
    ]);
    expect(target(workspace, "catalog/b.c4v", "erp")).toBe("element:erp");
  });
});
