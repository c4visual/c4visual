import { beforeAll, describe, expect, test } from "vitest";
import {
  ast,
  buildPartialModels,
  isRenameFailure,
  type LinkedWorkspace,
  renameDeclaration,
  renameTargetAt,
} from "../src/index.js";
import { type Built, build, elementOf } from "./build-helpers.js";
import { roundTrip } from "./edit-helpers.js";
import { parseOne, statements } from "./helpers.js";
import { planned } from "./kpi-edit-helpers.js";
import { link, only } from "./link-helpers.js";

// Field paths (spec 1.1, ADR-0040 §4): a measure's `time`, `by`, `where` and `unit` name a
// start field by its object's path (or a line's header), then one `->` hop per reference, each
// resolved among the fields of the object the segment before references (the `path` scope level).
// The model rules over paths (C4V-KPI-004, -009, -013) are `@c4visual/model`'s.

const DATA = "catalog/data.c4v";
const CONTROLLING = "departments/controlling/controlling.c4v";

const CATALOG = `system erp "ERP" {}
masterData kundengruppe "Kundengruppe" {
  leading erp
  field code "Kundengruppe" { key  type code }
}
masterData kunde "Kundenstamm" {
  group allgemein "Allgemein" {
    leading erp
    field nummer "Kundennummer" { key }
    field branche "Branche" { type code  value "MB" "Maschinenbau"  value "AU" }
    field kundengruppe "Kundengruppe" { references kundengruppe }
  }
}
transactionData rechnung "Ausgangsrechnung" {
  field nummer "Rechnungsnummer" { key }
  field datum "Rechnungsdatum" { type date }
  field auftraggeber "Auftraggeber" { references kunde }
  field art "Rechnungsart" { type code  value "RE"  value "GU"  value "IC" }
  field waehrung "Währung" { type code }
}
transactionData rechnungsposition "Rechnungsposition" {
  partOf rechnung
  field position "Position" { key }
  field nettowert "Nettowert" { type amount  unit waehrung }
  field gesperrt "Gesperrt" { type boolean }
}
`;

const KENNZAHLEN = `department controlling "Controlling" {
  measure nettoumsatz "Nettoumsatz" {
    from rechnungsposition.nettowert
    aggregation sum
    time rechnungsposition.rechnung -> datum
    by rechnungsposition.rechnung -> auftraggeber -> kundengruppe
    by rechnung.waehrung
    where rechnungsposition.rechnung -> art not in "IC"
    where rechnungsposition.gesperrt in false
    unit rechnung.waehrung
  }
  measure kunden "Kunden" {
    from kunde
    aggregation count
    by kunde.kundengruppe -> code
    where kunde.branche in "MB", "AU"
  }
}
`;

describe("field path syntax (spec 1.1)", () => {
  test("a start, then one `->` hop per reference; `where` with `in` or `not in` and values", () => {
    const department = parseOne(
      `department d "D" {
  measure m "M" {
    time rechnung.datum
    by rechnungsposition.rechnung -> auftraggeber -> kundengruppe
    where rechnung.art not in "IC", "GU"
    where rechnungsposition.gesperrt in false
    unit rechnung.waehrung
    unit "EUR"
  }
}`,
      ast.isDepartment,
    );
    const [measure] = department.measures;
    if (measure === undefined) throw new Error("no measure");
    const texts = (path: ast.FieldPath) => [
      path.start.$refText,
      ...path.hops.map((hop) => hop.target.$refText),
    ];
    const [time] = statements(measure, ast.isTimeStatement);
    const [by] = statements(measure, ast.isByStatement);
    const [notIn, isIn] = statements(measure, ast.isWhereStatement);
    const [unitPath, unitLiteral] = statements(measure, ast.isUnitStatement);
    expect(time && texts(time.path)).toEqual(["rechnung.datum"]);
    expect(by && texts(by.path)).toEqual([
      "rechnungsposition.rechnung",
      "auftraggeber",
      "kundengruppe",
    ]);
    expect([notIn?.negated, notIn?.values]).toEqual([true, ["IC", "GU"]]);
    // A value is a string, or an identifier for its text (`true`, `false` of a boolean field).
    expect([isIn?.negated, isIn?.values]).toEqual([false, ["false"]]);
    expect(unitPath?.path && texts(unitPath.path)).toEqual(["rechnung.waehrung"]);
    expect(unitLiteral?.value).toBe("EUR");
  });
});

describe("field paths in the model (spec 1.1)", () => {
  let built: Built;
  beforeAll(async () => {
    built = await build({ [DATA]: CATALOG, [CONTROLLING]: KENNZAHLEN });
  });

  test("the workspace links without findings", () => {
    expect(built.workspace.diagnostics).toEqual([]);
  });

  test("each hop resolves among the fields of the object the segment before references", () => {
    expect(elementOf(built, "measure:nettoumsatz", "measure")).toMatchObject({
      // The header segment names no field: `rechnungsposition.rechnung -> datum` is `rechnung.datum`.
      time: ["field:rechnung.datum"],
      by: [
        ["field:rechnung.auftraggeber", "field:kunde.kundengruppe"],
        ["field:rechnung.waehrung"],
      ],
      where: [
        { path: ["field:rechnung.art"], operator: "notIn", values: ["IC"] },
        { path: ["field:rechnungsposition.gesperrt"], operator: "in", values: ["false"] },
      ],
      unitPath: ["field:rechnung.waehrung"],
    });
    expect(elementOf(built, "measure:nettoumsatz", "measure")).not.toHaveProperty("unit");
    expect(elementOf(built, "measure:kunden", "measure")).toMatchObject({
      by: [["field:kunde.kundengruppe", "field:kundengruppe.code"]],
      where: [{ path: ["field:kunde.branche"], operator: "in", values: ["MB", "AU"] }],
    });
  });

  test("navigation works per segment: the header, the line before it, every hop", () => {
    const text = built.workspace.files.find(({ file }) => file === CONTROLLING)?.ast.$cstNode
      ?.text as string;
    const keyAt = (needle: string, offset = 0) => {
      const line = text.split("\n").findIndex((candidate) => candidate.includes(needle));
      const character = (text.split("\n")[line] as string).indexOf(needle) + offset;
      const found = renameTargetAt(built.workspace, CONTROLLING, { line, character });
      return isRenameFailure(found) ? found.reason : found.key;
    };
    expect(keyAt("by rechnungsposition.rechnung", 3)).toBe("data:rechnungsposition");
    expect(keyAt("rechnung -> auftraggeber")).toBe("data:rechnung");
    expect(keyAt("auftraggeber -> kundengruppe")).toBe("field:rechnung.auftraggeber");
    expect(keyAt("kundengruppe\n".trim(), 0)).toBe("field:kunde.kundengruppe");
    expect(keyAt("-> code", 3)).toBe("field:kundengruppe.code");
  });
});

describe("field path checks", () => {
  let workspace: LinkedWorkspace;
  beforeAll(async () => {
    workspace = await link({
      [DATA]: CATALOG,
      [CONTROLLING]: `department controlling "Controlling" {
  measure falsch "Falsch" {
    from rechnungsposition.nettowert
    by rechnung.auftraggeber -> datum
    by rechnung.datum -> tag
    by rechnung.fehlt -> branche -> code
    time rechnungsposition.rechnung
  }
}
`,
    });
  });

  test("a hop that names a field of another object is C4V-REF-001", () => {
    expect(only(workspace, "C4V-REF-001")).toEqual([
      {
        code: "C4V-REF-001",
        params: { reference: "datum" },
        at: `${CONTROLLING}:3:32`,
        target: "measure:falsch",
      },
      // After a field that references nothing, no hop resolves.
      {
        code: "C4V-REF-001",
        params: { reference: "tag" },
        at: `${CONTROLLING}:4:25`,
        target: "measure:falsch",
      },
      // After a segment that names nothing, only that segment is reported. Its prefix names the
      // object, as in `from`.
      {
        code: "C4V-REF-001",
        params: {
          reference: "rechnung.fehlt",
          suggestion: "rechnung.art",
          prefix: "data:rechnung",
        },
        at: `${CONTROLLING}:5:7`,
        target: "measure:falsch",
      },
    ]);
  });

  test("a line's header without a hop is C4V-REF-002: a path ends at a field", () => {
    expect(only(workspace, "C4V-REF-002")).toEqual([
      {
        code: "C4V-REF-002",
        params: {
          reference: "rechnungsposition.rechnung",
          kind: "transactionData",
          keyword: "time",
          expected: ["field"],
          named: "data:rechnung",
        },
        at: `${CONTROLLING}:6:9`,
        target: "measure:falsch",
      },
    ]);
  });

  test("unresolved segments stay keys no element has; a header alone builds no path", () => {
    const measure = buildPartialModels(workspace)
      .flatMap((partial) => partial.elements)
      .find((element) => element.key === "measure:falsch");
    expect(measure).toMatchObject({
      by: [
        ["field:rechnung.auftraggeber", "field:datum"],
        ["field:rechnung.datum", "field:tag"],
        ["field:rechnung.fehlt", "field:branche", "field:code"],
      ],
    });
    expect(measure).not.toHaveProperty("time");
  });

  test("a field of the line with the header's id comes first: the header is no longer reached", async () => {
    const shadowed = await link({
      [DATA]: `${CATALOG}transactionData lieferposition "Lieferposition" {
  partOf rechnung
  field rechnung "Rechnungsbezug" { type text }
}
`,
      [CONTROLLING]: `department controlling "Controlling" {
  measure m "M" {
    from lieferposition.rechnung
    time lieferposition.rechnung -> datum
  }
}
`,
    });
    expect(only(shadowed, "C4V-REF-001").map((d) => (d as { params: unknown }).params)).toEqual([
      { reference: "datum" },
    ]);
  });
});

describe("rename per hop (invariant 3)", () => {
  const files = { [DATA]: CATALOG, [CONTROLLING]: KENNZAHLEN };
  let linked: LinkedWorkspace;
  beforeAll(async () => {
    linked = await link(files);
  });

  const rename = (key: Parameters<typeof renameDeclaration>[1], id: string) =>
    roundTrip(
      files,
      async (before) => {
        const edit = await renameDeclaration(before, key, id);
        if (isRenameFailure(edit)) throw new Error(edit.reason);
        return edit;
      },
      { idempotent: false, linked },
    );

  test("a field in the middle of a path: every hop that names it", async () => {
    const { files: after, edit } = await rename("field:kunde.kundengruppe", "gruppe");
    expect(after[CONTROLLING]).toContain(
      "    by rechnungsposition.rechnung -> auftraggeber -> gruppe\n",
    );
    expect(after[CONTROLLING]).toContain("    by kunde.gruppe -> code\n");
    expect(edit.renamedKeys).toEqual({ "field:kunde.kundengruppe": "field:kunde.gruppe" });
  });

  test("the first hop's field and the start field", async () => {
    const hop = await rename("field:rechnung.auftraggeber", "kaeufer");
    expect(hop.files[CONTROLLING]).toContain(
      "    by rechnungsposition.rechnung -> kaeufer -> kundengruppe\n",
    );
    const start = await rename("field:rechnung.waehrung", "currency");
    expect(start.files[CONTROLLING]).toContain("    by rechnung.currency\n");
    expect(start.files[CONTROLLING]).toContain("    unit rechnung.currency\n");
    expect(start.files[DATA]).toContain("unit currency }");
  });

  test("the objects: a line's header segment and the line before it, an object of a start", async () => {
    const header = await rename("data:rechnung", "faktura");
    expect(header.files[CONTROLLING]).toContain("    time rechnungsposition.faktura -> datum\n");
    expect(header.files[CONTROLLING]).toContain("    by faktura.waehrung\n");
    expect(header.files[CONTROLLING]).toContain(
      '    where rechnungsposition.faktura -> art not in "IC"\n',
    );
    const line = await rename("data:rechnungsposition", "position");
    expect(line.files[CONTROLLING]).toContain("    time position.rechnung -> datum\n");
    expect(line.files[CONTROLLING]).toContain("    where position.gesperrt in false\n");
    // An object only a hop passes through: its fields' keys follow, no text changes there.
    const passed = await rename("data:kunde", "debitor");
    expect(passed.files[CONTROLLING]).toContain("    by debitor.kundengruppe -> code\n");
    expect(passed.files[CONTROLLING]).toContain(
      "    by rechnungsposition.rechnung -> auftraggeber -> kundengruppe\n",
    );
    expect(passed.edit.renamedKeys).toMatchObject({
      "field:kunde.kundengruppe": "field:debitor.kundengruppe",
    });
  });
});

describe("a `unit` path and the edit API", () => {
  test("setMeasureField writes a literal unit in a path's place", async () => {
    const files = { [DATA]: CATALOG, [CONTROLLING]: KENNZAHLEN };
    const { files: after } = await roundTrip(
      files,
      planned({ op: "setMeasureField", measure: "measure:nettoumsatz", unit: "EUR" }),
    );
    expect(after[CONTROLLING]).toContain('    unit "EUR"\n');
    expect(after[CONTROLLING]).not.toContain("unit rechnung.waehrung");
  });
});

describe("a hostile path", () => {
  test("thousands of hops link one after the other, without recursion or a search per hop", async () => {
    const hops = " -> zentrale".repeat(3000);
    const workspace = await link({
      [DATA]: `system erp "ERP" {}
masterData stelle "Stelle" {
  leading erp
  field zentrale "Zentrale" { references stelle }
  field name "Name" { type code  value "A" }
}
`,
      [CONTROLLING]: `department controlling "Controlling" {
  measure stellen "Stellen" {
    from stelle
    aggregation count
    by stelle.zentrale${hops} -> name
  }
}
`,
    });
    expect(workspace.diagnostics).toEqual([]);
    const measure = buildPartialModels(workspace)
      .flatMap((partial) => partial.elements)
      .find((element) => element.key === "measure:stellen");
    const [path] = (measure as { by: readonly (readonly string[])[] }).by;
    expect(path).toHaveLength(3002);
    expect(path?.at(-1)).toBe("field:stelle.name");
  });
});
