import { merge, runRules } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { ast, buildPartialModels } from "../src/index.js";
import { type Built, build, elementOf, elementsOf } from "./build-helpers.js";
import { parse, statement } from "./helpers.js";
import { link } from "./link-helpers.js";

// Fields (spec §8, spec 1.1, ADR-0040): `field <id> "<name>"` in a master-data group, in an
// implicit group (object level, an object without groups) and in transaction data. Keyed per
// object, `field:<object>.<field>`, not by group: the group is the field's containment only, so a
// field keeps its key when it moves group. Its own namespace, never a `DataElement`: `carries`,
// `reads` and `writes` keep their kinds (a field there is C4V-REF-002).

const SYSTEMS = "catalog/systems.c4v";
const DATA = "catalog/masterdata.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

const SYSTEMS_TEXT = `system erp "ERP" {}
system crm "CRM" {}
interface crm_erp crm -> erp "Kunden" {
  carries kunde, kunde.nummer
}
`;

const DATA_TEXT = `masterData kunde "Kundenstamm" {
  key "Kundennummer"
  aliases "Debitor", "Customer"
  caveat "Interessenten sind keine Kunden."
  group allgemein "Allgemeine Daten" {
    leading crm
    field nummer "Kundennummer" {
      description "Vom CRM vergeben."
      aliases "Debitorennummer"
      caveat "Altkunden haben eine fünfstellige Nummer."
      tags "Schlüssel"
    }
    field field "Feld"
  }
  group finanzen "Finanzdaten" {
    leading erp
    field kreditlimit "Kreditlimit"
  }
}

masterData lieferant "Lieferantenstamm" {
  leading erp
  field nummer "Lieferantennummer"
}

transactionData rechnung "Ausgangsrechnung" {
  origin erp
  aliases "Faktura"
  description "Rechnungen an Kunden."
  field nummer "Rechnungsnummer"
  field datum "Rechnungsdatum" { caveat "Datum der letzten Lieferung." }
}
`;

const EINKAUF_TEXT = `department einkauf "Einkauf" {
  local masterData bewertung "Lieferantenbewertung" {
    leading erp
    field note "Note"
  }
  process p2p "Procure-to-Pay" {
    step pruefen "Prüfen" {
      reads bewertung.note, lieferant.nummer
      writes rechnung.datum
    }
  }
}
`;

describe("field syntax (spec 1.1)", () => {
  test("fields sit in a group, at object level and in transaction data, each statement a node", () => {
    const declarations = parse(DATA_TEXT).ast.declarations;
    const [object, lieferant] = declarations.filter(ast.isMasterData);
    if (object === undefined) throw new Error("no masterData");
    expect(object.groups.map((group) => group.fields.map((field) => field.name))).toEqual([
      ["nummer", "field"],
      ["kreditlimit"],
    ]);
    const [nummer] = object.groups[0]?.fields ?? [];
    if (nummer === undefined) throw new Error("no field");
    expect(nummer.displayName).toBe("Kundennummer");
    expect(statement(nummer, ast.isAliasesStatement).values).toEqual(["Debitorennummer"]);
    expect(statement(nummer, ast.isCaveatStatement).value).toBe(
      "Altkunden haben eine fünfstellige Nummer.",
    );
    expect(statement(object, ast.isAliasesStatement).values).toEqual(["Debitor", "Customer"]);
    expect(lieferant?.fields.map((field) => field.name)).toEqual(["nummer"]);
    const [rechnung] = declarations.filter(ast.isTransactionData);
    expect(rechnung?.fields.map((field) => [field.name, field.displayName])).toEqual([
      ["nummer", "Rechnungsnummer"],
      ["datum", "Rechnungsdatum"],
    ]);
    expect(parse(DATA_TEXT).diagnostics).toEqual([]);
  });

  test("outside a master-data object, a group or transaction data it is a syntax error", () => {
    for (const text of [
      `field f "F"`,
      `system s "S" { field f "F" }`,
      `department d "D" { field f "F" }`,
      `department d "D" { measure m "M" { field f "F" } }`,
      `masterData m "M" { group g "G" { field f "F" { field g "G" } } }`,
      `interface i a -> b "I" { field f "F" }`,
    ]) {
      expect(
        parse(text).diagnostics.map((d) => d.code),
        text,
      ).toContain("C4V-SYN-001");
    }
    expect(parse(`masterData m "M" { field f }`).diagnostics.map((d) => d.code)).toContain(
      "C4V-SYN-001",
    );
  });
});

let built: Built;
beforeAll(async () => {
  built = await build({ [SYSTEMS]: SYSTEMS_TEXT, [DATA]: DATA_TEXT, [EINKAUF]: EINKAUF_TEXT });
});

describe("field in the model (spec 1.1)", () => {
  test("a field in a named group is keyed by its object; the group is its containment", () => {
    expect(elementOf(built, "field:kunde.nummer", "field")).toEqual({
      kind: "field",
      key: "field:kunde.nummer",
      id: "nummer",
      name: "Kundennummer",
      description: "Vom CRM vergeben.",
      tags: ["Schlüssel"],
      properties: {},
      parent: "data:kunde",
      group: "data:kunde.allgemein",
      aliases: ["Debitorennummer"],
      caveats: ["Altkunden haben eine fünfstellige Nummer."],
      keyField: false,
      values: [],
      provenance: expect.objectContaining({ file: DATA, local: false }),
    });
    expect(elementOf(built, "field:kunde.kreditlimit", "field").group).toBe("data:kunde.finanzen");
    // A soft keyword is a valid field id (spec 1.1, ADR-0002).
    expect(elementOf(built, "field:kunde.field", "field").name).toBe("Feld");
  });

  test("a field in an implicit group or in transaction data has no group", () => {
    const lieferant = elementOf(built, "field:lieferant.nummer", "field");
    expect(lieferant.parent).toBe("data:lieferant");
    expect(lieferant).not.toHaveProperty("group");
    expect(elementOf(built, "field:rechnung.datum", "field")).toEqual({
      kind: "field",
      key: "field:rechnung.datum",
      id: "datum",
      name: "Rechnungsdatum",
      tags: [],
      properties: {},
      parent: "data:rechnung",
      aliases: [],
      caveats: ["Datum der letzten Lieferung."],
      keyField: false,
      values: [],
      provenance: expect.objectContaining({ file: DATA }),
    });
  });

  test("objects carry their aliases and caveats; fields follow their object in source order", () => {
    expect(elementOf(built, "data:kunde", "masterData")).toMatchObject({
      aliases: ["Debitor", "Customer"],
      caveats: ["Interessenten sind keine Kunden."],
    });
    expect(elementOf(built, "data:rechnung", "transactionData")).toMatchObject({
      aliases: ["Faktura"],
      caveats: [],
      description: "Rechnungen an Kunden.",
    });
    expect(elementOf(built, "data:lieferant", "masterData")).toMatchObject({
      aliases: [],
      caveats: [],
    });
    const catalog = built.partials.find((partial) => partial.file === DATA);
    expect(catalog?.elements.map((element) => element.key)).toEqual([
      "data:kunde",
      "data:kunde.allgemein",
      "field:kunde.nummer",
      "field:kunde.field",
      "data:kunde.finanzen",
      "field:kunde.kreditlimit",
      "data:lieferant",
      "field:lieferant.nummer",
      "data:rechnung",
      "field:rechnung.nummer",
      "field:rechnung.datum",
    ]);
  });

  test("a local object's field is keyed by the local object's path", () => {
    expect(elementOf(built, "field:einkauf.bewertung.note", "field")).toMatchObject({
      parent: "data:einkauf.bewertung",
      provenance: expect.objectContaining({ department: "org:einkauf", local: true }),
    });
  });

  test("moving a field to another group, or giving the object groups, keeps its key", async () => {
    const moved = await build({
      [SYSTEMS]: SYSTEMS_TEXT,
      [DATA]: DATA_TEXT.replace(
        '    field kreditlimit "Kreditlimit"\n',
        '    field kreditlimit "Kreditlimit"\n    field nummer "Kundennummer"\n',
      ).replace(/ {4}field nummer "Kundennummer" \{[^}]*\}\n/, ""),
    });
    expect(elementOf(moved, "field:kunde.nummer", "field").group).toBe("data:kunde.finanzen");
    const grouped = await build({
      [SYSTEMS]: SYSTEMS_TEXT,
      [DATA]: `masterData lieferant "Lieferantenstamm" {
  group stamm "Stammdaten" {
    leading erp
    field nummer "Lieferantennummer"
  }
}
`,
    });
    expect(elementOf(grouped, "field:lieferant.nummer", "field").group).toBe(
      "data:lieferant.stamm",
    );
  });
});

describe("field checks", () => {
  // The one build of the file: `built.workspace` is the linked workspace.
  const workspace = {
    get diagnostics() {
      return built.workspace.diagnostics;
    },
  };

  test("a field in `carries`, `reads` or `writes` is C4V-REF-002 and names the field", () => {
    expect(
      workspace.diagnostics
        .filter((d) => d.code === "C4V-REF-002")
        .map((d) => [d.source.file, d.params, d.target]),
    ).toEqual([
      [
        SYSTEMS,
        {
          reference: "kunde.nummer",
          kind: "field",
          keyword: "carries",
          expected: ["masterData", "group", "transactionData"],
          named: "field:kunde.nummer",
        },
        "interface:crm_erp",
      ],
      [
        EINKAUF,
        {
          reference: "bewertung.note",
          kind: "field",
          keyword: "reads",
          expected: ["masterData", "group", "transactionData"],
          named: "field:einkauf.bewertung.note",
          // Its object is the closest data element by name.
          suggestion: "bewertung",
        },
        "process:p2p",
      ],
      [
        EINKAUF,
        {
          reference: "lieferant.nummer",
          kind: "field",
          keyword: "reads",
          expected: ["masterData", "group", "transactionData"],
          named: "field:lieferant.nummer",
        },
        "process:p2p",
      ],
      [
        EINKAUF,
        {
          reference: "rechnung.datum",
          kind: "field",
          keyword: "writes",
          expected: ["masterData", "group", "transactionData"],
          named: "field:rechnung.datum",
        },
        "process:p2p",
      ],
    ]);
    expect(workspace.diagnostics.map((d) => d.code)).not.toContain("C4V-REF-001");
  });

  test("the same field id in two groups of one object is C4V-ID-001; other objects may share it", async () => {
    const twice = await link({
      [SYSTEMS]: SYSTEMS_TEXT,
      [DATA]: `masterData material "Material" {
  group dispo "Disposition" {
    leading erp
    field nummer "Materialnummer"
  }
  group einkauf "Einkauf" {
    leading erp
    field nummer "Materialnummer"
  }
}

transactionData bestellung "Bestellung" {
  field nummer "Bestellnummer"
}
`,
    });
    const { diagnostics } = merge(buildPartialModels(twice));
    expect(
      diagnostics
        .filter((d) => d.code === "C4V-ID-001")
        .map((d) => [d.target, d.params, d.source?.range.start.line]),
    ).toEqual([["field:material.nummer", { id: "field:material.nummer", file: DATA }, 7]]);
  });

  test("an object-level field beside explicit groups is C4V-MD-006; without groups it is valid", async () => {
    const beside = await link({
      [SYSTEMS]: SYSTEMS_TEXT,
      [DATA]: `masterData material "Material" {
  field nummer "Materialnummer"
  group dispo "Disposition" {
    leading erp
    field losgroesse "Losgröße"
  }
}

masterData kunde "Kunde" {
  leading erp
  field nummer "Kundennummer"
}
`,
    });
    const { model } = merge(buildPartialModels(beside));
    expect(
      runRules(model)
        .filter((d) => d.code === "C4V-MD-006")
        .map((d) => [d.target, d.params]),
    ).toEqual([
      ["field:material.nummer", { field: "field:material.nummer", data: "data:material" }],
    ]);
  });

  test("a field id beside a group id of the same object is no clash (two namespaces)", async () => {
    const both = await build({
      [SYSTEMS]: `system erp "ERP" {}\n`,
      [DATA]: `masterData material "Material" {
  group dispo "Disposition" {
    leading erp
    field dispo "Dispositionsmerkmal"
  }
}
`,
      [EINKAUF]: `department einkauf "Einkauf" {
  process p2p "P2P" { step s "S" { reads material.dispo } }
}
`,
    });
    expect(both.workspace.diagnostics).toEqual([]);
    expect(elementsOf(both).map((element) => element.key)).toEqual(
      expect.arrayContaining(["data:material.dispo", "field:material.dispo"]),
    );
  });
});
