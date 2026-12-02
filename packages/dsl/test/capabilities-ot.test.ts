import { describe, expect, test } from "vitest";
import { ast } from "../src/index.js";
import { parseOne, statement } from "./helpers.js";

describe("capability (spec §10)", () => {
  test("capabilities nest to any depth", () => {
    const supplyChain = parseOne(
      `capability supply_chain "Supply Chain" {
        description "L1"
        capability beschaffung "Beschaffung" {
          capability bestellabwicklung "Bestellabwicklung"
        }
        capability bestandsfuehrung "Bestandsführung"
      }`,
      ast.isCapability,
    );
    expect([supplyChain.name, supplyChain.displayName]).toEqual(["supply_chain", "Supply Chain"]);
    expect(statement(supplyChain, ast.isDescriptionStatement).value).toBe("L1");
    expect(supplyChain.children.map((child) => child.name)).toEqual([
      "beschaffung",
      "bestandsfuehrung",
    ]);
    expect(supplyChain.children[0]?.children.map((child) => child.displayName)).toEqual([
      "Bestellabwicklung",
    ]);
  });
});

describe("zone and asset (spec §11)", () => {
  test("zone at a site with a level", () => {
    const zone = parseOne(
      `zone ot_werk_b "Fertigungsnetz Werk B" {
        site werk_b
        level 2
      }`,
      ast.isZone,
    );
    expect([zone.name, zone.displayName]).toEqual(["ot_werk_b", "Fertigungsnetz Werk B"]);
    expect(statement(zone, ast.isSiteStatement).target.$refText).toBe("werk_b");
    expect(statement(zone, ast.isLevelStatement).value).toBe(2);
  });

  test("asset with kind, zone, level and vendor", () => {
    const asset = parseOne(
      `asset cnc_01 "5-Achs-Fräszentrum" {
        kind machine
        zone ot_werk_b
        level 1
        vendor "Beispiel Werkzeugmaschinen AG"
      }`,
      ast.isAsset,
    );
    expect([asset.name, asset.displayName]).toEqual(["cnc_01", "5-Achs-Fräszentrum"]);
    expect(statement(asset, ast.isKindStatement).value).toBe("machine");
    expect(statement(asset, ast.isZoneStatement).target.$refText).toBe("ot_werk_b");
    expect(statement(asset, ast.isLevelStatement).value).toBe(1);
    expect(statement(asset, ast.isVendorStatement).value).toBe("Beispiel Werkzeugmaschinen AG");
  });

  test("zone and asset without a block", () => {
    expect(parseOne(`zone z "Z"`, ast.isZone).statements).toEqual([]);
    expect(parseOne(`asset a "A"`, ast.isAsset).statements).toEqual([]);
  });
});
