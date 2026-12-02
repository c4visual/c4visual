import { type ElementKey, FIELD_TYPES, merge, runRules } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  ast,
  buildPartialModels,
  isRenameFailure,
  type LinkedWorkspace,
  linkWorkspace,
  referenceText,
  renameDeclaration,
} from "../src/index.js";
import { type Built, build, elementOf } from "./build-helpers.js";
import { roundTrip } from "./edit-helpers.js";
import { fileOf, link, only, summary } from "./link-helpers.js";

// Field attributes (spec §8, spec 1.1, ADR-0040): `type` (a closed value set, C4V-VAL-001), the
// `key` flag, the code list `value "<code>" "<label>"`, `unit` as a literal or a field of the same
// record (the `record` scope level) and `references` (a masterData or a transactionData).

const SYSTEMS = "catalog/systems.c4v";
const DATA = "catalog/masterdata.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

const SYSTEMS_TEXT = `system erp "ERP" {}\n`;

const DATA_TEXT = `masterData kunde "Kundenstamm" {
  key "Kundennummer"
  group allgemein "Allgemeine Daten" {
    leading erp
    field nummer "Kundennummer" {
      key
      type text
    }
    field branche "Branche" {
      type code
      value "MB" "Maschinenbau"
      value "AU"
    }
  }
  group finanzen "Finanzdaten" {
    leading erp
    field kreditlimit "Kreditlimit" {
      type amount
      unit waehrung
    }
    field waehrung "Währung" { type code }
    field zentrale "Zentrale" { references kunde }
  }
}

masterData kundengruppe "Kundengruppe" {
  leading erp
  field code "Code" { key  type code }
}

transactionData auftrag "Kundenauftrag" {
  field nummer "Auftragsnummer" { key }
}

transactionData rechnung "Ausgangsrechnung" {
  origin erp
  field nummer "Rechnungsnummer" { key  key }
  field kunde "Kunde" { references kunde }
  field auftrag "Auftrag" { references auftrag }
  field gruppe "Kundengruppe" { type code  references kundengruppe }
  field werk "Lieferwerk" { type site }
  field gesellschaft "Gesellschaft" { type legalEntity }
  field datum "Rechnungsdatum" { type date }
  field gewicht "Gewicht" { type quantity  unit "kg" }
  field menge "Menge" { type quantity  unit mengeneinheit }
  field mengeneinheit "Mengeneinheit" { type code }
}
`;

const EINKAUF_TEXT = `department einkauf "Einkauf" {
  local masterData bewertung "Lieferantenbewertung" {
    leading erp
    field note "Note" { type number  unit skala }
    field skala "Skala" { type code  value "1" "sehr gut"  value "6" "ungenügend" }
    field vorgaenger "Vorgänger" { references bewertung }
  }
}
`;

let built: Built;
beforeAll(async () => {
  built = await build({ [SYSTEMS]: SYSTEMS_TEXT, [DATA]: DATA_TEXT, [EINKAUF]: EINKAUF_TEXT });
});

describe("field attributes in the model (spec 1.1)", () => {
  test("the workspace links without a finding", () => {
    expect(built.workspace.diagnostics).toEqual([]);
  });

  test("`key`, `type` and a code list with and without labels", () => {
    expect(elementOf(built, "field:kunde.nummer", "field")).toMatchObject({
      keyField: true,
      type: "text",
      values: [],
    });
    const branche = elementOf(built, "field:kunde.branche", "field");
    expect(branche).toMatchObject({ keyField: false, type: "code" });
    expect(branche.values).toEqual([{ code: "MB", label: "Maschinenbau" }, { code: "AU" }]);
    // A repeated `key` is the same flag.
    expect(elementOf(built, "field:rechnung.nummer", "field").keyField).toBe(true);
  });

  test("a literal unit and a unit from a field of the same record, in any group", () => {
    const gewicht = elementOf(built, "field:rechnung.gewicht", "field");
    expect(gewicht).toMatchObject({ type: "quantity", unit: "kg" });
    expect(gewicht).not.toHaveProperty("unitField");
    // Declared after the field that names it.
    const menge = elementOf(built, "field:rechnung.menge", "field");
    expect(menge.unitField).toBe("field:rechnung.mengeneinheit");
    expect(menge).not.toHaveProperty("unit");
    // In another group of the object: the record is the object, not the group.
    expect(elementOf(built, "field:kunde.kreditlimit", "field").unitField).toBe(
      "field:kunde.waehrung",
    );
    // A local object's record.
    expect(elementOf(built, "field:einkauf.bewertung.note", "field").unitField).toBe(
      "field:einkauf.bewertung.skala",
    );
  });

  test("`references` a masterData (a dimension, a code table, its own object) or a transactionData", () => {
    expect(elementOf(built, "field:rechnung.kunde", "field").references).toBe("data:kunde");
    expect(elementOf(built, "field:rechnung.auftrag", "field").references).toBe("data:auftrag");
    expect(elementOf(built, "field:rechnung.gruppe", "field")).toMatchObject({
      type: "code",
      references: "data:kundengruppe",
    });
    // A parent-child hierarchy: the object's own field references the object.
    expect(elementOf(built, "field:kunde.zentrale", "field").references).toBe("data:kunde");
    expect(elementOf(built, "field:einkauf.bewertung.vorgaenger", "field").references).toBe(
      "data:einkauf.bewertung",
    );
  });

  test("every type value compiles; `site` and `legalEntity` are org dimensions", async () => {
    const fields = FIELD_TYPES.map((type, index) => `  field f${index} "F" { type ${type} }`);
    const typed = await build({
      [DATA]: `transactionData t "T" {\n${fields.join("\n")}\n}\n`,
    });
    expect(typed.workspace.diagnostics).toEqual([]);
    expect(
      FIELD_TYPES.map((_, index) => elementOf(typed, `field:t.f${index}`, "field").type),
    ).toEqual([...FIELD_TYPES]);
    expect(elementOf(built, "field:rechnung.werk", "field").type).toBe("site");
    expect(elementOf(built, "field:rechnung.gesellschaft", "field").type).toBe("legalEntity");
  });

  test("a field without attributes has `keyField: false` and an empty code list, no scalars", async () => {
    const bare = await build({ [DATA]: `transactionData t "T" { field f "F" }\n` });
    const field = elementOf(bare, "field:t.f", "field");
    expect(field).toMatchObject({ keyField: false, values: [] });
    for (const scalar of ["type", "unit", "unitField", "references"]) {
      expect(field).not.toHaveProperty(scalar);
    }
  });

  test("the statements are nodes of the field", () => {
    const rechnung = fileOf(built.workspace, DATA).ast.declarations.find(
      (declaration): declaration is ast.TransactionData =>
        ast.isTransactionData(declaration) && declaration.name === "rechnung",
    );
    const menge = rechnung?.fields.find((field) => field.name === "menge");
    expect(menge?.statements.map((statement) => statement.$type)).toEqual([
      "TypeStatement",
      "FieldUnitStatement",
    ]);
  });
});

describe("field attribute checks", () => {
  test("an unknown type is C4V-VAL-001 with a suggestion; the value is dropped", async () => {
    const workspace = await link({
      [DATA]: `transactionData t "T" {\n  field f "F" { type datum }\n}\n`,
    });
    expect(only(workspace, "C4V-VAL-001")).toEqual([
      {
        code: "C4V-VAL-001",
        params: { value: "datum", keyword: "type", expected: [...FIELD_TYPES], suggestion: "date" },
        at: `${DATA}:1:21`,
        target: "field:t.f",
      },
    ]);
    const [partial] = buildPartialModels(workspace);
    expect(partial?.elements.find((element) => element.key === "field:t.f")).not.toHaveProperty(
      "type",
    );
  });

  test("`unit` names a field of the same record only; another one is C4V-REF-001", async () => {
    const workspace = await link({
      [SYSTEMS]: SYSTEMS_TEXT,
      [DATA]: `masterData waehrungen "Währungen" {
  leading erp
  field waehrung "Währung"
}
transactionData t "T" {
  field wert "Wert" { unit waehrung }
  field menge "Menge" { unit menge }
}
`,
    });
    expect(summary(workspace.diagnostics)).toEqual([
      {
        code: "C4V-REF-001",
        params: { reference: "waehrung" },
        at: `${DATA}:5:27`,
        target: "field:t.wert",
      },
    ]);
    // The unresolved unit keeps the key it would have in the record.
    const elements = buildPartialModels(workspace).flatMap((partial) => partial.elements);
    expect(elements.find((element) => element.key === "field:t.wert")).toMatchObject({
      unitField: "field:t.waehrung",
    });
  });

  test("a typo in `unit` suggests a field of the record", async () => {
    const workspace = await link({
      [DATA]: `transactionData t "T" {\n  field wert "Wert" { unit waerung }\n  field waehrung "Währung"\n}\n`,
    });
    expect(only(workspace, "C4V-REF-001")).toEqual([
      expect.objectContaining({ params: { reference: "waerung", suggestion: "waehrung" } }),
    ]);
  });

  test("`references` a group or a field is C4V-REF-002; an unknown object C4V-REF-001", async () => {
    const workspace = await link({
      [SYSTEMS]: SYSTEMS_TEXT,
      [DATA]: `masterData kunde "Kunde" {
  group kontakt "Kontakt" {
    leading erp
    field nummer "Nummer"
  }
}
transactionData t "T" {
  field a "A" { references kunde.kontakt }
  field b "B" { references kunde.nummer }
  field c "C" { references kundee }
}
`,
    });
    expect(workspace.diagnostics.map(({ code, params, target }) => [code, params, target])).toEqual(
      [
        [
          "C4V-REF-002",
          {
            reference: "kunde.kontakt",
            kind: "group",
            keyword: "references",
            expected: ["masterData", "transactionData"],
            named: "data:kunde.kontakt",
          },
          "field:t.a",
        ],
        [
          "C4V-REF-002",
          {
            reference: "kunde.nummer",
            kind: "field",
            keyword: "references",
            expected: ["masterData", "transactionData"],
            named: "field:kunde.nummer",
          },
          "field:t.b",
        ],
        ["C4V-REF-001", { reference: "kundee", suggestion: "kunde" }, "field:t.c"],
      ],
    );
  });

  test("a second `type`, `unit` or `references` is C4V-SYN-002; `key` and `value` repeat freely", async () => {
    const workspace = await link({
      [SYSTEMS]: SYSTEMS_TEXT,
      [DATA]: `masterData k "K" { leading erp }
transactionData t "T" {
  field e "E"
  field f "F" {
    key
    key
    type code
    type text
    unit "EUR"
    unit e
    value "A"
    value "B" "Bee"
    references k
    references t
  }
}
`,
    });
    expect(only(workspace, "C4V-SYN-002").map((d) => (d as { params: unknown }).params)).toEqual([
      { keyword: "type" },
      { keyword: "unit" },
      { keyword: "references" },
    ]);
  });

  test("C4V-MD-009 and C4V-MD-010 fire only on objects with fields", async () => {
    const workspace = await link({
      [SYSTEMS]: SYSTEMS_TEXT,
      [DATA]: `masterData kunde "Kunde" {
  key "Kundennummer"
  leading erp
  attributes "Branche"
  field nummer "Nummer" { key }
  field branche "Branche"
}
masterData lieferant "Lieferant" {
  key "Lieferantennummer"
  leading erp
  attributes "Name"
}
`,
    });
    const { model } = merge(buildPartialModels(workspace));
    expect(
      runRules(model)
        .filter((d) => d.code === "C4V-MD-009" || d.code === "C4V-MD-010")
        .map((d) => [d.code, d.params]),
    ).toEqual([
      ["C4V-MD-009", { data: "data:kunde", label: "Kundennummer" }],
      ["C4V-MD-010", { data: "data:kunde", attribute: "Branche", field: "field:kunde.branche" }],
    ]);
  });

  test("an unfinished attribute statement is a syntax error, never a throw", async () => {
    for (const text of [
      `transactionData t "T" { field f "F" { unit`,
      `transactionData t "T" { field f "F" { value "A" "B" "C" } }`,
      `transactionData t "T" { field f "F" { references } }`,
      `transactionData t "T" { field f "F" { type } }`,
    ]) {
      const workspace = await link({ [DATA]: text });
      expect(
        workspace.diagnostics.map((d) => d.code),
        text,
      ).toContain("C4V-SYN-001");
      expect(() => buildPartialModels(workspace)).not.toThrow();
    }
  });
});

describe("field references in edits", () => {
  test("`referenceText` writes a record field by its id", () => {
    const rechnung = fileOf(built.workspace, DATA).ast.declarations.find(
      (declaration): declaration is ast.TransactionData =>
        ast.isTransactionData(declaration) && declaration.name === "rechnung",
    );
    const menge = rechnung?.fields.find((field) => field.name === "menge");
    if (menge === undefined) throw new Error("no field menge");
    expect(referenceText(built.workspace, { node: menge }, "field:rechnung.mengeneinheit")).toBe(
      "mengeneinheit",
    );
  });

  const renamed = async (linked: LinkedWorkspace, key: ElementKey, id: string) => {
    const result = await renameDeclaration(linked, key, id);
    if (isRenameFailure(result)) throw new Error(`refused: ${JSON.stringify(result)}`);
    return result;
  };

  test("renaming a unit's field rewrites the `unit`; renaming an object its `references`", async () => {
    const files = { [SYSTEMS]: SYSTEMS_TEXT, [DATA]: DATA_TEXT, [EINKAUF]: EINKAUF_TEXT };
    const linked = await linkWorkspace(Object.entries(files));
    const unit = await roundTrip(
      files,
      (workspace) => renamed(workspace, "field:rechnung.mengeneinheit", "einheit"),
      { idempotent: false, linked },
    );
    expect(unit.edit.renamedKeys).toEqual({
      "field:rechnung.mengeneinheit": "field:rechnung.einheit",
    });
    expect(unit.files[DATA]).toContain("unit einheit }");
    expect(unit.files[DATA]).toContain('field einheit "Mengeneinheit"');
    const object = await roundTrip(
      files,
      (workspace) => renamed(workspace, "data:auftrag", "order"),
      {
        idempotent: false,
        linked,
      },
    );
    expect(object.files[DATA]).toContain("references order }");
    // The field `auftrag` of `rechnung` keeps its id: only the reference names the object.
    expect(object.files[DATA]).toContain('field auftrag "Auftrag" { references order }');
  });
});
