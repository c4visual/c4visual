import type { AddField } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { type LinkedWorkspace, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { DATA, FILES, fieldOf, findings, planned, VERTRIEB } from "./field-edit-helpers.js";
import { link } from "./link-helpers.js";

// `addField` (ADR-0022 update 2026-11-28): a field in a named group, an implicit group,
// transaction data and a department's local data, through the round-trip harness (idempotent: a
// second plan of the same operation is no edit).

const add = (fields: Omit<AddField, "op">): AddField => ({ op: "addField", ...fields });

describe("addField", () => {
  // The fixture is linked once for these cases.
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  test("a named group without fields: a block in the example's order, after the group's statements", async () => {
    const result = await roundTrip(
      FILES,
      planned(
        add({
          data: "data:kunde.kaufmaennisch",
          name: "Branche",
          description: "Die Branche des Kunden.",
          type: "code",
          references: "data:branche",
          values: [{ code: "MB", label: "Maschinenbau" }, { code: "SO" }],
          aliases: ["Industry", "Industry"],
          caveats: ["Nur für Neukunden gepflegt."],
        }),
      ),
      { linked: before },
    );
    expect(result.files[DATA]).toContain(
      [
        '  group kaufmaennisch "Kaufmännische Daten" {',
        "    leading erp",
        '    field branche "Branche" {',
        "      type code",
        "      references branche",
        '      value "MB" "Maschinenbau"',
        '      value "SO"',
        '      description "Die Branche des Kunden."',
        '      aliases "Industry"',
        '      caveat "Nur für Neukunden gepflegt."',
        "    }",
        "  }",
      ].join("\n"),
    );
    expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([[DATA, 1]]);
    expect(fieldOf(result.linked, "field:kunde.branche")).toMatchObject({
      kind: "field",
      name: "Branche",
      parent: "data:kunde",
      group: "data:kunde.kaufmaennisch",
      description: "Die Branche des Kunden.",
      type: "code",
      keyField: false,
      references: "data:branche",
      values: [{ code: "MB", label: "Maschinenbau" }, { code: "SO" }],
      aliases: ["Industry"],
      caveats: ["Nur für Neukunden gepflegt."],
    });
  });

  test("a group with fields gets it after its last field; one statement stays on the field's line", async () => {
    const result = await roundTrip(
      FILES,
      planned(add({ data: "data:kunde.kontakt", name: "Kundengruppe", keyField: true })),
      { linked: before },
    );
    expect(result.files[DATA]).toContain(
      [
        '    field nummer "Kundennummer" { key }',
        '    field kundengruppe "Kundengruppe" { key }',
        "  }",
      ].join("\n"),
    );
    expect(fieldOf(result.linked, "field:kunde.kundengruppe")).toMatchObject({
      group: "data:kunde.kontakt",
      keyField: true,
    });
  });

  test("the implicit group of an object without groups, and transaction data with a header's unit field", async () => {
    const implicit = await roundTrip(
      FILES,
      planned(add({ data: "data:arbeitsplan", name: "Vorgabezeit", type: "number" })),
      { linked: before },
    );
    expect(implicit.files[DATA]).toContain(
      [
        '  attributes "Kapazität", "Kostenstelle"',
        '  field vorgabezeit "Vorgabezeit" { type number }',
        "}",
      ].join("\n"),
    );
    const vorgabezeit = fieldOf(implicit.linked, "field:arbeitsplan.vorgabezeit");
    expect(vorgabezeit).toMatchObject({ parent: "data:arbeitsplan", type: "number" });
    expect(vorgabezeit.group).toBeUndefined();

    // A line's unit from its header's field (`partOf rechnung`), by the field's id.
    const line = await roundTrip(
      FILES,
      planned(
        add({
          data: "data:rechnungsposition",
          name: "Bruttowert",
          type: "amount",
          unitField: "field:rechnung.waehrung",
        }),
      ),
      { linked: before },
    );
    expect(line.files[DATA]).toContain(
      [
        '    unit "EUR"',
        "  }",
        '  field bruttowert "Bruttowert" {',
        "    type amount",
        "    unit waehrung",
        "  }",
        "}",
      ].join("\n"),
    );
    expect(fieldOf(line.linked, "field:rechnungsposition.bruttowert")).toMatchObject({
      unitField: "field:rechnung.waehrung",
    });

    // Transaction data without fields and without a block: it gets one.
    const brace = await roundTrip(
      FILES,
      planned(add({ data: "data:lagerbestand", name: "Stichtag", keyField: true, type: "date" })),
      { linked: before },
    );
    expect(brace.files[DATA]).toContain(
      [
        'transactionData lagerbestand "Lagerbestand" {',
        '  field stichtag "Stichtag" {',
        "    key",
        "    type date",
        "  }",
        "}",
      ].join("\n"),
    );
  });

  test("a department's local data: its fields are keyed by the local path", async () => {
    const result = await roundTrip(
      FILES,
      planned(add({ data: "data:vertrieb.liste", name: "Name", references: "data:kunde" })),
      { linked: before },
    );
    expect(result.files[VERTRIEB]).toContain(
      ['    field nr "Nr." { key }', '    field name "Name" { references kunde }', "  }"].join(
        "\n",
      ),
    );
    expect(fieldOf(result.linked, "field:vertrieb.liste.name")).toMatchObject({
      parent: "data:vertrieb.liste",
      references: "data:kunde",
    });
  });

  test("ids are unique per object across its groups; the same field again is no edit", async () => {
    // `nummer` is a field of the group `kontakt`, so it is taken in `kaufmaennisch` too.
    expect(
      planOperation(before, add({ data: "data:kunde.kaufmaennisch", name: "Nr", id: "nummer" })),
    ).toEqual({
      reason: "id_taken",
      params: { id: "nummer", element: "field:kunde.nummer", suggestion: "nummer_2" },
    });
    expect(
      planOperation(before, add({ data: "data:kunde.kaufmaennisch", name: "N", id: "type" })),
    ).not.toMatchObject({ reason: "invalid_id" });
    expect(
      planOperation(before, add({ data: "data:kunde.kaufmaennisch", name: "N", id: "group" })),
    ).toMatchObject({
      reason: "invalid_id",
      params: { id: "group" },
    });
    // Without an id: the suggestion from the name; a field that holds it all already: no edit.
    expect(
      planOperation(
        before,
        add({ data: "data:kunde.kontakt", name: "Kundennummer", id: "nummer", keyField: true }),
      ),
    ).toMatchObject({ files: [], creates: [], deletes: [] });
    const suggested = planOperation(before, add({ data: "data:rechnung", name: "Nummer" }));
    expect(suggested).toMatchObject({ files: [{ file: DATA }] });
  });

  test("a name whose id is a reserved word: the suggestion skips it, and planning again is no edit", async () => {
    // `key` is a reserved word, so the name `Key` suggests `key_2`, which another field has.
    const files = {
      "catalog/systems.c4v": 'system erp "ERP" {}\n',
      [DATA]: 'transactionData t "T" {\n  origin erp\n  field key_2 "Alter Schlüssel"\n}\n',
    };
    const result = await roundTrip(files, planned(add({ data: "data:t", name: "Key" })));
    expect(result.files[DATA]).toBe(
      'transactionData t "T" {\n  origin erp\n  field key_2 "Alter Schlüssel"\n  field key_3 "Key"\n}\n',
    );
  });

  test("refuses what has no record, a wrong type or unit, and the catalog naming local data", () => {
    expect(planOperation(before, add({ data: "data:kunde", name: "X" }))).toEqual({
      reason: "wrong_kind",
      params: { element: "data:kunde", groups: "named" },
    });
    expect(planOperation(before, add({ data: "data:fehlt", name: "X" }))).toEqual({
      reason: "not_found",
      params: { element: "data:fehlt" },
    });
    expect(
      planOperation(before, add({ data: "data:rechnung", name: "X", type: "currency" as "text" })),
    ).toEqual({ reason: "wrong_kind", params: { type: "currency" } });
    expect(
      planOperation(
        before,
        add({
          data: "data:rechnung",
          name: "X",
          unit: "EUR",
          unitField: "field:rechnung.waehrung",
        }),
      ),
    ).toEqual({ reason: "wrong_kind", params: { element: "field:rechnung.waehrung" } });
    // A unit field of another record, a reference to a system, the catalog naming local data.
    expect(
      planOperation(
        before,
        add({ data: "data:rechnung", name: "X", unitField: "field:kunde.nummer" }),
      ),
    ).toEqual({ reason: "wrong_kind", params: { element: "field:kunde.nummer" } });
    expect(
      planOperation(before, add({ data: "data:rechnung", name: "X", references: "data:fehlt" })),
    ).toMatchObject({ reason: "not_found" });
    expect(
      planOperation(
        before,
        add({ data: "data:rechnung", name: "Liste", references: "data:vertrieb.liste" }),
      ),
    ).toEqual({
      reason: "depends_on_local",
      params: { element: "field:rechnung.liste", local: "data:vertrieb.liste" },
    });
  });

  test("the fields compile without new findings", async () => {
    // The ERP leads the Branchen; the CRM's customer number would be C4V-KPI-011's finding.
    const result = await roundTrip(
      FILES,
      planned(add({ data: "data:rechnung", name: "Branche", references: "data:branche" })),
      { linked: before },
    );
    expect(findings(result.linked)).toEqual(findings(before));
  });
});
