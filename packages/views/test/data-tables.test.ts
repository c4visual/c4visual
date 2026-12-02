import { getResources, type Locale } from "@c4visual/i18n";
import { type CompanyModel, type DataField, semanticModel } from "@c4visual/model";
import {
  busMatrixLabels,
  DATA_COVERAGE_COLUMNS,
  DATA_COVERAGE_LINE,
  dataCoverageLabels,
  dataCoverageLine,
  deriveBusMatrix,
  deriveDataCoverage,
  deriveFieldList,
  FIELD_LIST_COLUMNS,
  fieldListLabels,
  tableCsv,
  tableTexts,
  type ViewLabel,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { department, field, group, masterData, measure, model, transactionData } from "./builders";
import { exampleModel } from "./example";

// The tables of the Datenmodell tab and the object pages: the bus
// matrix, the field lists and the coverage, wrapping the derived business model
// over the example (examples/muster-fertigung as test/example.ts mirrors it), and the label
// rows of their downloads (CSV and the web's `.xlsx`).

/** A label as the page shows it in `locale`: the text, or the key's text with its params. */
function translator(locale: Locale): (label: ViewLabel) => string {
  return (label) => {
    if ("text" in label) return label.text;
    const params = label.params ?? {};
    const count = params.count;
    const name = count === undefined ? label.key : `${label.key}_${count === 1 ? "one" : "other"}`;
    const tree = getResources(locale, params.ns === "enums" ? "enums" : "ui");
    const template = name
      .split(".")
      .reduce<unknown>(
        (node, part) =>
          typeof node === "object" && node !== null
            ? (node as Record<string, unknown>)[part]
            : undefined,
        tree,
      );
    expect(typeof template, name).toBe("string");
    return String(template).replace(/\{\{(\w+)\}\}/g, (_, param: string) => String(params[param]));
  };
}

/** `value`, which the test expects to exist. */
function defined<T>(value: T | undefined): T {
  expect(value).toBeDefined();
  return value as T;
}

/** The same model with its elements inserted in the reverse order. */
function reversed(built: CompanyModel): CompanyModel {
  return {
    ...built,
    elements: Object.fromEntries(
      Object.entries(built.elements).reverse(),
    ) as CompanyModel["elements"],
  };
}

/** `built` declared at `line` (0-based) of its file. */
function at(built: DataField, line: number): DataField {
  const range = { start: { line, character: 2 }, end: { line, character: 30 } };
  return { ...built, provenance: { ...built.provenance, range, selectionRange: range } };
}

/**
 * A small order-to-cash record: a customer reached twice (Auftraggeber, Warenempfänger), its
 * customer group one hop further, a legal entity, a date, and a line under the order.
 */
function orders(): CompanyModel {
  return model(
    masterData("kunde", { name: "Kunde", leading: "erp" }),
    field("kunde.nummer", { name: "Kundennummer", key: true, type: "text" }),
    field("kunde.gruppe", { name: "Kundengruppe", references: "kundengruppe" }),
    masterData("kundengruppe", { name: "Kundengruppe", leading: "erp" }),
    field("kundengruppe.code", { name: "Gruppe", key: true, type: "code" }),
    masterData("material", { name: "Material", leading: "erp" }),
    field("material.nummer", { name: "Materialnummer", key: true, type: "text" }),
    transactionData("auftrag", { name: "Kundenauftrag", origin: "erp" }),
    field("auftrag.nummer", { name: "Auftragsnummer", key: true }),
    field("auftrag.auftraggeber", { name: "Auftraggeber", references: "kunde" }),
    field("auftrag.empfaenger", { name: "Warenempfänger", references: "kunde" }),
    field("auftrag.gesellschaft", { name: "Verkaufsgesellschaft", type: "legalEntity" }),
    field("auftrag.datum", { name: "Auftragsdatum", type: "date" }),
    transactionData("position", { name: "Auftragsposition", partOf: "auftrag" }),
    field("position.nummer", { name: "Position", key: true }),
    field("position.material", { name: "Material", references: "material" }),
  );
}

describe("bus matrix", () => {
  test("the example's facts × dimensions with their roles; columns Stammdaten, Werk, Zeit", () => {
    const table = deriveBusMatrix(exampleModel());
    expect(table.columns).toEqual(["data:kunde", "data:material", "site", "time"]);
    expect(
      table.rows.map((row) => [
        row.fact,
        row.cells.map((cell) => [cell.column, cell.roles.map((role) => role.path)]),
      ]),
    ).toEqual([
      [
        "data:rechnung",
        [
          ["data:kunde", [["field:rechnung.kunde"]]],
          ["site", [["field:rechnung.werk"]]],
          ["time", [["field:rechnung.datum"]]],
        ],
      ],
      [
        "data:lagerbestand",
        [
          ["data:material", [["field:lagerbestand.material"]]],
          ["time", [["field:lagerbestand.stichtag"]]],
        ],
      ],
      [
        "data:rechnungsposition",
        [
          ["data:kunde", [["field:rechnung.kunde"]]],
          ["data:material", [["field:rechnungsposition.material"]]],
          ["site", [["field:rechnung.werk"]]],
          ["time", [["field:rechnung.datum"]]],
        ],
      ],
    ]);
    const [rechnung, lagerbestand] = table.rows;
    expect(rechnung).toMatchObject({ name: "Ausgangsrechnung", grain: "Eine Ausgangsrechnung" });
    expect(rechnung).not.toHaveProperty("header");
    expect(lagerbestand).toMatchObject({ snapshot: "periodic" });
  });

  test("a line shows its header's dimensions, marked as reached through the header", () => {
    const line = deriveBusMatrix(exampleModel()).rows.find(
      (row) => row.fact === "data:rechnungsposition",
    );
    expect(line?.header).toBe("data:rechnung");
    expect(line?.cells.flatMap((cell) => cell.roles)).toEqual([
      { path: ["field:rechnung.kunde"], viaHeader: "data:rechnung" },
      { path: ["field:rechnungsposition.material"] },
      { path: ["field:rechnung.werk"], viaHeader: "data:rechnung" },
      { path: ["field:rechnung.datum"], viaHeader: "data:rechnung" },
    ]);
  });

  test("it wraps the derived model: every cell and time role is semanticModel's, nothing else", () => {
    const semantic = semanticModel(exampleModel());
    const table = deriveBusMatrix(exampleModel(), semantic);
    const cells = table.rows.flatMap((row) =>
      row.cells
        .filter((cell) => cell.column !== "time")
        .map((cell) => ({
          fact: row.fact,
          dimension: cell.column,
          roles: cell.roles.map((role) => role.path),
        })),
    );
    const byKey = (
      a: { fact: string; dimension: string },
      b: { fact: string; dimension: string },
    ) => a.fact.localeCompare(b.fact) || a.dimension.localeCompare(b.dimension);
    expect(cells.sort(byKey)).toEqual([...semantic.busMatrix.cells].sort(byKey));
    for (const fact of semantic.facts) {
      const row = table.rows.find((candidate) => candidate.fact === fact.fact);
      const time = row?.cells.find((cell) => cell.column === "time");
      expect(time?.roles.map((role) => role.path) ?? [], fact.fact).toEqual(fact.timeRoles);
    }
    expect(table).toEqual(deriveBusMatrix(exampleModel()));
  });

  test("a cell names every role; a path reads „Auftraggeber → Kundengruppe“", () => {
    const table = deriveBusMatrix(orders());
    expect(table.columns).toEqual([
      "data:kunde",
      "data:kundengruppe",
      "data:material",
      "legalEntity",
      "time",
    ]);
    expect(tableTexts(busMatrixLabels(table), translator("de"))).toEqual([
      ["Bewegungsdaten", "Kunde", "Kundengruppe", "Material", "Gesellschaft", "Zeit"],
      [
        "Auftragsposition",
        "Auftraggeber, Warenempfänger",
        "Auftraggeber → Kundengruppe, Warenempfänger → Kundengruppe",
        "Material",
        "Verkaufsgesellschaft",
        "Auftragsdatum",
      ],
      [
        "Kundenauftrag",
        "Auftraggeber, Warenempfänger",
        "Auftraggeber → Kundengruppe, Warenempfänger → Kundengruppe",
        "",
        "Verkaufsgesellschaft",
        "Auftragsdatum",
      ],
    ]);
    const [line] = table.rows;
    expect(tableTexts(busMatrixLabels(table, [defined(line)], true), translator("en"))[0]).toEqual([
      "Transaction data",
      "Kunde",
      "Kundengruppe",
      "Material",
      "Legal entity",
      "Time",
      "DSL path",
      "Source",
    ]);
    expect(
      tableTexts(busMatrixLabels(table, [defined(line)], true), translator("en"))[1]?.slice(-2),
    ).toEqual(["position", "catalog/test.c4v:1"]);
  });

  test("a model without fields has an empty matrix; a page passes its own name order", () => {
    expect(deriveBusMatrix(model(masterData("kunde")))).toEqual({
      columns: [],
      rows: [],
      refs: {},
    });
    const backwards = deriveBusMatrix(orders(), undefined, (a, b) => (a < b ? 1 : -1));
    expect(backwards.rows.map((row) => row.fact)).toEqual(["data:auftrag", "data:position"]);
    expect(backwards.columns).toEqual([
      "data:material",
      "data:kundengruppe",
      "data:kunde",
      "legalEntity",
      "time",
    ]);
  });

  test("the same matrix whatever the order of the model's elements", () => {
    expect(deriveBusMatrix(reversed(exampleModel()))).toEqual(deriveBusMatrix(exampleModel()));
    expect(deriveBusMatrix(reversed(orders()))).toEqual(deriveBusMatrix(orders()));
  });
});

describe("field lists", () => {
  test("master data with groups: one entry per group by name, an empty group too", () => {
    const list = deriveFieldList(exampleModel(), "data:kunde");
    expect(list?.kind).toBe("masterData");
    expect(list?.groups.map((g) => [g.group, g.fields.map((f) => f.field)])).toEqual([
      ["data:kunde.kaufmaennisch", []],
      ["data:kunde.kontakt", ["field:kunde.branche", "field:kunde.nummer"]],
    ]);
    const [branche, nummer] = list?.groups[1]?.fields ?? [];
    expect(nummer).toEqual({
      field: "field:kunde.nummer",
      name: "Kundennummer",
      aliases: ["Debitorennummer"],
      type: "text",
      key: true,
      values: [],
      description: "Eindeutige Nummer des Kunden, vom CRM vergeben.",
      caveats: [],
      declaredAt: {
        file: "catalog/test.c4v",
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      },
    });
    expect(branche).toMatchObject({
      type: "code",
      key: false,
      values: [
        { code: "MB", label: "Maschinenbau" },
        { code: "AU", label: "Automotive" },
        { code: "SO" },
      ],
    });
  });

  test("a record: its own fields without group, its header, references and units", () => {
    const list = deriveFieldList(exampleModel(), "data:rechnungsposition");
    expect(list).toMatchObject({ kind: "transactionData", header: "data:rechnung" });
    expect(list?.groups).toHaveLength(1);
    expect(list?.groups[0]).not.toHaveProperty("group");
    expect(list?.groups[0]?.fields.map((f) => f.field)).toEqual([
      "field:rechnungsposition.material",
      "field:rechnungsposition.menge",
      "field:rechnungsposition.mengeneinheit",
      "field:rechnungsposition.nettowert",
      "field:rechnungsposition.position",
    ]);
    expect(list?.groups[0]?.fields[0]).toMatchObject({ references: "data:material" });
    expect(list?.groups[0]?.fields[3]).toMatchObject({ unitField: "field:rechnung.waehrung" });
    expect(Object.keys(list?.refs ?? {})).toContain("field:rechnung.waehrung");
  });

  test("an object without groups is its implicit group; fields beside groups come last", () => {
    expect(deriveFieldList(orders(), "data:kunde")?.groups.map((g) => g.group)).toEqual([
      "data:kunde",
    ]);
    const beside = model(
      masterData("artikel", { name: "Artikel" }),
      group("artikel.vertrieb", { name: "Vertrieb", leading: "erp" }),
      group("artikel.basis", { name: "Basisdaten", leading: "erp" }),
      field("artikel.nummer", { name: "Nummer", group: "basis", key: true }),
      field("artikel.lose", { name: "Lose" }),
    );
    expect(
      deriveFieldList(beside, "data:artikel")?.groups.map((g) => [
        g.group,
        g.fields.map((f) => f.field),
      ]),
    ).toEqual([
      ["data:artikel.basis", ["field:artikel.nummer"]],
      ["data:artikel.vertrieb", []],
      [undefined, ["field:artikel.lose"]],
    ]);
  });

  test("fields keep the order they are written in", () => {
    const written = model(
      transactionData("auftrag", { name: "Auftrag" }),
      at(field("auftrag.zeta", { name: "Zuerst" }), 2),
      at(field("auftrag.alpha", { name: "Danach" }), 5),
      at(field("auftrag.beta", { name: "Zuletzt" }), 5),
    );
    expect(deriveFieldList(written, "data:auftrag")?.groups[0]?.fields.map((f) => f.name)).toEqual([
      "Zuerst",
      "Danach",
      "Zuletzt",
    ]);
  });

  test("only master data and records have a field list", () => {
    expect(deriveFieldList(exampleModel(), "data:kunde.kontakt")).toBeUndefined();
    expect(deriveFieldList(exampleModel(), "data:unbekannt")).toBeUndefined();
  });

  test("the download's rows: type in words, „ja“ for a key, the reference, the code list", () => {
    const list = deriveFieldList(exampleModel(), "data:kunde");
    expect(tableTexts(fieldListLabels(defined(list)), translator("de"))).toEqual([
      ["Datengruppe", "Feld", "Typ", "Schlüssel", "Verweis auf", "Werte", "Bedeutung"],
      [
        "Kontakt- und Vertriebsdaten",
        "Branche",
        "Code",
        "",
        "",
        "MB – Maschinenbau, AU – Automotive, SO",
        "",
      ],
      [
        "Kontakt- und Vertriebsdaten",
        "Kundennummer",
        "Text",
        "ja",
        "",
        "",
        "Eindeutige Nummer des Kunden, vom CRM vergeben.",
      ],
    ]);
    const record = deriveFieldList(exampleModel(), "data:rechnung");
    const english = tableTexts(fieldListLabels(defined(record), true), translator("en"));
    expect(english[0]).toEqual([
      "Attribute group",
      "Field",
      "Type",
      "Key",
      "References",
      "Values",
      "Meaning",
      "DSL path",
      "Source",
    ]);
    expect(english.find((row) => row[1] === "Rechnungsempfänger")).toEqual([
      "",
      "Rechnungsempfänger",
      "",
      "",
      "Kundenstamm",
      "",
      "",
      "rechnung.kunde",
      "catalog/test.c4v:1",
    ]);
    expect(english.find((row) => row[1] === "Rechnungsnummer")?.[3]).toBe("yes");
    expect(english.find((row) => row[1] === "Lieferwerk")?.[2]).toBe("Site");
    expect(FIELD_LIST_COLUMNS).toHaveLength(6);
  });
});

describe("coverage", () => {
  test("the counts are semanticModel's", () => {
    const semantic = semanticModel(exampleModel());
    const coverage = deriveDataCoverage(exampleModel(), semantic);
    expect(coverage).toMatchObject({
      measures: semantic.coverage.measures.length,
      linked: semantic.coverage.linked.length,
      defined: semantic.coverage.defined.length,
      timed: semantic.coverage.timed.length,
    });
    expect({ ...coverage, facts: undefined, refs: undefined }).toEqual({
      measures: 4,
      linked: 3,
      defined: 3,
      timed: 2,
      facts: undefined,
      refs: undefined,
    });
    // The same facts and counts as semanticModel's (which sorts by key; the table by name).
    expect(
      new Map(coverage.facts.map((f) => [f.fact, { fields: f.fields, described: f.described }])),
    ).toEqual(
      new Map(
        semantic.coverage.facts.map((f) => [f.fact, { fields: f.fields, described: f.described }]),
      ),
    );
    expect(coverage.facts.map((f) => [f.name, f.fields])).toEqual([
      ["Ausgangsrechnung", 8],
      ["Lagerbestand", 3],
      ["Rechnungsposition", 5],
    ]);
  });

  test("the line above the bus matrix, in German and English", () => {
    const coverage = deriveDataCoverage(exampleModel());
    expect(dataCoverageLine(coverage).map(translator("de")).join(" · ")).toBe(
      "4 Kennzahlen · 3 mit Daten verknüpft · 3 mit Definition · 2 mit Zeitbezug",
    );
    expect(dataCoverageLine(coverage).map(translator("en")).join(" · ")).toBe(
      "4 KPIs · 3 linked to data · 3 with a definition · 2 with a time field",
    );
    const one = deriveDataCoverage(
      model(department("controlling"), measure("dso", "controlling", { name: "DSO" })),
    );
    expect(dataCoverageLine(one).map(translator("de")).join(" · ")).toBe(
      "1 Kennzahl · 0 mit Daten verknüpft · 0 mit Definition · 0 mit Zeitbezug",
    );
    expect(DATA_COVERAGE_LINE).toHaveLength(4);
  });

  test("the download's rows: fields per fact", () => {
    const coverage = deriveDataCoverage(exampleModel());
    expect(tableTexts(dataCoverageLabels(coverage), translator("de"))).toEqual([
      ["Bewegungsdaten", "Felder", "mit Bedeutung"],
      ["Ausgangsrechnung", "8", "0"],
      ["Lagerbestand", "3", "0"],
      ["Rechnungsposition", "5", "0"],
    ]);
    expect(
      tableTexts(dataCoverageLabels(coverage, coverage.facts.slice(1, 2), true), translator("en")),
    ).toEqual([
      ["Transaction data", "Fields", "With a meaning", "DSL path", "Source"],
      ["Lagerbestand", "3", "0", "lagerbestand", "catalog/test.c4v:1"],
    ]);
    expect(DATA_COVERAGE_COLUMNS).toHaveLength(3);
    expect(deriveDataCoverage(reversed(exampleModel()))).toEqual(coverage);
  });
});

test("the downloads guard a text that starts like a formula (=, +, -, @)", () => {
  const formulas = model(
    masterData("kunde", { name: "=Kunde", leading: "erp" }),
    field("kunde.nummer", {
      name: "+Nummer",
      key: true,
      description: "-1 wenn unbekannt",
      values: [{ code: "@A", label: "Alpha" }],
    }),
    transactionData("auftrag", { name: "@Auftrag" }),
    field("auftrag.kunde", { name: "=HYPERLINK(1)", references: "kunde" }),
  );
  const t = translator("de");
  expect(tableCsv(tableTexts(busMatrixLabels(deriveBusMatrix(formulas)), t))).toBe(
    "﻿Bewegungsdaten;'=Kunde\r\n'@Auftrag;'=HYPERLINK(1)\r\n",
  );
  expect(
    tableCsv(tableTexts(fieldListLabels(defined(deriveFieldList(formulas, "data:kunde"))), t)),
  ).toBe(
    "﻿Datengruppe;Feld;Typ;Schlüssel;Verweis auf;Werte;Bedeutung\r\n" +
      "'=Kunde;'+Nummer;;ja;;'@A – Alpha;'-1 wenn unbekannt\r\n",
  );
  expect(tableCsv(tableTexts(dataCoverageLabels(deriveDataCoverage(formulas)), t))).toBe(
    "﻿Bewegungsdaten;Felder;mit Bedeutung\r\n'@Auftrag;1;0\r\n",
  );
});
