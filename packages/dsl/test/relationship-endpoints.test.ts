import { describe, expect, test } from "vitest";
import { link, linkClean, only } from "./link-helpers.js";

// C4V-REF-003 (spec §7): `->` inside a system relates only that system's own parts; integration
// between systems is an interface. A part of another system is reported at the endpoint.

const catalog = `
system erp "ERP" {
  external
  module pps "PPS"
  container app "App" { component api "API" }
  container db "DB"
  app -> db
}`;

describe("C4V-REF-003: relationship endpoint outside the enclosing system", () => {
  test("own parts by bare id, relative path or full path link cleanly", async () => {
    await linkClean({
      "catalog/systems.c4v": catalog,
      "catalog/mes.c4v": `
        system mes "MES" {
          external
          module bde "BDE"
          container app "App" { component api "API" }
          container db "DB"
          app -> db
          app.api -> db
          bde -> app.api
          mes.app -> mes.db
          mes.app.api -> app
        }`,
    });
  });

  test("a part of another system is an error at the endpoint, targeting the system", async () => {
    const workspace = await link({
      "catalog/systems.c4v": catalog,
      "catalog/mes.c4v": `system mes "MES" {\n  external\n  container app "App"\n  app -> erp.db\n}`,
    });
    expect(workspace.diagnostics).toEqual([
      {
        code: "C4V-REF-003",
        severity: "error",
        params: { element: "element:erp.db", system: "element:mes" },
        target: "element:mes",
        source: {
          file: "catalog/mes.c4v",
          range: { start: { line: 3, character: 9 }, end: { line: 3, character: 15 } },
        },
      },
    ]);
  });

  test("source and target are checked, modules and components too", async () => {
    const workspace = await link({
      "catalog/systems.c4v": catalog,
      "catalog/mes.c4v": `
        system mes "MES" {
          external
          container app "App"
          erp.pps -> erp.app.api
          erp.app -> app
        }`,
    });
    expect(only(workspace, "C4V-REF-003").map(params)).toEqual([
      { element: "element:erp.pps", system: "element:mes" },
      { element: "element:erp.app.api", system: "element:mes" },
      // `app` is the other endpoint: no suggestion that would relate it to itself.
      { element: "element:erp.app", system: "element:mes" },
    ]);
    expect(workspace.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "C4V-REF-003",
      "C4V-REF-003",
      "C4V-REF-003",
    ]);
  });

  test("local systems: their own parts link cleanly, a catalog system's part does not", async () => {
    const workspace = await link({
      "catalog/systems.c4v": `${catalog}
        system mes "MES" {
          external
          container app "App"
          app -> einkauf.tool.db
        }`,
      "departments/einkauf/einkauf.c4v": `
        department einkauf "Einkauf" {
          local system tool "Tool" {
            container ui "UI"
            container db "DB"
            ui -> db
            tool.ui -> einkauf.tool.db
            ui -> erp.db
          }
        }`,
    });
    expect(only(workspace, "C4V-REF-003").map(params)).toEqual([
      { element: "element:einkauf.tool.db", system: "element:mes" },
      { element: "element:erp.db", system: "element:einkauf.tool", suggestion: "db" },
    ]);
  });

  test("the own system's part of the same trailing id is the suggestion", async () => {
    const workspace = await link({
      "catalog/systems.c4v": catalog,
      "catalog/mes.c4v": `
        system mes "MES" {
          external
          module pps "PPS"
          container app "App" { component api "API" }
          container web "Web" { component db "DB-Zugriff" }
          container db "DB"
          app -> erp.db
          erp.pps -> app.api
          web -> erp.app.api
          app -> erp.app
          web -> erp.app
        }`,
      "catalog/bde.c4v": `
        system bde "BDE" {
          external
          container ui "UI" { component api "API" }
          ui -> erp.app.api
          ui -> erp.db
        }`,
    });
    expect(only(workspace, "C4V-REF-003").map(params)).toEqual([
      // bde: a component by its path relative to the system; no part `db`, no suggestion.
      { element: "element:erp.app.api", system: "element:bde", suggestion: "ui.api" },
      { element: "element:erp.db", system: "element:bde" },
      // mes: the direct part `db` comes before the component `web.db`.
      { element: "element:erp.db", system: "element:mes", suggestion: "db" },
      { element: "element:erp.pps", system: "element:mes", suggestion: "pps" },
      { element: "element:erp.app.api", system: "element:mes", suggestion: "app.api" },
      // The other endpoint is never the suggestion (`app -> app`); from `web` it is.
      { element: "element:erp.app", system: "element:mes" },
      { element: "element:erp.app", system: "element:mes", suggestion: "app" },
    ]);
  });

  test("a wrong kind stays C4V-REF-002 and an unknown endpoint C4V-REF-001", async () => {
    const workspace = await link({
      "catalog/systems.c4v": `${catalog}
        actor kunde "Kunde"
        system mes "MES" {
          external
          container app "App"
          app -> erp
          app -> kunde
          app -> erp.nirgends
        }`,
    });
    expect(workspace.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
      "C4V-REF-002",
      "C4V-REF-002",
      "C4V-REF-001",
    ]);
  });

  test("the parts of a duplicated system are its own (same key)", async () => {
    await linkClean({
      "catalog/a.c4v": `system erp "ERP" { external  container app "App"  container db "DB" }`,
      "catalog/b.c4v": `system erp "ERP" { external  container app "App"  container db "DB"  app -> erp.db }`,
    });
  });
});

function params(diagnostic: unknown): unknown {
  return (diagnostic as { params: unknown }).params;
}
