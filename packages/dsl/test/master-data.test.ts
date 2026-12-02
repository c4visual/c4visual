import { describe, expect, test } from "vitest";
import { ast } from "../src/index.js";
import { parseOne, refs, statement, statements } from "./helpers.js";

describe("masterData with attribute groups (spec §8)", () => {
  const material = parseOne(
    `masterData material "Materialstamm" {
      description "Eigenfertigungs-, Kauf- und Ersatzteile"
      key "Materialnummer"
      owner produktion

      group konstruktion "Konstruktionsdaten" {
        leading plm
        maintainedBy konstruktion
        consumers erp
        attributes "Benennung", "Zeichnungsnummer"
      }
      group dispo "Dispositionsdaten" {
        leading erp.pps
        maintainedBy produktion, einkauf
      }
      group archiv "Archivdaten"

      consumers mes, wms, webshop
    }`,
    ast.isMasterData,
  );

  test("object statements", () => {
    expect([material.name, material.displayName]).toEqual(["material", "Materialstamm"]);
    expect(statement(material, ast.isKeyStatement).value).toBe("Materialnummer");
    expect(statement(material, ast.isOwnerStatement).target.$refText).toBe("produktion");
    expect(refs(statement(material, ast.isConsumersStatement).targets)).toEqual([
      "mes",
      "wms",
      "webshop",
    ]);
  });

  test("groups with leading, maintainedBy, consumers and attributes", () => {
    expect(material.groups.map((group) => [group.name, group.displayName])).toEqual([
      ["konstruktion", "Konstruktionsdaten"],
      ["dispo", "Dispositionsdaten"],
      ["archiv", "Archivdaten"],
    ]);
    const [konstruktion, dispo, archiv] = material.groups;
    if (konstruktion === undefined || dispo === undefined) throw new Error("groups missing");
    expect(statement(konstruktion, ast.isLeadingStatement).target.$refText).toBe("plm");
    expect(refs(statement(konstruktion, ast.isMaintainedByStatement).targets)).toEqual([
      "konstruktion",
    ]);
    expect(refs(statement(konstruktion, ast.isConsumersStatement).targets)).toEqual(["erp"]);
    expect(statement(konstruktion, ast.isAttributesStatement).values).toEqual([
      "Benennung",
      "Zeichnungsnummer",
    ]);
    expect(statement(dispo, ast.isLeadingStatement).target.$refText).toBe("erp.pps");
    expect(refs(statement(dispo, ast.isMaintainedByStatement).targets)).toEqual([
      "produktion",
      "einkauf",
    ]);
    expect(archiv?.statements).toEqual([]);
  });
});

describe("masterData with an implicit group (spec §8)", () => {
  test("object-level group statements", () => {
    const arbeitsplan = parseOne(
      `masterData arbeitsplan "Arbeitsplan" {
        leading erp
        maintainedBy produktion
        consumers mes
        attributes "Arbeitsgänge"
      }`,
      ast.isMasterData,
    );
    expect(arbeitsplan.groups).toEqual([]);
    expect(statement(arbeitsplan, ast.isLeadingStatement).target.$refText).toBe("erp");
    expect(refs(statement(arbeitsplan, ast.isMaintainedByStatement).targets)).toEqual([
      "produktion",
    ]);
    expect(refs(statement(arbeitsplan, ast.isConsumersStatement).targets)).toEqual(["mes"]);
    expect(statement(arbeitsplan, ast.isAttributesStatement).values).toEqual(["Arbeitsgänge"]);
  });

  test("every leading statement is kept, for C4V-MD-002", () => {
    const group = parseOne(
      `masterData kunde "Kunde" { group kontakt "Kontakt" { leading crm leading erp } }`,
      ast.isMasterData,
    ).groups[0];
    expect(
      group && statements(group, ast.isLeadingStatement).map((s) => s.target.$refText),
    ).toEqual(["crm", "erp"]);
  });
});

describe("transactionData (spec §8)", () => {
  test("with an origin", () => {
    const auftrag = parseOne(
      `transactionData fertigungsauftrag "Fertigungsauftrag" {
        description "Aufträge an die Fertigung"
        origin erp.pps
      }`,
      ast.isTransactionData,
    );
    expect([auftrag.name, auftrag.displayName]).toEqual(["fertigungsauftrag", "Fertigungsauftrag"]);
    expect(statement(auftrag, ast.isOriginStatement).target.$refText).toBe("erp.pps");
  });

  test("without a block", () => {
    const daten = parseOne(
      `transactionData maschinendaten "Maschinendaten"`,
      ast.isTransactionData,
    );
    expect(daten.statements).toEqual([]);
  });
});
