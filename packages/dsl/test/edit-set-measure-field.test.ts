import type { SetMeasureField } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { isEditFailure, type LinkedWorkspace, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { example, GESCHAEFTSFUEHRUNG, measureOf, planned, VERTRIEB } from "./kpi-edit-helpers.js";
import { link } from "./link-helpers.js";

// `setMeasureField` (ADR-0022 update 2026-11-28, spec §12): one field of a department's
// measure, through the round-trip harness (idempotent: a second plan changes nothing). The
// example is linked once per file.

function set(
  files: Readonly<Record<string, string>>,
  operation: Omit<SetMeasureField, "op">,
  linked?: LinkedWorkspace,
) {
  return roundTrip(
    files,
    planned({ op: "setMeasureField", ...operation }),
    linked === undefined ? {} : { linked },
  );
}

/** The lines of `measure nettoumsatz` in the example after a plan, without its header. */
function nettoumsatz(files: Readonly<Record<string, string>>): string[] {
  const text = files[GESCHAEFTSFUEHRUNG] ?? "";
  const start = text.indexOf('  measure nettoumsatz "Nettoumsatz" {');
  return text.slice(start, text.indexOf("\n  }\n", start)).split("\n").slice(1);
}

describe("setMeasureField on the example", () => {
  let linkedExample: LinkedWorkspace;
  beforeAll(async () => {
    linkedExample = await link(example);
  });

  test("a brace-less measure gets a block; its definition clears C4V-KPI-001", async () => {
    const { files, linked } = await set(
      example,
      { measure: "measure:umsatz", description: "Fakturierter Umsatz des Vertriebs." },
      linkedExample,
    );
    expect(files[VERTRIEB]).toContain(
      'measure umsatz "Umsatz" {\n    description "Fakturierter Umsatz des Vertriebs."\n  }\n\n  // An archived process',
    );
    expect(measureOf(linked, "measure:umsatz").description).toBe(
      "Fakturierter Umsatz des Vertriebs.",
    );
  });

  test("scalars replace the first statement's value or clear the field", async () => {
    const unit = await set(
      example,
      { measure: "measure:nettoumsatz", unit: "TEUR" },
      linkedExample,
    );
    expect(nettoumsatz(unit.files)).toContain('    unit "TEUR"');
    expect(measureOf(unit.linked, "measure:nettoumsatz").unit).toBe("TEUR");
    const direction = await set(
      example,
      { measure: "measure:nettoumsatz", direction: null },
      linkedExample,
    );
    expect(nettoumsatz(direction.files).some((line) => line.includes("direction"))).toBe(false);
    expect(measureOf(direction.linked, "measure:nettoumsatz").direction).toBeUndefined();
    // The same value, however it is reached, is no edit.
    expect(
      planOperation(linkedExample, {
        op: "setMeasureField",
        measure: "measure:nettoumsatz",
        target: "+5 % gegenüber dem Vorjahr",
      }),
    ).toMatchObject({ files: [] });
  });

  test("lists: aliases in one statement, caveats one statement per item, empty clears", async () => {
    const aliases = await set(
      example,
      { measure: "measure:nettoumsatz", aliases: ["Erlös", "Net sales"] },
      linkedExample,
    );
    expect(nettoumsatz(aliases.files)).toContain('    aliases "Erlös", "Net sales"');
    const caveats = await set(
      example,
      {
        measure: "measure:nettoumsatz",
        caveats: [
          "Gutschriften mindern den Monat, in dem sie gebucht werden.",
          "Ohne Intercompany.",
        ],
      },
      linkedExample,
    );
    expect(nettoumsatz(caveats.files)).toEqual([
      '    description "Fakturierter Nettowert nach Gutschriften."',
      '    aliases "Umsatz", "Net sales"',
      '    unit "EUR"',
      "    direction up",
      '    target "+5 % gegenüber dem Vorjahr"',
      '    caveat "Gutschriften mindern den Monat, in dem sie gebucht werden."',
      '    caveat "Ohne Intercompany."',
      '    question "Wie hoch war der Nettoumsatz im letzten Quartal?"',
      "    // Its data: the invoice lines' net value, summed, by the header's date (the lines have none).",
      "    from rechnungsposition.nettowert",
      "    aggregation sum",
      "    time rechnung.datum",
      "    // Breakdowns and a filter, as field paths from the lines (spec 1.1): the customer's industry",
      "    // two hops away (the line's header, its customer, the customer's industry), the article, and",
      '    // the currency, the net value\'s unit row by row (so no C4V-KPI-009). Without industry "SO".',
      "    by rechnungsposition.rechnung -> kunde -> branche",
      "    by rechnungsposition.material",
      "    by rechnung.waehrung",
      '    where rechnung.kunde -> branche not in "SO"',
    ]);
    expect(measureOf(caveats.linked, "measure:nettoumsatz").caveats).toEqual([
      "Gutschriften mindern den Monat, in dem sie gebucht werden.",
      "Ohne Intercompany.",
    ]);
    const questions = await set(
      example,
      { measure: "measure:nettoumsatz", questions: [] },
      linkedExample,
    );
    expect(measureOf(questions.linked, "measure:nettoumsatz").questions).toEqual([]);
  });

  test("refusals: no field, two fields, another kind of key", () => {
    expect(
      planOperation(linkedExample, { op: "setMeasureField", measure: "measure:umsatz" }),
    ).toEqual({ reason: "wrong_kind", params: { element: "measure:umsatz", fields: [] } });
    expect(
      planOperation(linkedExample, {
        op: "setMeasureField",
        measure: "measure:umsatz",
        unit: "EUR",
        target: "1",
      }),
    ).toEqual({
      reason: "wrong_kind",
      params: { element: "measure:umsatz", fields: ["unit", "target"] },
    });
    expect(
      planOperation(linkedExample, { op: "setMeasureField", measure: "measure:fehlt", unit: "x" }),
    ).toEqual({ reason: "not_found", params: { element: "measure:fehlt" } });
  });
});

describe("setMeasureField on small workspaces", () => {
  const FILE = "departments/qs/qs.c4v";

  test("a new statement goes after the last one of an earlier rank, comments stay", async () => {
    const files = {
      [FILE]: [
        'department qs "Qualität" {',
        '  measure ausschuss "Ausschussquote" {',
        '    description "Anteil Ausschuss" // je Werk',
        "    // Fallstricke",
        '    caveat "Nacharbeit zählt nicht."',
        "  }",
        "}",
        "",
      ].join("\n"),
    };
    const unit = await set(files, { measure: "measure:ausschuss", unit: "%" });
    expect(unit.files[FILE]).toContain(
      '    description "Anteil Ausschuss" // je Werk\n    unit "%"\n    // Fallstricke\n    caveat "Nacharbeit zählt nicht."\n',
    );
    const questions = await set(files, {
      measure: "measure:ausschuss",
      questions: ["Wo entsteht der meiste Ausschuss?", "Wie entwickelt er sich?"],
    });
    expect(questions.files[FILE]).toContain(
      '    caveat "Nacharbeit zählt nicht."\n    question "Wo entsteht der meiste Ausschuss?"\n    question "Wie entwickelt er sich?"\n  }\n',
    );
    const caveats = await set(files, { measure: "measure:ausschuss", caveats: [] });
    expect(caveats.files[FILE]).not.toContain("caveat");
    // Removing a statement keeps the comment above it (as every remove primitive does).
    expect(caveats.files[FILE]).toContain("// je Werk\n    // Fallstricke\n  }\n}\n");
  });

  test("never the catalog: a measure in a department block outside its folder", async () => {
    const linked = await link({
      "catalog/organization.c4v":
        'department qs "Qualität" {\n  measure ausschuss "Ausschussquote"\n}\n',
    });
    expect(
      planOperation(linked, { op: "setMeasureField", measure: "measure:ausschuss", unit: "%" }),
    ).toEqual({ reason: "not_department_owned", params: { element: "measure:ausschuss" } });
  });
});

// The data links: `from`, `aggregation`, `time`, `overTime`, `by`, `where` and
// `formula`. Paths are written hop by hop and formulas operand by operand, and the written text
// links back to exactly the keys the operation gave (`measureOf` reads the compiled measure).

const DATA = "catalog/data.c4v";
const SALES = "departments/vertrieb/vertrieb.c4v";

/** A small workspace: a fact, a dimension two references away, and three KPIs. */
const small: Readonly<Record<string, string>> = {
  [DATA]: [
    'masterData sparte "Sparte" {',
    '  field nummer "Spartennummer" { key }',
    "}",
    'masterData kundengruppe "Kundengruppe" {',
    '  field nummer "Gruppennummer" { key }',
    '  field sparte "Sparte" { references sparte }',
    "}",
    'masterData kunde "Kundenstamm" {',
    '  field nummer "Kundennummer" { key }',
    '  field gruppe "Kundengruppe" { references kundengruppe }',
    "}",
    'transactionData kopf "Lieferkopf" {',
    '  field nummer "Liefernummer" { key }',
    '  field datum "Lieferdatum" { type date }',
    "}",
    'transactionData zeile "Lieferzeile" {',
    "  partOf kopf",
    '  field position "Position" { key }',
    '  field datum "Zeilendatum" { type date }',
    "}",
    'transactionData auftrag "Kundenauftrag" {',
    '  field nummer "Auftragsnummer" { key }',
    '  field datum "Auftragsdatum" { type date }',
    '  field kunde "Auftraggeber" { references kunde }',
    '  field lieferung "Lieferung" { references zeile }',
    '  field art "Auftragsart" { type code  value "NO" "Normal"  value "IC" "Intercompany" }',
    '  field wert "Auftragswert" { type amount  unit "EUR" }',
    "}",
    "",
  ].join("\n"),
  [SALES]: [
    'department vertrieb "Vertrieb" {',
    '  measure auftragseingang "Auftragseingang"',
    '  measure storno "Stornowert"',
    '  measure stornoquote "Stornoquote" {',
    '    unit "%"',
    "  }",
    "}",
    "",
  ].join("\n"),
};

/** The lines of a measure's block in `file` after a plan, without its header. */
function blockOf(files: Readonly<Record<string, string>>, header: string): string[] {
  const text = files[SALES] ?? "";
  const start = text.indexOf(`  measure ${header} {`);
  return text.slice(start, text.indexOf("\n  }\n", start)).split("\n").slice(1);
}

describe("setMeasureField's data links on a small workspace", () => {
  let linkedSmall: LinkedWorkspace;
  beforeAll(async () => {
    linkedSmall = await link(small);
  });

  test("a KPI is completed step by step: from, aggregation, time, a two-hop by, a where", async () => {
    const measure = "measure:auftragseingang";
    const header = 'auftragseingang "Auftragseingang"';
    const from = await set(small, { measure, from: "field:auftrag.wert" }, linkedSmall);
    const aggregation = await set(from.files, { measure, aggregation: "sum" }, from.linked);
    const time = await set(
      aggregation.files,
      { measure, time: ["field:auftrag.datum"] },
      aggregation.linked,
    );
    const twoHops = [
      "field:auftrag.kunde",
      "field:kunde.gruppe",
      "field:kundengruppe.sparte",
    ] as const;
    const by = await set(time.files, { measure, by: [twoHops] }, time.linked);
    const filter = { path: ["field:auftrag.art"], operator: "notIn", values: ["IC"] } as const;
    const where = await set(by.files, { measure, where: [filter] }, by.linked);
    expect(blockOf(where.files, header)).toEqual([
      "    from auftrag.wert",
      "    aggregation sum",
      "    time auftrag.datum",
      "    by auftrag.kunde -> gruppe -> sparte",
      '    where auftrag.art not in "IC"',
    ]);
    // The written references link back to exactly the given keys.
    expect(measureOf(where.linked, measure)).toMatchObject({
      from: "field:auftrag.wert",
      aggregation: "sum",
      time: ["field:auftrag.datum"],
      by: [twoHops],
      where: [filter],
    });
    // overTime goes to its place in the order, between time and by.
    const overTime = await set(where.files, { measure, overTime: "last" }, where.linked);
    expect(blockOf(overTime.files, header)[3]).toBe("    overTime last");
    // Clearing removes the field's statements; the others stay.
    const cleared = await set(where.files, { measure, by: [] }, where.linked);
    expect(measureOf(cleared.linked, measure).by).toEqual([]);
    expect(measureOf(cleared.linked, measure).where).toEqual([filter]);
  });

  test("a formula is written operand by operand and reads back as the same data", async () => {
    const formula = {
      operands: [
        { measure: "measure:storno" },
        { operands: [{ measure: "measure:auftragseingang" }, { number: "0.5" }], operators: ["+"] },
        { number: "100" },
      ],
      operators: ["/", "*"],
    } as const;
    const { files, linked } = await set(
      small,
      { measure: "measure:stornoquote", formula },
      linkedSmall,
    );
    expect(blockOf(files, 'stornoquote "Stornoquote"')).toEqual([
      '    unit "%"',
      "    formula storno / (auftragseingang + 0.5) * 100",
    ]);
    expect(measureOf(linked, "measure:stornoquote").formula).toEqual(formula);
    // Another formula replaces it in place; null removes it.
    const other = await set(
      files,
      {
        measure: "measure:stornoquote",
        formula: { operands: [{ measure: "measure:storno" }, { number: "2" }], operators: ["-"] },
      },
      linked,
    );
    expect(blockOf(other.files, 'stornoquote "Stornoquote"')).toContain("    formula storno - 2");
    const removed = await set(files, { measure: "measure:stornoquote", formula: null }, linked);
    expect(measureOf(removed.linked, "measure:stornoquote").formula).toBeUndefined();
  });

  test("refusals: unreachable and shadowed hops, unknown keys, values outside their sets", () => {
    const plan = (operation: Omit<SetMeasureField, "op" | "measure">) =>
      planOperation(linkedSmall, {
        op: "setMeasureField",
        measure: "measure:auftragseingang",
        ...operation,
      });
    // `datum` references nothing, so no hop follows it.
    expect(plan({ time: ["field:auftrag.datum", "field:kunde.nummer"] })).toEqual({
      reason: "wrong_kind",
      params: { element: "field:kunde.nummer" },
    });
    // `kunde` references the customer, not the customer group.
    expect(plan({ by: [["field:auftrag.kunde", "field:kundengruppe.sparte"]] })).toEqual({
      reason: "wrong_kind",
      params: { element: "field:kundengruppe.sparte" },
    });
    // The line's own `datum` hides its header's from a hop.
    expect(plan({ by: [["field:auftrag.lieferung", "field:kopf.datum"]] })).toEqual({
      reason: "shadowed_reference",
      params: { element: "field:kopf.datum" },
    });
    expect(plan({ from: "field:auftrag.fehlt" })).toEqual({
      reason: "not_found",
      params: { element: "field:auftrag.fehlt" },
    });
    expect(isEditFailure(plan({ from: "data:kunde" }))).toBe(false);
    expect(plan({ time: ["data:kunde" as never] })).toEqual({
      reason: "wrong_kind",
      params: { element: "data:kunde" },
    });
    expect(plan({ aggregation: "median" as never })).toEqual({
      reason: "wrong_kind",
      params: { aggregation: "median" },
    });
    expect(plan({ overTime: "max" as never })).toEqual({
      reason: "wrong_kind",
      params: { overTime: "max" },
    });
    expect(plan({ formula: { operands: [{ measure: "measure:storno" }], operators: [] } })).toEqual(
      {
        reason: "wrong_kind",
        params: { element: "measure:auftragseingang", fields: ["formula"] },
      },
    );
    expect(
      plan({
        formula: { operands: [{ measure: "measure:fehlt" }, { number: "1" }], operators: ["*"] },
      }),
    ).toEqual({ reason: "not_found", params: { element: "measure:fehlt" } });
  });

  test("by and where in a one-line block: new lines take the place of the lines that go", async () => {
    /** The vertrieb file with `measure m "M" <block>`, after setting `fields` on it. */
    async function setIn(block: string, fields: Omit<SetMeasureField, "op" | "measure">) {
      const files = {
        ...small,
        [SALES]: `department vertrieb "Vertrieb" {\n  measure m "M" ${block}\n}\n`,
      };
      const result = await set(files, { measure: "measure:m", ...fields });
      return (result.files[SALES] ?? "").split("\n").slice(1, -2).join("\n");
    }
    // Nothing stays, nothing of an earlier rank: in place of the old line, on the block's line.
    expect(await setIn("{ by auftrag.art }", { by: [["field:auftrag.datum"]] })).toBe(
      '  measure m "M" { by auftrag.datum }',
    );
    // Nothing stays: two new lines open the block where the old line stood.
    expect(
      await setIn('{ unit "x" by auftrag.art }', {
        by: [["field:auftrag.datum"], ["field:auftrag.kunde"]],
      }),
    ).toBe(
      [
        '  measure m "M" {',
        '    unit "x"',
        "    by auftrag.datum",
        "    by auftrag.kunde",
        "  }",
      ].join("\n"),
    );
    // A line stays and the next one goes: the new lines follow the one that stays.
    expect(
      await setIn("{ by auftrag.art  by auftrag.datum /* alt */ }", {
        by: [["field:auftrag.art"], ["field:auftrag.kunde"], ["field:auftrag.nummer"]],
      }),
    ).toBe(
      [
        '  measure m "M" {',
        "    by auftrag.art",
        "    by auftrag.kunde",
        "    by auftrag.nummer /* alt */",
        "  }",
      ].join("\n"),
    );
    // One new filter in place of the one that goes, on the line.
    expect(
      await setIn('{ where auftrag.art in "NO"  aggregation sum }', {
        where: [{ path: ["field:auftrag.art"], operator: "notIn", values: ["IC"] }],
      }),
    ).toBe('  measure m "M" { where auftrag.art not in "IC"  aggregation sum }');
  });
});

describe("setMeasureField's data links on the example", () => {
  let linkedExample: LinkedWorkspace;
  beforeAll(async () => {
    linkedExample = await link(example);
  });

  test("the same keys, however they are written, are no edit", () => {
    const measure = "measure:nettoumsatz";
    const same: Omit<SetMeasureField, "op" | "measure">[] = [
      { from: "field:rechnungsposition.nettowert" },
      { aggregation: "sum" },
      { time: ["field:rechnung.datum"] },
      // The header form `rechnungsposition.rechnung -> kunde -> branche` is this path.
      {
        by: [
          ["field:rechnung.kunde", "field:kunde.branche"],
          ["field:rechnungsposition.material"],
          ["field:rechnung.waehrung"],
        ],
      },
      {
        where: [
          {
            path: ["field:rechnung.kunde", "field:kunde.branche"],
            operator: "notIn",
            values: ["SO"],
          },
        ],
      },
    ];
    for (const fields of same) {
      expect(
        planOperation(linkedExample, { op: "setMeasureField", measure, ...fields }),
        JSON.stringify(fields),
      ).toMatchObject({ files: [] });
    }
    expect(
      planOperation(linkedExample, {
        op: "setMeasureField",
        measure: "measure:gutschriftenquote",
        formula: measureOf(linkedExample, "measure:gutschriftenquote").formula ?? null,
      }),
    ).toMatchObject({ files: [] });
  });

  test("by and where lines are added and removed as statements; kept lines stay as written", async () => {
    const measure = "measure:nettoumsatz";
    const by = [
      ["field:rechnung.kunde", "field:kunde.branche"],
      ["field:rechnungsposition.material"],
      ["field:rechnung.werk"],
    ] as const;
    const breakdowns = await set(example, { measure, by }, linkedExample);
    expect(nettoumsatz(breakdowns.files).slice(-4)).toEqual([
      "    by rechnungsposition.rechnung -> kunde -> branche",
      "    by rechnungsposition.material",
      "    by rechnung.werk",
      '    where rechnung.kunde -> branche not in "SO"',
    ]);
    expect(measureOf(breakdowns.linked, measure).by).toEqual(by);
    const where = [
      {
        path: ["field:rechnung.kunde", "field:kunde.branche"],
        operator: "in",
        values: ["MB", "AU"],
      },
    ] as const;
    const filters = await set(example, { measure, where }, linkedExample);
    expect(nettoumsatz(filters.files).at(-1)).toBe(
      '    where rechnung.kunde -> branche in "MB", "AU"',
    );
    expect(measureOf(filters.linked, measure).where).toEqual(where);
  });

  test("a formula over another department's KPI re-links to the same keys", async () => {
    const formula = {
      operands: [{ measure: "measure:umsatz" }, { measure: "measure:nettoumsatz" }],
      operators: ["-"],
    } as const;
    const { files, linked } = await set(
      example,
      { measure: "measure:gutschriftenquote", formula },
      linkedExample,
    );
    expect(files[GESCHAEFTSFUEHRUNG]).toContain("    formula umsatz - nettoumsatz\n");
    expect(measureOf(linked, "measure:gutschriftenquote").formula).toEqual(formula);
  });
});
