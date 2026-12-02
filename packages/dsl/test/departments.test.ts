import { describe, expect, test } from "vitest";
import { ast } from "../src/index.js";
import { parse, parseOne, refs, statement, statements } from "./helpers.js";

describe("department (spec §12)", () => {
  const einkauf = parseOne(
    `department einkauf "Einkauf" {
      description "Strategischer und operativer Einkauf"
      partOf geschaeftsfuehrung
      sites werk_a, werk_b

      role einkaeufer "Einkäufer/in" {
        count 6
        uses erp.einkauf, dms, lieferantenbewertung
      }
      role leitung "Einkaufsleitung"

      uses dms "Lieferantenverträge ablegen"
      uses erp

      local system lieferantenbewertung "Lieferantenbewertung.xlsx" { category spreadsheet }

      process p2p "Procure-to-Pay" {}
    }`,
    ast.isDepartment,
  );

  test("a declaration has an id and a display name", () => {
    expect([einkauf.name, einkauf.displayName]).toEqual(["einkauf", "Einkauf"]);
  });

  test("a contribution has no display name", () => {
    const contribution = parseOne(`department einkauf { uses dms }`, ast.isDepartment);
    expect([contribution.name, contribution.displayName]).toEqual(["einkauf", undefined]);
    expect(refs(statement(contribution, ast.isUsesStatement).targets)).toEqual(["dms"]);
  });

  test("partOf references the parent department, sites the sites", () => {
    expect(statement(einkauf, ast.isPartOfStatement).target.$refText).toBe("geschaeftsfuehrung");
    expect(refs(statement(einkauf, ast.isSitesStatement).targets)).toEqual(["werk_a", "werk_b"]);
    expect(statement(einkauf, ast.isDescriptionStatement).value).toBe(
      "Strategischer und operativer Einkauf",
    );
  });

  test("uses with and without a purpose, one node per statement", () => {
    const [dms, erp] = statements(einkauf, ast.isUsesStatement);
    expect([dms && refs(dms.targets), dms?.purpose]).toEqual([
      ["dms"],
      "Lieferantenverträge ablegen",
    ]);
    expect([erp && refs(erp.targets), erp?.purpose]).toEqual([["erp"], undefined]);
  });

  test("roles have a display name, count and uses; the block is optional", () => {
    const [einkaeufer, leitung] = einkauf.roles;
    expect([einkaeufer?.name, einkaeufer?.displayName]).toEqual(["einkaeufer", "Einkäufer/in"]);
    expect(einkaeufer && statement(einkaeufer, ast.isCountStatement).value).toBe(6);
    expect(einkaeufer && refs(statement(einkaeufer, ast.isUsesStatement).targets)).toEqual([
      "erp.einkauf",
      "dms",
      "lieferantenbewertung",
    ]);
    expect([leitung?.name, leitung?.displayName, leitung?.statements]).toEqual([
      "leitung",
      "Einkaufsleitung",
      [],
    ]);
  });

  test("nested declarations go to typed arrays, statements stay in source order", () => {
    expect(einkauf.locals.map((local) => [local.$type, local.name])).toEqual([
      ["System", "lieferantenbewertung"],
    ]);
    expect(einkauf.processes.map((process) => process.name)).toEqual(["p2p"]);
    expect(einkauf.statements.map((node) => node.$type)).toEqual([
      "DescriptionStatement",
      "PartOfStatement",
      "SitesStatement",
      "UsesStatement",
      "UsesStatement",
    ]);
  });

  test("role statements accept common attributes", () => {
    const department = parseOne(
      `department d "D" { role r "R" { description "Rolle" tags "intern" count 2 } }`,
      ast.isDepartment,
    );
    const [role] = department.roles;
    expect(role?.statements.map((node) => node.$type)).toEqual([
      "DescriptionStatement",
      "TagsStatement",
      "CountStatement",
    ]);
  });

  test("a department needs a block, a role a display name", () => {
    expect(parse(`department einkauf "Einkauf"`).diagnostics).not.toEqual([]);
    expect(parse(`department d "D" { role r }`).diagnostics).not.toEqual([]);
    expect(parse(`department d "D" { role r "R" { count "6" } }`).diagnostics).not.toEqual([]);
  });
});

describe("local declarations (spec §12)", () => {
  const department = parseOne(
    `department einkauf "Einkauf" {
      local system lieferantenbewertung "Lieferantenbewertung.xlsx" {
        description "Jährliche Bewertung"
        category spreadsheet
      }
      local interface erp_bewertung erp -> lieferantenbewertung "Umsätze je Lieferant" {
        protocol manual
        format xlsx
        trigger manual
        carries lieferant
      }
      local masterData bewertungskriterien "Bewertungskriterien" {
        leading lieferantenbewertung
        attributes "Gewichtung"
      }
      local transactionData lieferantenbewertung_jahr "Jahresbewertung" {
        origin lieferantenbewertung
      }
    }`,
    ast.isDepartment,
  );

  test("system, interface, masterData and transactionData reuse the catalog syntax", () => {
    expect(department.locals.map((local) => [local.$type, local.name, local.displayName])).toEqual([
      ["System", "lieferantenbewertung", "Lieferantenbewertung.xlsx"],
      ["Interface", "erp_bewertung", "Umsätze je Lieferant"],
      ["MasterData", "bewertungskriterien", "Bewertungskriterien"],
      ["TransactionData", "lieferantenbewertung_jahr", "Jahresbewertung"],
    ]);
    expect(department.locals.every((local) => local.$container === department)).toBe(true);
  });

  test("a local interface keeps protocol manual and trigger manual as values", () => {
    const iface = department.locals.find(ast.isInterface);
    if (iface === undefined) throw new Error("no local interface");
    expect([iface.source.$refText, iface.target.$refText]).toEqual(["erp", "lieferantenbewertung"]);
    expect(statement(iface, ast.isProtocolStatement).value).toBe("manual");
    expect(statement(iface, ast.isTriggerStatement).value).toBe("manual");
    expect(refs(statement(iface, ast.isCarriesStatement).targets)).toEqual(["lieferant"]);
  });

  test("catalog kinds need the local keyword inside a department", () => {
    const [diagnostic] = parse(`department d "D" { system s "S" {} }`).diagnostics;
    expect(diagnostic?.params.found).toBe("system");
    expect(String(diagnostic?.params.expected)).toContain("'local'");
  });

  test("local accepts only system, interface, masterData and transactionData", () => {
    const [diagnostic] = parse(`department d "D" { local actor a "A" }`).diagnostics;
    expect(diagnostic?.params).toEqual({
      found: "actor",
      expected: "'system', 'interface', 'masterData', 'transactionData'",
    });
  });
});
