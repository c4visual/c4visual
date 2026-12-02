import type { SetElementField } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { type LinkedWorkspace, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { DATA, FILES, fieldOf, planned, VERTRIEB } from "./field-edit-helpers.js";
import { link } from "./link-helpers.js";

// `setElementField` on a field (`ELEMENT_FIELDS.field`): each of a field's statements set,
// replaced and cleared through the round-trip harness (idempotent), in the example's order.

type FieldOperation = Omit<SetElementField, "op" | "element">;
const set = (element: SetElementField["element"], field: FieldOperation): SetElementField => ({
  op: "setElementField",
  element,
  ...field,
});

describe("setElementField on a field", () => {
  // The fixture is linked once for these cases.
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  async function edited(operation: SetElementField, files = FILES) {
    return roundTrip(files, planned(operation), files === FILES ? { linked: before } : {});
  }

  test("type and the key flag: set on the field's line, replaced and removed", async () => {
    const typed = await edited(set("field:rechnung.nummer", { type: "text" }));
    expect(typed.files[DATA]).toContain('  field nummer "Rechnungsnummer" { key type text }\n');
    const replaced = await edited(set("field:rechnung.waehrung", { type: "legalEntity" }));
    expect(replaced.files[DATA]).toContain('  field waehrung "Währung" { type legalEntity }\n');
    expect(fieldOf(replaced.linked, "field:rechnung.waehrung").type).toBe("legalEntity");
    const removed = await edited(set("field:rechnung.waehrung", { type: null }));
    // The block stays as the removal primitive leaves a one-line block (`{ }`).
    expect(removed.files[DATA]).toContain('  field waehrung "Währung" { }\n');
    const keyed = await edited(set("field:rechnung.waehrung", { keyField: true }));
    expect(keyed.files[DATA]).toContain('  field waehrung "Währung" { key type code }\n');
    expect(fieldOf(keyed.linked, "field:rechnung.waehrung").keyField).toBe(true);
    const unkeyed = await edited(set("field:rechnung.nummer", { keyField: false }));
    expect(unkeyed.files[DATA]).toContain('  field nummer "Rechnungsnummer" { }\n');
  });

  test("unit: a literal or a field of the record or its header, in the one unit statement", async () => {
    const field = await edited(
      set("field:rechnungsposition.nettowert", { unitField: "field:rechnung.waehrung" }),
    );
    expect(field.files[DATA]).toContain("    type amount\n    unit waehrung\n");
    expect(fieldOf(field.linked, "field:rechnungsposition.nettowert")).toMatchObject({
      unitField: "field:rechnung.waehrung",
    });
    const literal = await edited(set("field:rechnungsposition.nettowert", { unit: "USD" }));
    expect(literal.files[DATA]).toContain('    unit "USD"\n');
    const back = await edited(
      set("field:rechnungsposition.nettowert", { unit: "EUR" }),
      field.files,
    );
    expect(back.files[DATA]).toBe(FILES[DATA]);
    const removed = await edited(set("field:rechnungsposition.nettowert", { unitField: null }));
    expect(removed.files[DATA]).toContain(
      '  field nettowert "Nettowert" {\n    type amount\n  }\n',
    );
    expect(
      planOperation(
        before,
        set("field:rechnungsposition.nettowert", { unitField: "field:kunde.nummer" }),
      ),
    ).toEqual({ reason: "wrong_kind", params: { element: "field:kunde.nummer" } });
  });

  test("the code list: codes and labels in order, the surplus removed, new ones after the last", async () => {
    const added = await edited(
      set("field:rechnung.waehrung", {
        values: [{ code: "EUR", label: "Euro" }, { code: "USD" }],
      }),
    );
    expect(added.files[DATA]).toContain(
      [
        '  field waehrung "Währung" {',
        "    type code",
        '    value "EUR" "Euro"',
        '    value "USD"',
        "  }",
      ].join("\n"),
    );
    expect(fieldOf(added.linked, "field:rechnung.waehrung").values).toEqual([
      { code: "EUR", label: "Euro" },
      { code: "USD" },
    ]);
    const changed = await edited(
      set("field:rechnung.waehrung", {
        values: [{ code: "EUR" }, { code: "CHF", label: "Franken" }],
      }),
      added.files,
    );
    expect(changed.files[DATA]).toContain('    value "EUR"\n    value "CHF" "Franken"\n');
    const relabelled = await edited(
      set("field:rechnung.datum", { values: [{ code: "Y", label: "Neu" }, { code: "Z" }] }),
    );
    expect(relabelled.files[DATA]).toContain(
      '    type date\n    value "Y" "Neu"\n    value "Z"\n  }',
    );
    const cleared = await edited(set("field:rechnung.datum", { values: [] }));
    expect(cleared.files[DATA]).toContain('  field datum "Rechnungsdatum" {\n    type date\n  }');
  });

  test("references, description, aliases and caveats in the example's order; the name", async () => {
    const references = await edited(set("field:rechnung.nummer", { references: "data:kunde" }));
    expect(references.files[DATA]).toContain(
      '  field nummer "Rechnungsnummer" { key references kunde }\n',
    );
    const description = await edited(
      set("field:rechnung.datum", { description: "Das Datum der Rechnung." }),
    );
    expect(description.files[DATA]).toContain(
      '    value "X" "Alt"\n    description "Das Datum der Rechnung."\n  }',
    );
    const aliases = await edited(set("field:rechnung.datum", { aliases: ["Belegdatum"] }));
    expect(aliases.files[DATA]).toContain('    value "X" "Alt"\n    aliases "Belegdatum"\n  }');
    const caveats = await edited(
      set("field:rechnung.datum", { caveats: ["Bei Sammelrechnungen", "Ohne Uhrzeit"] }),
    );
    expect(caveats.files[DATA]).toContain(
      '    value "X" "Alt"\n    caveat "Bei Sammelrechnungen"\n    caveat "Ohne Uhrzeit"\n  }',
    );
    expect(fieldOf(caveats.linked, "field:rechnung.datum").caveats).toEqual([
      "Bei Sammelrechnungen",
      "Ohne Uhrzeit",
    ]);
    const named = await edited(set("field:rechnung.datum", { name: "Belegdatum" }));
    expect(named.files[DATA]).toContain('  field datum "Belegdatum" {\n');
    // A local object's field.
    const local = await edited(set("field:vertrieb.liste.nr", { description: "Laufende Nummer" }));
    expect(local.files[VERTRIEB]).toContain(
      '    field nr "Nr." { key description "Laufende Nummer" }\n',
    );
  });

  test("refuses a field of another kind's list, a wrong type and the catalog naming local data", () => {
    expect(planOperation(before, set("field:rechnung.nummer", { owner: "org:vertrieb" }))).toEqual({
      reason: "wrong_kind",
      params: { element: "field:rechnung.nummer", field: "owner" },
    });
    expect(planOperation(before, set("element:erp", { type: "text" }))).toEqual({
      reason: "wrong_kind",
      params: { element: "element:erp", field: "type" },
    });
    expect(planOperation(before, set("field:rechnung.fehlt", { type: "text" }))).toEqual({
      reason: "not_found",
      params: { element: "field:rechnung.fehlt" },
    });
    expect(
      planOperation(before, set("field:rechnung.nummer", { type: "currency" as "text" })),
    ).toEqual({ reason: "wrong_kind", params: { type: "currency" } });
    expect(
      planOperation(before, set("field:rechnung.nummer", { references: "data:vertrieb.liste" })),
    ).toEqual({
      reason: "depends_on_local",
      params: { element: "field:rechnung.nummer", local: "data:vertrieb.liste" },
    });
  });
});
