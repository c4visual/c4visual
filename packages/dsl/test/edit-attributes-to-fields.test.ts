import type { AttributesToFields } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { type LinkedWorkspace, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { DATA, FILES, fieldOf, findings, planned } from "./field-edit-helpers.js";
import { link } from "./link-helpers.js";

// `attributesToFields`: „Attribute in Felder umwandeln“, the conversion C4V-MD-010 asks
// for. A group's or an implicit group's `attributes` become fields in one operation; a second
// plan finds no `attributes` and is no edit.

const convert = (data: AttributesToFields["data"]): AttributesToFields => ({
  op: "attributesToFields",
  data,
});

describe("attributesToFields", () => {
  // The fixture is linked once for these cases.
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  test("a group's attributes become fields where the list stood; no C4V-MD-010 is left", async () => {
    expect(findings(before)).toContain("C4V-MD-010 data:kunde.kontakt");
    const result = await roundTrip(FILES, planned(convert("data:kunde.kontakt")), {
      linked: before,
    });
    // "Kundennummer" names the field `nummer` already; "Branche" once; the comment stays.
    expect(result.files[DATA]).toContain(
      [
        "    maintainedBy vertrieb",
        '    field branche "Branche"',
        '    field losgroesse "Losgröße" // aus dem Altsystem',
        '    field nummer "Kundennummer" { key }',
        "  }",
      ].join("\n"),
    );
    expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([[DATA, 1]]);
    expect(fieldOf(result.linked, "field:kunde.losgroesse")).toMatchObject({
      name: "Losgröße",
      group: "data:kunde.kontakt",
    });
    expect(findings(result.linked).filter((finding) => finding.startsWith("C4V-MD-010"))).toEqual(
      [],
    );
    expect(findings(result.linked)).toEqual(
      findings(before).filter((finding) => finding !== "C4V-MD-010 data:kunde.kontakt"),
    );
  });

  test("an implicit group's attributes, and a list whose entries all name fields already", async () => {
    const implicit = await roundTrip(FILES, planned(convert("data:arbeitsplan")), {
      linked: before,
    });
    expect(implicit.files[DATA]).toContain(
      [
        "  leading erp",
        '  field kapazitaet "Kapazität"',
        '  field kostenstelle "Kostenstelle"',
        "}",
      ].join("\n"),
    );
    expect(fieldOf(implicit.linked, "field:arbeitsplan.kapazitaet").group).toBeUndefined();

    const named = {
      [DATA]: [
        'masterData kunde "Kunde" {',
        "  leading erp",
        '  attributes "Kunden-Nummer"',
        '  field nummer "Kundennummer"',
        "}",
        "",
      ].join("\n"),
      "catalog/systems.c4v": 'system erp "ERP" {}\n',
    };
    const removed = await roundTrip(named, planned(convert("data:kunde")));
    expect(removed.files[DATA]).toBe(
      [
        'masterData kunde "Kunde" {',
        "  leading erp",
        '  field nummer "Kundennummer"',
        "}",
        "",
      ].join("\n"),
    );
  });

  test("a one-line block keeps its line for one field; without attributes there is no edit", async () => {
    const files = {
      [DATA]: 'masterData kunde "Kunde" { leading erp attributes "Branche" }\n',
      "catalog/systems.c4v": 'system erp "ERP" {}\n',
    };
    const result = await roundTrip(files, planned(convert("data:kunde")));
    expect(result.files[DATA]).toBe(
      'masterData kunde "Kunde" { leading erp field branche "Branche" }\n',
    );
    expect(planOperation(before, convert("data:kunde.kaufmaennisch"))).toMatchObject({
      files: [],
    });
  });

  test("two entries in a one-line block open the block", async () => {
    const files = {
      [DATA]: 'masterData kunde "Kunde" { leading erp attributes "Branche", "Größe" }\n',
      "catalog/systems.c4v": 'system erp "ERP" {}\n',
    };
    const result = await roundTrip(files, planned(convert("data:kunde")));
    expect(result.files[DATA]).toBe(
      [
        'masterData kunde "Kunde" {',
        "  leading erp",
        '  field branche "Branche"',
        '  field groesse "Größe"',
        "}",
        "",
      ].join("\n"),
    );
  });

  test("opening a one-line block keeps the comments between its braces", async () => {
    const files = {
      [DATA]:
        'masterData kunde "Kunde" { /* a */ leading erp /* b */ attributes "Branche", "Größe" /* c */ }\n',
      "catalog/systems.c4v": 'system erp "ERP" {}\n',
    };
    const result = await roundTrip(files, planned(convert("data:kunde")));
    expect(result.files[DATA]).toBe(
      [
        'masterData kunde "Kunde" {',
        "  /* a */ leading erp /* b */",
        '  field branche "Branche"',
        '  field groesse "Größe" /* c */',
        "}",
        "",
      ].join("\n"),
    );
  });

  test("refuses transaction data and an object with groups", () => {
    expect(planOperation(before, convert("data:rechnung"))).toEqual({
      reason: "wrong_kind",
      params: { element: "data:rechnung" },
    });
    expect(planOperation(before, convert("data:kunde"))).toEqual({
      reason: "wrong_kind",
      params: { element: "data:kunde", groups: "named" },
    });
  });
});
