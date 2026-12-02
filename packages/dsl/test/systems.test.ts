import { describe, expect, test } from "vitest";
import { ast } from "../src/index.js";
import { parse, parseOne, refs, statement, statements } from "./helpers.js";

describe("system (spec §7)", () => {
  const erp = parseOne(
    `system erp "ERP" {
      category erp
      vendor "Beispiel ERP AG"
      owner it
      level 4
      sites werk_a, werk_b
      supports auftragsabwicklung, finanzbuchhaltung
      tags "geschäftskritisch", "on-premises"
      url "https://erp.muster.example"
      properties {
        lifecycle "active"
        "contract end" "2028-12-31"
      }

      module pps "Produktionsplanung (PPS)" {
        supports produktionsplanung
      }
      module fibu "Finanzbuchhaltung"

      container app "ERP-Applikationsserver" {
        technology "Java"
        component api "REST-API" { technology "JAX-RS" }
        component jobs "Batch-Jobs"
      }
      container db "ERP-Datenbank" { technology "Microsoft SQL Server" }

      app -> db "liest und schreibt"
      app.api -> app.jobs
      app.jobs -> db "schreibt" {
        technology "JDBC"
        description "Nächtliche Verarbeitung"
      }
    }`,
    ast.isSystem,
  );

  test("id and display name", () => {
    expect([erp.name, erp.displayName]).toEqual(["erp", "ERP"]);
  });

  test("system statements", () => {
    expect(statement(erp, ast.isCategoryStatement).value).toBe("erp");
    expect(statement(erp, ast.isVendorStatement).value).toBe("Beispiel ERP AG");
    expect(statement(erp, ast.isOwnerStatement).target.$refText).toBe("it");
    expect(statement(erp, ast.isLevelStatement).value).toBe(4);
    expect(refs(statement(erp, ast.isSitesStatement).targets)).toEqual(["werk_a", "werk_b"]);
    expect(refs(statement(erp, ast.isSupportsStatement).targets)).toEqual([
      "auftragsabwicklung",
      "finanzbuchhaltung",
    ]);
  });

  test("common statements", () => {
    expect(statement(erp, ast.isTagsStatement).values).toEqual([
      "geschäftskritisch",
      "on-premises",
    ]);
    expect(statement(erp, ast.isUrlStatement).value).toBe("https://erp.muster.example");
    const entries = statement(erp, ast.isPropertiesStatement).entries;
    expect(entries.map((entry) => [entry.key, entry.value])).toEqual([
      ["lifecycle", "active"],
      ["contract end", "2028-12-31"],
    ]);
  });

  test("modules, with and without a block", () => {
    expect(erp.modules.map((module) => module.name)).toEqual(["pps", "fibu"]);
    const [pps, fibu] = erp.modules;
    expect(pps && refs(statement(pps, ast.isSupportsStatement).targets)).toEqual([
      "produktionsplanung",
    ]);
    expect(fibu?.statements).toEqual([]);
  });

  test("containers with technology and components", () => {
    expect(erp.containers.map((container) => container.name)).toEqual(["app", "db"]);
    const [app, db] = erp.containers;
    expect(app && statement(app, ast.isTechnologyStatement).value).toBe("Java");
    expect(app?.components.map((component) => component.name)).toEqual(["api", "jobs"]);
    const api = app?.components[0];
    expect(api && statement(api, ast.isTechnologyStatement).value).toBe("JAX-RS");
    expect(db && statement(db, ast.isTechnologyStatement).value).toBe("Microsoft SQL Server");
  });

  test("relationships between parts, by bare id or dot path", () => {
    expect(
      erp.relationships.map((relationship) => [
        relationship.source.$refText,
        relationship.target.$refText,
        relationship.label,
      ]),
    ).toEqual([
      ["app", "db", "liest und schreibt"],
      ["app.api", "app.jobs", undefined],
      ["app.jobs", "db", "schreibt"],
    ]);
    const withBlock = erp.relationships[2];
    expect(withBlock && statement(withBlock, ast.isTechnologyStatement).value).toBe("JDBC");
    expect(withBlock && statement(withBlock, ast.isDescriptionStatement).value).toBe(
      "Nächtliche Verarbeitung",
    );
  });

  test("external systems", () => {
    const portal = parseOne(
      `system speditionsportal "Speditionsportal" {
        external
        category logistics
      }`,
      ast.isSystem,
    );
    expect(statements(portal, ast.isExternalStatement)).toHaveLength(1);
  });

  test("repeated single-valued statements are all kept", () => {
    const system = parseOne(`system x "X" { owner it  owner vertrieb }`, ast.isSystem);
    expect(statements(system, ast.isOwnerStatement).map((owner) => owner.target.$refText)).toEqual([
      "it",
      "vertrieb",
    ]);
  });

  test("a system needs a display name and a block", () => {
    expect(parse(`system erp {}`).diagnostics).not.toEqual([]);
    expect(parse(`system erp "ERP"`).diagnostics).not.toEqual([]);
  });
});
