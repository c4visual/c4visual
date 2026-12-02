import { describe, expect, test } from "vitest";
import { ast } from "../src/index.js";
import { parse, parseOne, refs, statement } from "./helpers.js";

describe("company, legalEntity, site (spec §6)", () => {
  const company = parseOne(
    `company muster "Muster Fertigung GmbH" {
      description "Komponenten"
      legalEntity mf_gmbh "Muster Fertigung GmbH"
      legalEntity mf_service "Muster Service GmbH" {
        description "Ersatzteile"
      }
      site werk_a "Werk A" {
        city "Musterstadt"
        legalEntity mf_gmbh
      }
      site werk_b "Werk B"
    }`,
    ast.isCompany,
  );

  test("company has an id, a display name and common statements", () => {
    expect(company.name).toBe("muster");
    expect(company.displayName).toBe("Muster Fertigung GmbH");
    expect(statement(company, ast.isDescriptionStatement).value).toBe("Komponenten");
  });

  test("legal entities are declared with or without a block", () => {
    expect(company.legalEntities.map((entity) => [entity.name, entity.displayName])).toEqual([
      ["mf_gmbh", "Muster Fertigung GmbH"],
      ["mf_service", "Muster Service GmbH"],
    ]);
    const [, service] = company.legalEntities;
    expect(service && statement(service, ast.isDescriptionStatement).value).toBe("Ersatzteile");
  });

  test("sites have a city and reference a legal entity", () => {
    const [werk_a, werk_b] = company.sites;
    expect(werk_a?.name).toBe("werk_a");
    expect(werk_a && statement(werk_a, ast.isCityStatement).value).toBe("Musterstadt");
    expect(werk_a && statement(werk_a, ast.isLegalEntityStatement).target.$refText).toBe("mf_gmbh");
    expect(werk_b?.displayName).toBe("Werk B");
    expect(werk_b?.statements).toEqual([]);
  });

  test("a company needs a block", () => {
    expect(parse(`company muster "Muster"`).diagnostics).not.toEqual([]);
  });
});

describe("actor (spec §6)", () => {
  test("actor without a block", () => {
    const actor = parseOne(`actor lieferant "Lieferant"`, ast.isActor);
    expect([actor.name, actor.displayName, actor.statements]).toEqual([
      "lieferant",
      "Lieferant",
      [],
    ]);
  });

  test("actor uses elements, optionally with a purpose", () => {
    const actor = parseOne(
      `actor kunde "Kunde" {
        description "Industriekunde (B2B)"
        uses webshop
        uses erp.vertrieb, dms "Rechnungen abrufen"
      }`,
      ast.isActor,
    );
    const [first, second] = actor.statements.filter(ast.isUsesStatement);
    expect(first && refs(first.targets)).toEqual(["webshop"]);
    expect(first?.purpose).toBeUndefined();
    expect(second && refs(second.targets)).toEqual(["erp.vertrieb", "dms"]);
    expect(second?.purpose).toBe("Rechnungen abrufen");
  });
});
