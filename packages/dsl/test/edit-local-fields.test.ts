import { beforeAll, describe, expect, test } from "vitest";
import { type LinkedWorkspace, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { fieldOf, findings, planned } from "./field-edit-helpers.js";
import { link } from "./link-helpers.js";

// Promote and map of local data carry its fields (ADR-0022 update 2026-11-28): a promoted
// object keeps its fields under their catalog keys; a mapped one hands them to the catalog
// object, which keeps its own fields of the same id and takes the ones it lacks.

const SYSTEMS = "catalog/systems.c4v";
const DATA = "catalog/masterdata.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: 'system erp "ERP" {}\n',
  [DATA]: [
    'masterData kunde "Kundenstamm" {',
    "  leading erp",
    "}",
    "",
    'masterData lieferant "Lieferantenstamm" {',
    '  group einkauf "Einkaufsdaten" {',
    "    leading erp",
    "  }",
    "}",
    "",
    'transactionData besuch "Kundenbesuch" {',
    "  origin erp",
    '  field datum "Besuchsdatum" { type date }',
    "}",
    "",
  ].join("\n"),
  [VERTRIEB]: [
    'department vertrieb "Vertrieb" {',
    '  local masterData liste "Kundenliste" {',
    "    leading erp",
    "    // Die laufende Nummer der Liste.",
    '    field nr "Nr." { key }',
    "  }",
    '  local masterData lieferanten "Lieferantenliste" {',
    '    group einkauf "Einkauf" {',
    "      leading erp",
    '      field bewertung "Bewertung" { type number }',
    "    }",
    '    group qualitaet "Qualität" {',
    "      leading erp",
    '      field audit "Letztes Audit" { type date }',
    "    }",
    "  }",
    '  local transactionData bericht "Besuchsbericht" {',
    '    field datum "Datum" { type date }',
    "    // Wen der Vertrieb besucht hat.",
    '    field kunde "Kunde" { references kunde }',
    '    field einheit "Einheit" { type code }',
    "  }",
    '  local transactionData zeile "Berichtszeile" {',
    "    partOf bericht",
    '    field menge "Menge" {',
    "      type quantity",
    "      unit einheit",
    "    }",
    "  }",
    '  local transactionData notiz "Notiz" {',
    '    field liste "Liste" { references liste }',
    "  }",
    "}",
    "",
  ].join("\n"),
};

describe("promote and map of local data with fields", () => {
  // The fixture is linked once for these cases.
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  test("promoteLocal moves the fields with the object and renames their keys", async () => {
    const result = await roundTrip(
      FILES,
      planned({ op: "promoteLocal", local: "data:vertrieb.liste" }),
      { linked: before, idempotent: false },
    );
    expect(result.files[DATA]).toContain(
      [
        'masterData liste "Kundenliste" {',
        "  owner vertrieb",
        "  leading erp",
        "  // Die laufende Nummer der Liste.",
        '  field nr "Nr." { key }',
        "}",
      ].join("\n"),
    );
    expect(result.edit.renamedKeys).toEqual({
      "data:vertrieb.liste": "data:liste",
      "field:vertrieb.liste.nr": "field:liste.nr",
    });
    expect(fieldOf(result.linked, "field:liste.nr")).toMatchObject({
      parent: "data:liste",
      keyField: true,
    });
  });

  test("mapLocal keeps the target's field of an id, moves the others into it and keeps the line's unit", async () => {
    const result = await roundTrip(
      FILES,
      planned({ op: "mapLocal", local: "data:vertrieb.bericht", target: "data:besuch" }),
      { linked: before, idempotent: false },
    );
    // `datum` is the target's own; `kunde` (with its comment) and `einheit` move after it.
    expect(result.files[DATA]).toContain(
      [
        'transactionData besuch "Kundenbesuch" {',
        "  origin erp",
        '  field datum "Besuchsdatum" { type date }',
        "  // Wen der Vertrieb besucht hat.",
        '  field kunde "Kunde" { references kunde }',
        '  field einheit "Einheit" { type code }',
        "}",
      ].join("\n"),
    );
    // The line's header is the target now; its `unit einheit` reaches the moved field.
    expect(result.files[VERTRIEB]).toContain(
      ['  local transactionData zeile "Berichtszeile" {', "    partOf besuch"].join("\n"),
    );
    expect(result.files[VERTRIEB]).not.toContain("bericht");
    expect(result.edit.renamedKeys).toEqual({
      "data:vertrieb.bericht": "data:besuch",
      "field:vertrieb.bericht.datum": "field:besuch.datum",
      "field:vertrieb.bericht.einheit": "field:besuch.einheit",
      "field:vertrieb.bericht.kunde": "field:besuch.kunde",
    });
    expect(fieldOf(result.linked, "field:vertrieb.zeile.menge")).toMatchObject({
      unitField: "field:besuch.einheit",
    });
    expect(fieldOf(result.linked, "field:besuch.kunde")).toMatchObject({
      references: "data:kunde",
    });
    expect(findings(result.linked).filter((finding) => /^C4V-(SYN|REF)-/.test(finding))).toEqual(
      [],
    );
  });

  test("mapLocal moves a group's fields into the target's group of the same id; others go with the local", async () => {
    const result = await roundTrip(
      FILES,
      planned({ op: "mapLocal", local: "data:vertrieb.lieferanten", target: "data:lieferant" }),
      { linked: before, idempotent: false },
    );
    expect(result.files[DATA]).toContain(
      [
        '  group einkauf "Einkaufsdaten" {',
        "    leading erp",
        '    field bewertung "Bewertung" { type number }',
        "  }",
      ].join("\n"),
    );
    // The target has no group `qualitaet`: the field has no place and goes with the local.
    expect(result.files[DATA]).not.toContain("audit");
    expect(result.edit.renamedKeys).toEqual({
      "data:vertrieb.lieferanten": "data:lieferant",
      "field:vertrieb.lieferanten.bewertung": "field:lieferant.bewertung",
    });
  });

  test("mapLocal refuses a moved field that names a department's local data", () => {
    expect(
      planOperation(before, {
        op: "mapLocal",
        local: "data:vertrieb.notiz",
        target: "data:besuch",
      }),
    ).toEqual({
      reason: "depends_on_local",
      params: { element: "field:besuch.liste", local: "data:vertrieb.liste" },
    });
  });
});
