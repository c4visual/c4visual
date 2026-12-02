import { beforeAll, describe, expect, test } from "vitest";
import {
  ast,
  buildPartialModels,
  isRenameFailure,
  type LinkedWorkspace,
  renameDeclaration,
} from "../src/index.js";
import { type Built, build, elementOf } from "./build-helpers.js";
import { roundTrip } from "./edit-helpers.js";
import { parseOne, statement } from "./helpers.js";
import { link, only, target } from "./link-helpers.js";

// A measure's data (spec 1.1): `from` a field (by its object's path) or a whole
// transactionData or masterData, `aggregation`, `time` (a start field, by its object's path) and
// `overTime`. The closed value sets are C4V-VAL-001's, the kinds C4V-REF-002's; the model rules
// (C4V-KPI-002, -003, -006, -007) and the default `time` are `@c4visual/model`'s.

const DATA = "catalog/data.c4v";
const CONTROLLING = "departments/controlling/controlling.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

const CATALOG = `system erp "ERP" {}
masterData kunde "Kundenstamm" {
  group allgemein "Allgemein" {
    leading erp
    field nummer "Kundennummer" { key }
  }
}
transactionData rechnung "Ausgangsrechnung" {
  field nummer "Rechnungsnummer" { key }
  field datum "Rechnungsdatum" { type date }
}
transactionData rechnungsposition "Rechnungsposition" {
  partOf rechnung
  field position "Position" { key }
  field nettowert "Nettowert" { type amount  unit "EUR" }
}
transactionData lagerbestand "Lagerbestand" {
  snapshot periodic
  field stichtag "Stichtag" { key  type date }
  field wert "Bestandswert" { type amount }
}
`;

const KENNZAHLEN = `department controlling "Controlling" {
  measure nettoumsatz "Nettoumsatz" {
    from rechnungsposition.nettowert
    aggregation sum
    time rechnung.datum
  }
  measure bestandswert "Bestandswert" {
    from lagerbestand.wert
    aggregation sum
    overTime last
  }
  measure rechnungen "Rechnungen" {
    from rechnung
    aggregation count
  }
  measure kunden "Kunden" {
    from kunde
    aggregation distinct
  }
}
`;

// A local object's field, named relative to its department inside it.
const BEWERTUNG = `department einkauf "Einkauf" {
  local transactionData bewertung "Lieferantenbewertung" {
    field note "Note" { type number }
  }
  measure durchschnittsnote "Durchschnittsnote" {
    from bewertung.note
    aggregation average
  }
}
`;

describe("measure data syntax (spec 1.1)", () => {
  test("from, aggregation, time and overTime are statements of a measure", () => {
    const department = parseOne(
      `department d "D" {
  measure m "M" {
    from rechnungsposition.nettowert
    aggregation count
    time rechnung.datum
    overTime last
  }
}`,
      ast.isDepartment,
    );
    const [measure] = department.measures;
    if (measure === undefined) throw new Error("no measure");
    expect(statement(measure, ast.isFromStatement).target.$refText).toBe(
      "rechnungsposition.nettowert",
    );
    // `count` is a 1.0 keyword; a value of `aggregation` all the same.
    expect(statement(measure, ast.isAggregationStatement).value).toBe("count");
    expect(statement(measure, ast.isTimeStatement).path.start.$refText).toBe("rechnung.datum");
    expect(statement(measure, ast.isOverTimeStatement).value).toBe("last");
  });
});

describe("measure data in the model (spec 1.1)", () => {
  let built: Built;
  beforeAll(async () => {
    built = await build({ [DATA]: CATALOG, [CONTROLLING]: KENNZAHLEN, [EINKAUF]: BEWERTUNG });
  });

  test("the workspace links without findings", () => {
    expect(built.workspace.diagnostics).toEqual([]);
  });

  test("`from` names a field by its object's path, or an object; `time` a field", () => {
    const { workspace } = built;
    expect(target(workspace, CONTROLLING, "rechnungsposition.nettowert")).toBe(
      "field:rechnungsposition.nettowert",
    );
    expect(target(workspace, CONTROLLING, "rechnung.datum")).toBe("field:rechnung.datum");
    expect(target(workspace, CONTROLLING, "rechnung")).toBe("data:rechnung");
    expect(target(workspace, CONTROLLING, "kunde")).toBe("data:kunde");
    expect(target(workspace, EINKAUF, "bewertung.note")).toBe("field:einkauf.bewertung.note");
  });

  test("every statement compiles into the measure; `time` stays as written", () => {
    expect(elementOf(built, "measure:nettoumsatz", "measure")).toMatchObject({
      from: "field:rechnungsposition.nettowert",
      aggregation: "sum",
      time: ["field:rechnung.datum"],
    });
    expect(elementOf(built, "measure:bestandswert", "measure")).toMatchObject({
      from: "field:lagerbestand.wert",
      aggregation: "sum",
      overTime: "last",
    });
    // The default `time` is the model's, after the merge (`withMeasureTimes`).
    expect(elementOf(built, "measure:bestandswert", "measure")).not.toHaveProperty("time");
    expect(elementOf(built, "measure:rechnungen", "measure")).toMatchObject({
      from: "data:rechnung",
      aggregation: "count",
    });
    expect(elementOf(built, "measure:kunden", "measure")).toMatchObject({
      from: "data:kunde",
      aggregation: "distinct",
    });
    expect(elementOf(built, "measure:durchschnittsnote", "measure")).toMatchObject({
      from: "field:einkauf.bewertung.note",
      aggregation: "average",
    });
  });
});

describe("measure data checks", () => {
  let workspace: LinkedWorkspace;
  beforeAll(async () => {
    workspace = await link({
      [DATA]: CATALOG,
      [CONTROLLING]: `department controlling "Controlling" {
  measure falsch "Falsch" {
    from kunde.allgemein
    time rechnung
  }
  measure werkzeug "Werkzeug" {
    from erp
    time erp
  }
  measure unbekannt "Unbekannt" {
    from rechnung.fehlt
    time rechnugn.datum
  }
  measure werte "Werte" {
    aggregation summe
    overTime letzter
  }
  measure luecke "Lücke" {
    from rechnung
    time rechnung.fehlt
  }
}
`,
    });
  });

  test("a group, a system or an object where the measure expects others is C4V-REF-002", () => {
    const found = workspace.diagnostics.filter((d) => d.code === "C4V-REF-002");
    expect(
      found.map((d) => [d.params.reference, d.params.kind, d.params.keyword, d.params.expected]),
    ).toEqual([
      ["kunde.allgemein", "group", "from", ["field", "masterData", "transactionData"]],
      ["rechnung", "transactionData", "time", ["field"]],
      ["erp", "system", "from", ["field", "masterData", "transactionData"]],
      ["erp", "system", "time", ["field"]],
    ]);
  });

  test("an unknown field is C4V-REF-001 and stays a key no element has", () => {
    expect(
      workspace.diagnostics
        .filter((d) => d.code === "C4V-REF-001")
        .map((d) => [d.params.reference, d.target, d.params.prefix]),
    ).toEqual([
      // The hint param `prefix`: `time`'s start names its object as `from` does.
      ["rechnung.fehlt", "measure:unbekannt", "data:rechnung"],
      ["rechnugn.datum", "measure:unbekannt", undefined],
      ["rechnung.fehlt", "measure:luecke", "data:rechnung"],
    ]);
    const elements = buildPartialModels(workspace).flatMap((partial) => partial.elements);
    expect(elements.find((e) => e.key === "measure:unbekannt")).toMatchObject({
      from: "data:rechnung.fehlt",
      time: ["field:rechnugn.datum"],
    });
    // A wrong kind keeps its target's key, as at other positions.
    expect(elements.find((e) => e.key === "measure:falsch")).toMatchObject({
      from: "data:kunde.allgemein",
      time: ["field:rechnung"],
    });
    // A system is no data: its key is one no element has, so C4V-REF-002 is its only finding.
    expect(elements.find((e) => e.key === "measure:werkzeug")).toMatchObject({
      from: "data:erp",
    });
  });

  test("aggregation and overTime outside their sets are C4V-VAL-001 and dropped", () => {
    expect(only(workspace, "C4V-VAL-001")).toEqual([
      {
        code: "C4V-VAL-001",
        params: {
          value: "summe",
          keyword: "aggregation",
          expected: ["sum", "count", "distinct", "average", "min", "max"],
          suggestion: "sum",
        },
        at: `${CONTROLLING}:14:16`,
        target: "measure:werte",
      },
      {
        code: "C4V-VAL-001",
        params: {
          value: "letzter",
          keyword: "overTime",
          expected: ["sum", "last", "first", "average"],
        },
        at: `${CONTROLLING}:15:13`,
        target: "measure:werte",
      },
    ]);
    const measure = buildPartialModels(workspace)
      .flatMap((partial) => partial.elements)
      .find((element) => element.key === "measure:werte");
    expect(measure).not.toHaveProperty("aggregation");
    expect(measure).not.toHaveProperty("overTime");
  });
});

describe("rename (invariant 3)", () => {
  const files = { [DATA]: CATALOG, [CONTROLLING]: KENNZAHLEN };
  let linked: LinkedWorkspace;
  beforeAll(async () => {
    linked = await link(files);
  });

  test("a field's and its object's rename rewrite `from` and `time` segment by segment", async () => {
    const field = await roundTrip(
      files,
      async (before) => {
        const edit = await renameDeclaration(before, "field:rechnung.datum", "belegdatum");
        if (isRenameFailure(edit)) throw new Error(edit.reason);
        return edit;
      },
      { idempotent: false, linked },
    );
    expect(field.files[CONTROLLING]).toContain("    time rechnung.belegdatum\n");
    const object = await roundTrip(
      files,
      async (before) => {
        const edit = await renameDeclaration(before, "data:rechnungsposition", "position");
        if (isRenameFailure(edit)) throw new Error(edit.reason);
        return edit;
      },
      { idempotent: false, linked },
    );
    expect(object.files[CONTROLLING]).toContain("    from position.nettowert\n");
    expect(object.edit.renamedKeys).toMatchObject({
      "data:rechnungsposition": "data:position",
      "field:rechnungsposition.nettowert": "field:position.nettowert",
    });
  });

  test("an unknown field's object is renamed at a path's start as in `from`", async () => {
    const unknown = {
      [DATA]: CATALOG,
      [CONTROLLING]: `department controlling "Controlling" {
  measure luecke "Lücke" {
    from rechnung.fehlt
    time rechnung.fehlt
    by rechnung.fehlt -> nummer
    where rechnungsposition.fehlt in "A"
  }
}
`,
    };
    const prefixes = (workspace: LinkedWorkspace) =>
      workspace.diagnostics
        .filter((d) => d.code === "C4V-REF-001")
        .map((d) => [d.params.reference, d.params.prefix]);
    const before = await link(unknown);
    expect(prefixes(before)).toEqual([
      ["rechnung.fehlt", "data:rechnung"],
      ["rechnung.fehlt", "data:rechnung"],
      ["rechnung.fehlt", "data:rechnung"],
      ["rechnungsposition.fehlt", "data:rechnungsposition"],
    ]);
    // `roundTrip` checks that the gate sees nothing new: `diagnosticsDelta` maps each finding's
    // `reference` through its renamed `prefix`.
    const object = await roundTrip(
      unknown,
      async (linked) => {
        const edit = await renameDeclaration(linked, "data:rechnung", "beleg");
        if (isRenameFailure(edit)) throw new Error(edit.reason);
        return edit;
      },
      { idempotent: false, linked: before },
    );
    expect(object.files[CONTROLLING]).toContain(
      [
        "    from beleg.fehlt",
        "    time beleg.fehlt",
        "    by beleg.fehlt -> nummer",
        '    where rechnungsposition.fehlt in "A"',
      ].join("\n"),
    );
    expect(prefixes(object.linked)).toEqual([
      ["beleg.fehlt", "data:beleg"],
      ["beleg.fehlt", "data:beleg"],
      ["beleg.fehlt", "data:beleg"],
      ["rechnungsposition.fehlt", "data:rechnungsposition"],
    ]);
  });
});
