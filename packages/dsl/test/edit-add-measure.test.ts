import type { AddMeasure } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { type LinkedWorkspace, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { EINKAUF, example, measureOf, planned, VERTRIEB } from "./kpi-edit-helpers.js";
import { link } from "./link-helpers.js";

// `addMeasure` (ADR-0022 update 2026-11-28, spec §12): a department's KPI in its own
// folder, through the round-trip harness, which also plans every case a second time and
// expects no change (idempotent). The example is linked once per file.

function add(
  files: Readonly<Record<string, string>>,
  operation: Omit<AddMeasure, "op">,
  linked?: LinkedWorkspace,
) {
  return roundTrip(
    files,
    planned({ op: "addMeasure", ...operation }),
    linked === undefined ? {} : { linked },
  );
}

describe("addMeasure on the example", () => {
  let linkedExample: LinkedWorkspace;
  beforeAll(async () => {
    linkedExample = await link(example);
  });

  test("every field, in the example's order, beside the department's measures", async () => {
    const { files, linked } = await add(
      example,
      {
        department: "org:vertrieb",
        name: "Auftragseingang",
        description: "Nettowert der Aufträge\nohne Stornos.",
        aliases: ["AE", "Order intake"],
        unit: "EUR",
        direction: "up",
        target: "10 Mio. EUR je Quartal",
        caveats: ["Rahmenaufträge zählen mit ihrem Abruf.", "Ohne Ersatzteile."],
        questions: ["Wie hoch war der Auftragseingang im Vormonat?"],
      },
      linkedExample,
    );
    expect(files[VERTRIEB]).toContain(
      [
        "  }",
        "",
        '  measure auftragseingang "Auftragseingang" {',
        '    description """',
        "      Nettowert der Aufträge",
        "      ohne Stornos.",
        '      """',
        '    aliases "AE", "Order intake"',
        '    unit "EUR"',
        "    direction up",
        '    target "10 Mio. EUR je Quartal"',
        '    caveat "Rahmenaufträge zählen mit ihrem Abruf."',
        '    caveat "Ohne Ersatzteile."',
        '    question "Wie hoch war der Auftragseingang im Vormonat?"',
        "  }",
        "",
        "  // A KPI before its definition",
      ].join("\n"),
    );
    expect(measureOf(linked, "measure:auftragseingang")).toMatchObject({
      department: "org:vertrieb",
      name: "Auftragseingang",
      description: "Nettowert der Aufträge\nohne Stornos.",
      unit: "EUR",
      direction: "up",
      targetValue: "10 Mio. EUR je Quartal",
      aliases: ["AE", "Order intake"],
      caveats: ["Rahmenaufträge zählen mit ihrem Abruf.", "Ohne Ersatzteile."],
      questions: ["Wie hoch war der Auftragseingang im Vormonat?"],
    });
  });

  test("brace-less with only a name; the first measure of a department follows its processes", async () => {
    const { files, linked } = await add(
      example,
      { department: "org:einkauf", name: "Liefertreue", id: "liefertreue" },
      linkedExample,
    );
    expect(files[EINKAUF]).toMatch(/ {4}}\n {2}}\n\n {2}measure liefertreue "Liefertreue"\n}\n$/);
    expect(measureOf(linked, "measure:liefertreue").department).toBe("org:einkauf");
  });

  test("an applied operation is no edit: the department declares it with these fields", () => {
    expect(
      planOperation(linkedExample, {
        op: "addMeasure",
        department: "org:vertrieb",
        name: "Umsatz",
      }),
    ).toMatchObject({ files: [], creates: [], deletes: [] });
    expect(
      planOperation(linkedExample, {
        op: "addMeasure",
        department: "org:geschaeftsfuehrung",
        name: "Nettoumsatz",
        unit: "EUR",
        aliases: ["Umsatz", "Net sales"],
      }),
    ).toMatchObject({ files: [] });
  });

  test("a taken id: refused when given, the next free one when suggested", async () => {
    expect(
      planOperation(linkedExample, {
        op: "addMeasure",
        department: "org:einkauf",
        name: "Umsatz",
        id: "umsatz",
      }),
    ).toEqual({ reason: "id_taken", params: { id: "umsatz", suggestion: "umsatz_2" } });
    // Another department's measure of that name, or this one's with other fields, is not it.
    const { linked } = await add(
      example,
      { department: "org:vertrieb", name: "Umsatz", unit: "EUR" },
      linkedExample,
    );
    expect(measureOf(linked, "measure:umsatz_2")).toMatchObject({ name: "Umsatz", unit: "EUR" });
    expect(
      planOperation(linkedExample, {
        op: "addMeasure",
        department: "org:vertrieb",
        name: "Bericht",
        id: "1x",
      }),
    ).toMatchObject({ reason: "invalid_id" });
  });

  test("a direction outside up and down is wrong_kind", () => {
    expect(
      planOperation(linkedExample, {
        op: "addMeasure",
        department: "org:vertrieb",
        name: "Quote",
        direction: "left" as "up",
      }),
    ).toEqual({ reason: "wrong_kind", params: { direction: "left" } });
  });
});

describe("addMeasure on small workspaces", () => {
  // A blank line before, none before the next neighbour after it, as `addProcess` places one.
  test("only in the declaration block, never in a contribution of the folder", async () => {
    const files = {
      "departments/controlling/controlling.c4v":
        'department controlling "Controlling" {\n  // Kennzahlen in kennzahlen.c4v\n}\n',
      "departments/controlling/kennzahlen.c4v":
        'department controlling {\n  measure dso "DSO" // Forderungslaufzeit\n  measure umsatz "Umsatz"\n}\n',
    };
    const { files: after } = await add(files, {
      department: "org:controlling",
      name: "Liefertreue",
      target: "≥ 95 %",
    });
    expect(after["departments/controlling/controlling.c4v"]).toBe(
      [
        'department controlling "Controlling" {',
        "  // Kennzahlen in kennzahlen.c4v",
        '  measure liefertreue "Liefertreue" {',
        '    target "≥ 95 %"',
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    expect(after["departments/controlling/kennzahlen.c4v"]).toBe(
      files["departments/controlling/kennzahlen.c4v"],
    );
  });

  test("into an empty department declaration", async () => {
    const files = { "departments/qs/qs.c4v": 'department qs "Qualität" {}\n' };
    const { files: after } = await add(files, {
      department: "org:qs",
      name: "Ausschussquote",
      unit: "%",
      direction: "down",
    });
    expect(after["departments/qs/qs.c4v"]).toBe(
      [
        'department qs "Qualität" {',
        '  measure ausschussquote "Ausschussquote" {',
        '    unit "%"',
        "    direction down",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });

  test("never the catalog: a department block outside its folder is not_department_owned", async () => {
    const linked = await link({
      "catalog/organization.c4v": 'department controlling "Controlling" {}\n',
    });
    expect(
      planOperation(linked, { op: "addMeasure", department: "org:controlling", name: "DSO" }),
    ).toEqual({ reason: "not_department_owned", params: { element: "org:controlling" } });
    expect(
      planOperation(linked, { op: "addMeasure", department: "org:vertrieb", name: "DSO" }),
    ).toEqual({ reason: "not_found", params: { element: "org:vertrieb" } });
  });
});
