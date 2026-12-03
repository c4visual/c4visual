import { beforeAll, describe, expect, test } from "vitest";
import { type LinkedWorkspace, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { fieldOf, findings, planned } from "./field-edit-helpers.js";
import { measureOf } from "./kpi-edit-helpers.js";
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

// A department's KPI on its local data names the local's fields with the object's path (`from`,
// a path's start) and the local as a line's header (`<line>.<header>`). A map writes the
// target's paths there; a promotion keeps them; a field that only moves cannot be checked yet.

const EINKAUF = "departments/einkauf/einkauf.c4v";
const KPI_FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: 'system erp "ERP" {}\n',
  [DATA]: [
    'masterData lieferant "Lieferantenstamm" {',
    "  leading erp",
    '  field nummer "Lieferantennummer" { key }',
    "}",
    "",
    'transactionData bestellung "Bestellung" {',
    "  origin erp",
    '  field lieferant "Lieferant" { references lieferant }',
    '  field datum "Bestelldatum" { type date }',
    "}",
    "",
  ].join("\n"),
  [EINKAUF]: [
    'department einkauf "Einkauf" {',
    '  local transactionData liste "Bestellliste" {',
    '    field lieferant "Lieferant" { references lieferant }',
    '    field datum "Datum" { type date }',
    '    field neu "Neu" { type date }',
    "  }",
    '  local transactionData zeile "Bestellzeile" {',
    "    partOf liste",
    '    field menge "Menge" { type quantity }',
    "  }",
    '  measure aktive "Aktive Lieferanten" {',
    "    from liste.lieferant",
    "    aggregation distinct",
    "    time liste.datum",
    "    by zeile.liste -> lieferant",
    "  }",
    "}",
    "",
  ].join("\n"),
};

describe("map and promote of local data that a KPI names", () => {
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(KPI_FILES);
  });

  test("mapLocal writes the target's paths at from, a path's start and the header form", async () => {
    const result = await roundTrip(
      KPI_FILES,
      planned({ op: "mapLocal", local: "data:einkauf.liste", target: "data:bestellung" }),
      { linked: before, idempotent: false },
    );
    expect(result.files[EINKAUF]).toBe(
      [
        'department einkauf "Einkauf" {',
        '  local transactionData zeile "Bestellzeile" {',
        "    partOf bestellung",
        '    field menge "Menge" { type quantity }',
        "  }",
        '  measure aktive "Aktive Lieferanten" {',
        "    from bestellung.lieferant",
        "    aggregation distinct",
        "    time bestellung.datum",
        "    by zeile.bestellung -> lieferant",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    // Still the suppliers on orders, not the supplier master data of the same id.
    expect(measureOf(result.linked, "measure:aktive")).toMatchObject({
      from: "field:bestellung.lieferant",
      time: ["field:bestellung.datum"],
      by: [["field:bestellung.lieferant"]],
    });
    expect(findings(result.linked).filter((finding) => /^C4V-(SYN|REF)-/.test(finding))).toEqual(
      [],
    );
  });

  test("promoteLocal keeps the department's paths, the header form included", async () => {
    const result = await roundTrip(
      KPI_FILES,
      planned({ op: "promoteLocal", local: "data:einkauf.liste" }),
      { linked: before, idempotent: false },
    );
    expect(result.files[EINKAUF]).toContain(
      [
        "    from liste.lieferant",
        "    aggregation distinct",
        "    time liste.datum",
        "    by zeile.liste -> lieferant",
      ].join("\n"),
    );
    expect(measureOf(result.linked, "measure:aktive")).toMatchObject({
      from: "field:liste.lieferant",
      time: ["field:liste.datum"],
      by: [["field:liste.lieferant"]],
    });
  });

  test("mapLocal refuses a path to a field that only moves, and a line's field of the target's id", async () => {
    const moved = await link({
      ...KPI_FILES,
      [EINKAUF]: (KPI_FILES[EINKAUF] ?? "").replace("time liste.datum", "time liste.neu"),
    });
    expect(
      planOperation(moved, {
        op: "mapLocal",
        local: "data:einkauf.liste",
        target: "data:bestellung",
      }),
    ).toEqual({
      reason: "part_references",
      params: { element: "data:einkauf.liste", part: "field:einkauf.liste.neu", file: EINKAUF },
    });
    const shadowed = await link({
      ...KPI_FILES,
      [EINKAUF]: (KPI_FILES[EINKAUF] ?? "").replace(
        '    field menge "Menge" { type quantity }',
        '    field menge "Menge" { type quantity }\n    field bestellung "Bestellnummer" { type code }',
      ),
    });
    expect(
      planOperation(shadowed, {
        op: "mapLocal",
        local: "data:einkauf.liste",
        target: "data:bestellung",
      }),
    ).toEqual({ reason: "shadowed_reference", params: { element: "data:bestellung" } });
  });
});

// An id that a hop or a `unit` looks up through a record's headers must name the same field after
// a map: the target takes the local's place in every chain, with its own headers behind it.

const CHAIN_FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: 'system erp "ERP" {}\n',
  [DATA]: [
    'transactionData auftrag "Auftrag" {',
    "  origin erp",
    '  field datum "Auftragsdatum" { type date }',
    "}",
    'transactionData archiv "Archiv" {',
    "  origin erp",
    '  field datum "Archivdatum" { type date }',
    '  field einheit "Einheit" { type code }',
    "}",
    'transactionData bestellung "Bestellung" {',
    "  origin erp",
    "  partOf archiv",
    '  field nr "Nummer" { key }',
    "}",
    "",
  ].join("\n"),
  [EINKAUF]: [
    'department einkauf "Einkauf" {',
    '  local transactionData liste "Liste" {',
    "    partOf auftrag",
    '    field nr "Nummer" { key }',
    "  }",
    '  local transactionData zeile "Zeile" {',
    "    partOf liste",
    '    field menge "Menge" { type quantity }',
    "  }",
    '  measure m "Bestellmenge" {',
    "    from zeile.menge",
    "    aggregation sum",
    "    time zeile.liste -> datum",
    "  }",
    "}",
    "",
  ].join("\n"),
};

describe("mapLocal keeps every id looked up through a header on its field", () => {
  const map = { op: "mapLocal", local: "data:einkauf.liste", target: "data:bestellung" } as const;

  test("refuses a map after which a KPI's hop would name the target's header's namesake", async () => {
    const linked = await link(CHAIN_FILES);
    // The order date of the local's header; after the map `datum` would be the archive date.
    expect(measureOf(linked, "measure:m").time).toEqual(["field:auftrag.datum"]);
    expect(planOperation(linked, map)).toEqual({
      reason: "shadowed_reference",
      params: { element: "field:auftrag.datum" },
    });
  });

  test("refuses a map that moves a field in front of a line's unit field", async () => {
    const linked = await link({
      ...CHAIN_FILES,
      [DATA]: `${CHAIN_FILES[DATA]}transactionData posten "Posten" {\n  partOf bestellung\n  field menge "Menge" {\n    type quantity\n    unit einheit\n  }\n}\n`,
      [EINKAUF]: (CHAIN_FILES[EINKAUF] ?? "").replace(
        '    field nr "Nummer" { key }\n  }\n  local transactionData zeile',
        '    field nr "Nummer" { key }\n    field einheit "Einheit" { type code }\n  }\n  local transactionData zeile',
      ),
    });
    expect(planOperation(linked, map)).toEqual({
      reason: "shadowed_reference",
      params: { element: "field:archiv.einheit" },
    });
  });

  test("a hop to a field that moves with the map keeps naming it after compiling", async () => {
    const files = {
      ...CHAIN_FILES,
      [EINKAUF]: (CHAIN_FILES[EINKAUF] ?? "").replace(
        '    field nr "Nummer" { key }\n  }\n  local transactionData zeile',
        '    field nr "Nummer" { key }\n    field datum "Bestelldatum" { type date }\n  }\n  local transactionData zeile',
      ),
    };
    const before = await link(files);
    expect(measureOf(before, "measure:m").time).toEqual(["field:einkauf.liste.datum"]);
    const result = await roundTrip(files, planned(map), { linked: before, idempotent: false });
    expect(result.files[EINKAUF]).toContain("    time zeile.bestellung -> datum\n");
    // The order date, now the target's field, not the archive date of its header.
    expect(measureOf(result.linked, "measure:m").time).toEqual(["field:bestellung.datum"]);
    expect(result.edit.renamedKeys["field:einkauf.liste.datum"]).toBe("field:bestellung.datum");
    expect(findings(result.linked).filter((finding) => /^C4V-(SYN|REF)-/.test(finding))).toEqual(
      [],
    );
  });
});

// A path's start in the header form whose line is the local (`zeile.besuch -> datum`, the local
// line's `partOf`): after a map the target is the line, so the start reads `<target>.<header>`
// when the target's `partOf` names the same header.

const LINE_FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: 'system erp "ERP" {}\n',
  [DATA]: [
    'transactionData besuch "Kundenbesuch" {',
    "  origin erp",
    '  field datum "Besuchsdatum" { type date }',
    "}",
    "",
    'transactionData position "Position" {',
    "  origin erp",
    "  partOf besuch",
    '  field menge "Menge" { type quantity }',
    "}",
    "",
    'transactionData notiz "Notiz" {',
    "  origin erp",
    '  field menge "Menge" { type quantity }',
    "}",
    "",
  ].join("\n"),
  [VERTRIEB]: [
    'department vertrieb "Vertrieb" {',
    '  local transactionData zeile "Berichtszeile" {',
    "    partOf besuch",
    '    field menge "Menge" { type quantity }',
    "  }",
    '  measure m "Besuchsmenge" {',
    "    from zeile.menge",
    "    aggregation sum",
    "    time zeile.besuch -> datum",
    "  }",
    "}",
    "",
  ].join("\n"),
};

describe("map and promote of a local line that a path's start names in the header form", () => {
  test("writes the target as the line, which reaches the same header", async () => {
    const before = await link(LINE_FILES);
    expect(measureOf(before, "measure:m").time).toEqual(["field:besuch.datum"]);
    const result = await roundTrip(
      LINE_FILES,
      planned({ op: "mapLocal", local: "data:vertrieb.zeile", target: "data:position" }),
      { linked: before, idempotent: false },
    );
    expect(result.files[VERTRIEB]).toBe(
      [
        'department vertrieb "Vertrieb" {',
        '  measure m "Besuchsmenge" {',
        "    from position.menge",
        "    aggregation sum",
        "    time position.besuch -> datum",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
    expect(measureOf(result.linked, "measure:m")).toMatchObject({
      from: "field:position.menge",
      time: ["field:besuch.datum"],
    });
    expect(findings(result.linked).filter((finding) => /^C4V-(SYN|REF)-/.test(finding))).toEqual(
      [],
    );
  });

  test("refuses a target without the line's header, and one with a field of the header's id", async () => {
    const linked = await link(LINE_FILES);
    expect(
      planOperation(linked, {
        op: "mapLocal",
        local: "data:vertrieb.zeile",
        target: "data:notiz",
      }),
    ).toEqual({
      reason: "part_references",
      params: { element: "data:vertrieb.zeile", part: "data:besuch", file: VERTRIEB },
    });
    const shadowed = await link({
      ...LINE_FILES,
      [DATA]: (LINE_FILES[DATA] ?? "").replace(
        "  partOf besuch\n",
        '  partOf besuch\n  field besuch "Besuchsnummer" { type code }\n',
      ),
    });
    expect(
      planOperation(shadowed, {
        op: "mapLocal",
        local: "data:vertrieb.zeile",
        target: "data:position",
      }),
    ).toEqual({ reason: "shadowed_reference", params: { element: "data:besuch" } });
  });

  test("promoteLocal writes the line's new text before the header", async () => {
    const files = {
      ...LINE_FILES,
      [VERTRIEB]: (LINE_FILES[VERTRIEB] ?? "")
        .replace("from zeile.menge", "from vertrieb.zeile.menge")
        .replace("time zeile.besuch", "time vertrieb.zeile.besuch"),
    };
    const before = await link(files);
    const result = await roundTrip(
      files,
      planned({ op: "promoteLocal", local: "data:vertrieb.zeile" }),
      { linked: before, idempotent: false },
    );
    expect(result.files[VERTRIEB]).toContain(
      ["    from zeile.menge", "    aggregation sum", "    time zeile.besuch -> datum"].join("\n"),
    );
    expect(measureOf(result.linked, "measure:m")).toMatchObject({
      from: "field:zeile.menge",
      time: ["field:besuch.datum"],
    });
  });
});
