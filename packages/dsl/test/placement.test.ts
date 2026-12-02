import { describe, expect, test } from "vitest";
import { sourceFileArea } from "../src/index.js";
import { link, summary } from "./link-helpers.js";

// C4V-FILE-001 and C4V-FILE-002: what a file may declare depends on its folder (spec §3).
// C4V-FILE-003 and C4V-FILE-004 (department declarations and contributions) are the merge's:
// packages/model/test/merge.test.ts.

describe("sourceFileArea", () => {
  test.each([
    ["catalog/systems.c4v", { area: "catalog" }],
    ["catalog/it/erp.c4v", { area: "catalog" }],
    ["departments/einkauf/einkauf.c4v", { area: "department", department: "einkauf" }],
    ["departments/einkauf/prozesse/p2p.c4v", { area: "department", department: "einkauf" }],
    ["departments/einkauf.c4v", { area: "other" }],
    ["catalog.c4v", { area: "other" }],
    ["model/a.c4v", { area: "other" }],
    ["Catalog/systems.c4v", { area: "other" }],
  ])("%s", (file, area) => {
    expect(sourceFileArea(file)).toEqual(area);
  });
});

describe("C4V-FILE-001: department block id does not match its folder", () => {
  test("declarations and contributions alike, at the block's id", async () => {
    const workspace = await link({
      "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {}`,
      "departments/einkauf/vertrieb.c4v": `department vertrieb "Vertrieb" {}  department einkaeuf {}`,
    });
    expect(summary(workspace.diagnostics)).toEqual([
      {
        code: "C4V-FILE-001",
        params: { department: "org:vertrieb", folder: "einkauf" },
        at: "departments/einkauf/vertrieb.c4v:0:11",
        target: "org:vertrieb",
      },
      {
        code: "C4V-FILE-001",
        params: { department: "org:einkaeuf", folder: "einkauf" },
        at: "departments/einkauf/vertrieb.c4v:0:46",
        target: "org:einkaeuf",
      },
    ]);
    expect(workspace.diagnostics.map((diagnostic) => diagnostic.severity)).toEqual([
      "error",
      "error",
    ]);
  });
});

describe("C4V-FILE-002: element declared in the wrong place", () => {
  test("catalog kinds without `local` in a department file", async () => {
    const workspace = await link({
      "departments/einkauf/einkauf.c4v": `
        department einkauf "Einkauf" { local system ok "OK" { category spreadsheet } }
        system tool "Tool" { external }
        actor kunde "Kunde"
        masterData liste "Liste" { leading tool }
        transactionData beleg "Beleg"
        interface i tool -> kunde "I" {}
        capability cap "Capability"
        zone z "Zone"
        asset a "Asset"
        company c "Company" {}`,
    });
    expect(
      summary(workspace.diagnostics).map((diagnostic) => {
        const { code, params, target } = diagnostic as Record<string, unknown>;
        return [code, params, target];
      }),
    ).toEqual([
      ["C4V-FILE-002", { kind: "system", id: "tool" }, "element:tool"],
      ["C4V-FILE-002", { kind: "actor", id: "kunde" }, "element:kunde"],
      ["C4V-FILE-002", { kind: "masterData", id: "liste" }, "data:liste"],
      ["C4V-FILE-002", { kind: "transactionData", id: "beleg" }, "data:beleg"],
      ["C4V-FILE-002", { kind: "interface", id: "i" }, "interface:i"],
      ["C4V-FILE-002", { kind: "capability", id: "cap" }, "capability:cap"],
      ["C4V-FILE-002", { kind: "zone", id: "z" }, "element:z"],
      ["C4V-FILE-002", { kind: "asset", id: "a" }, "element:a"],
      ["C4V-FILE-002", { kind: "company", id: "c" }, "org:c"],
    ]);
  });

  test("a department in the catalog", async () => {
    const workspace = await link({ "catalog/org.c4v": `department einkauf "Einkauf" {}` });
    expect(summary(workspace.diagnostics)).toEqual([
      {
        code: "C4V-FILE-002",
        params: { kind: "department", id: "einkauf" },
        at: "catalog/org.c4v:0:11",
        target: "org:einkauf",
      },
    ]);
  });

  test("misplaced declarations still link", async () => {
    const workspace = await link({
      "catalog/org.c4v": `department einkauf "Einkauf" { uses tool }`,
      "departments/einkauf/einkauf.c4v": `system tool "Tool" { owner einkauf }`,
    });
    expect(workspace.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "C4V-FILE-002",
      "C4V-FILE-002",
    ]);
  });

  test("files outside catalog/ and departments/<id>/ have no placement rules", async () => {
    const workspace = await link({
      "model/a.c4v": `department einkauf "Einkauf" {}  system tool "Tool" { external }`,
      "departments/x.c4v": `department vertrieb "Vertrieb" {}  system crm "CRM" { external }`,
    });
    expect(workspace.diagnostics).toEqual([]);
  });
});
