import { type ElementKey, merge, runRules, SNAPSHOT_KINDS } from "@c4visual/model";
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

// Transaction structure (spec §8, spec 1.1): `grain` (the label), `partOf` (the header, its
// own statement type, transactionData only) and `snapshot periodic` (a closed value set). A line's
// fields reach its header's (the `record` scope level), never the other way.

const SYSTEMS = "catalog/systems.c4v";
const HEADERS = "catalog/headers.c4v";
const LINES = "catalog/lines.c4v";

const SYSTEMS_TEXT = `system erp "ERP" {}\nsystem wms "WMS" {}\n`;

// The header in its own file, so a line reaches a field of another document.
const HEADERS_TEXT = `transactionData auftrag "Kundenauftrag" {
  origin erp
  grain "Ein Kundenauftrag"
  field nummer "Auftragsnummer" { key }
  field waehrung "Währung" { type code }
  field einheit "Mengeneinheit" { type code }
}
`;

const LINES_TEXT = `transactionData position "Auftragsposition" {
  origin erp
  partOf auftrag
  grain "Eine Zeile je Auftragsposition"
  field position "Position" { key }
  field wert "Nettowert" {
    type amount
    unit waehrung
  }
  field menge "Menge" {
    type quantity
    unit einheit
  }
  field einheit "Verkaufseinheit" { type code }
}

transactionData einteilung "Einteilung" {
  partOf position
  field nummer "Einteilungsnummer" { key }
  field wert "Wert" { unit waehrung }
}

transactionData lagerbestand "Lagerbestand" {
  origin wms
  snapshot periodic
  grain "Bestand je Material und Monatsende"
  field stichtag "Stichtag" { key  type date }
}
`;

let built: Built;
beforeAll(async () => {
  built = await build({ [SYSTEMS]: SYSTEMS_TEXT, [HEADERS]: HEADERS_TEXT, [LINES]: LINES_TEXT });
});

describe("transaction structure in the model (spec 1.1)", () => {
  test("the workspace links without a finding", () => {
    expect(built.workspace.diagnostics).toEqual([]);
  });

  test("`grain`, `partOf` and `snapshot` compile; absent scalars are omitted", () => {
    expect(elementOf(built, "data:auftrag", "transactionData")).toMatchObject({
      grain: "Ein Kundenauftrag",
    });
    const header = elementOf(built, "data:auftrag", "transactionData");
    expect(header).not.toHaveProperty("partOf");
    expect(header).not.toHaveProperty("snapshot");
    expect(elementOf(built, "data:position", "transactionData")).toMatchObject({
      partOf: "data:auftrag",
      grain: "Eine Zeile je Auftragsposition",
    });
    expect(elementOf(built, "data:einteilung", "transactionData").partOf).toBe("data:position");
    expect(elementOf(built, "data:lagerbestand", "transactionData")).toMatchObject({
      snapshot: "periodic",
      grain: "Bestand je Material und Monatsende",
    });
    expect(SNAPSHOT_KINDS).toEqual(["periodic"]);
  });

  test("a line's `unit` names a field of its header, also in another file", () => {
    expect(elementOf(built, "field:position.wert", "field").unitField).toBe(
      "field:auftrag.waehrung",
    );
    // The header's header: the record level follows the whole chain.
    expect(elementOf(built, "field:einteilung.wert", "field").unitField).toBe(
      "field:auftrag.waehrung",
    );
  });

  test("the line's own field wins over the header's of the same id", () => {
    expect(elementOf(built, "field:position.menge", "field").unitField).toBe(
      "field:position.einheit",
    );
  });

  test("the statements are nodes of the transaction data", () => {
    const position = fileOf(built.workspace, LINES).ast.declarations.find(
      (declaration): declaration is ast.TransactionData =>
        ast.isTransactionData(declaration) && declaration.name === "position",
    );
    expect(position?.statements.map((statement) => statement.$type)).toEqual([
      "OriginStatement",
      "HeaderStatement",
      "GrainStatement",
    ]);
  });
});

describe("transaction structure checks", () => {
  test("a header never reaches its lines' fields: C4V-REF-001", async () => {
    const workspace = await link({
      [HEADERS]: `transactionData kopf "Kopf" {\n  field wert "Wert" { unit waehrung }\n}\n`,
      [LINES]: `transactionData zeile "Zeile" {\n  partOf kopf\n  field waehrung "Währung"\n}\n`,
    });
    expect(summary(workspace.diagnostics)).toEqual([
      {
        code: "C4V-REF-001",
        params: { reference: "waehrung" },
        at: `${HEADERS}:1:27`,
        target: "field:kopf.wert",
      },
    ]);
  });

  test("`partOf` a masterData is C4V-REF-002; an unknown header C4V-REF-001", async () => {
    const workspace = await link({
      [SYSTEMS]: SYSTEMS_TEXT,
      [HEADERS]: `masterData kunde "Kunde" { leading erp }
transactionData a "A" { partOf kunde }
transactionData b "B" { partOf auftrg }
transactionData auftrag "Auftrag"
`,
    });
    expect(workspace.diagnostics.map(({ code, params, target }) => [code, params, target])).toEqual(
      [
        [
          "C4V-REF-002",
          {
            reference: "kunde",
            kind: "masterData",
            keyword: "partOf",
            expected: ["transactionData"],
            named: "data:kunde",
          },
          "data:a",
        ],
        ["C4V-REF-001", { reference: "auftrg", suggestion: "auftrag" }, "data:b"],
      ],
    );
    // A field of the wrong-kind header is not in the record.
    const fields = await link({
      [SYSTEMS]: SYSTEMS_TEXT,
      [HEADERS]: `masterData kunde "Kunde" {
  leading erp
  field waehrung "Währung"
}
transactionData a "A" {
  partOf kunde
  field wert "Wert" { unit waehrung }
}
`,
    });
    expect(fields.diagnostics.map(({ code }) => code)).toEqual(["C4V-REF-002", "C4V-REF-001"]);
  });

  test("an unknown `snapshot` value is C4V-VAL-001; the value is dropped", async () => {
    const workspace = await link({ [HEADERS]: `transactionData t "T" { snapshot periodc }\n` });
    expect(only(workspace, "C4V-VAL-001")).toEqual([
      {
        code: "C4V-VAL-001",
        params: {
          value: "periodc",
          keyword: "snapshot",
          expected: ["periodic"],
          suggestion: "periodic",
        },
        at: `${HEADERS}:0:33`,
        target: "data:t",
      },
    ]);
    const elements = buildPartialModels(workspace).flatMap((partial) => partial.elements);
    expect(elements.find((element) => element.key === "data:t")).not.toHaveProperty("snapshot");
  });

  test("a `partOf` cycle links, resolves no field around it and is C4V-MD-007", async () => {
    const workspace = await link({
      [HEADERS]: `transactionData a "A" {
  partOf b
  field nummer "Nummer" { key }
  field wert "Wert" { unit waehrung }
}
transactionData b "B" {
  partOf a
  field position "Position" { key }
}
transactionData c "C" {
  partOf c
  field nummer "Nummer" { key }
}
`,
    });
    // `waehrung` is in no record of the cycle: one REF-001, never a hang.
    expect(workspace.diagnostics.map(({ code }) => code)).toEqual(["C4V-REF-001"]);
    const { model } = merge(buildPartialModels(workspace));
    expect(
      runRules(model)
        .filter((d) => d.code === "C4V-MD-007")
        .map((d) => [d.target, d.params]),
    ).toEqual([
      ["data:a", { cycle: ["data:a", "data:b", "data:a"] }],
      ["data:b", { cycle: ["data:b", "data:a", "data:b"] }],
      ["data:c", { cycle: ["data:c", "data:c"] }],
    ]);
  });

  test("C4V-MD-008 fires on transaction data with fields but no key field of its own", async () => {
    const workspace = await link({
      [HEADERS]: `transactionData kopf "Kopf" {
  field nummer "Nummer" { key }
}
transactionData zeile "Zeile" {
  partOf kopf
  field menge "Menge" { type quantity }
}
transactionData leer "Leer" { grain "Ohne Felder" }
`,
    });
    const { model } = merge(buildPartialModels(workspace));
    expect(
      runRules(model)
        .filter((d) => d.code === "C4V-MD-008")
        .map((d) => [d.target, d.params]),
    ).toEqual([["data:zeile", { data: "data:zeile" }]]);
  });

  test("a long `partOf` chain resolves a unit from its top, without recursion", async () => {
    const length = 300;
    const declarations = Array.from({ length }, (_, index) =>
      index === 0
        ? `transactionData t0 "T0" { field waehrung "Währung" }`
        : `transactionData t${index} "T${index}" { partOf t${index - 1} }`,
    );
    const bottom = `transactionData unten "Unten" {
  partOf t${length - 1}
  field wert "Wert" { unit waehrung }
}`;
    const chain = await build({ [HEADERS]: [...declarations, bottom].join("\n") });
    expect(chain.workspace.diagnostics).toEqual([]);
    expect(elementOf(chain, "field:unten.wert", "field").unitField).toBe("field:t0.waehrung");
  });

  test("an unfinished structure statement is a syntax error, never a throw", async () => {
    for (const text of [
      `transactionData t "T" { grain }`,
      `transactionData t "T" { partOf }`,
      `transactionData t "T" { snapshot }`,
      `transactionData t "T" { grain "A" "B" }`,
      `transactionData t "T" { partOf`,
    ]) {
      const workspace = await link({ [HEADERS]: text });
      expect(
        workspace.diagnostics.map((d) => d.code),
        text,
      ).toContain("C4V-SYN-001");
      expect(() => buildPartialModels(workspace)).not.toThrow();
    }
  });

  test("`grain`, `partOf` and `snapshot` are statements of transaction data only", async () => {
    const workspace = await link({
      [HEADERS]: `masterData m "M" { grain "Ein Stammsatz" }`,
    });
    expect(workspace.diagnostics.map((d) => d.code)).toContain("C4V-SYN-001");
  });

  test("the soft keywords stay identifiers", async () => {
    const workspace = await link({
      [SYSTEMS]: SYSTEMS_TEXT,
      [HEADERS]: `transactionData grain "Grain" {
  field snapshot "Snapshot" { key }
  field periodic "Periodic" { unit snapshot }
}
transactionData snapshot "Snapshot" { partOf grain }
`,
    });
    expect(workspace.diagnostics).toEqual([]);
  });
});

describe("transaction structure in edits", () => {
  test("`referenceText` writes a header's field from a line by its id", () => {
    const position = fileOf(built.workspace, LINES).ast.declarations.find(
      (declaration): declaration is ast.TransactionData =>
        ast.isTransactionData(declaration) && declaration.name === "position",
    );
    const wert = position?.fields.find((field) => field.name === "wert");
    if (wert === undefined) throw new Error("no field wert");
    expect(referenceText(built.workspace, { node: wert }, "field:auftrag.waehrung")).toBe(
      "waehrung",
    );
  });

  const renamed = async (linked: LinkedWorkspace, key: ElementKey, id: string) => {
    const result = await renameDeclaration(linked, key, id);
    if (isRenameFailure(result)) throw new Error(`refused: ${JSON.stringify(result)}`);
    return result;
  };

  test("renaming a header's field rewrites its lines' `unit`; renaming the header `partOf`", async () => {
    const files = { [SYSTEMS]: SYSTEMS_TEXT, [HEADERS]: HEADERS_TEXT, [LINES]: LINES_TEXT };
    const linked = await linkWorkspace(Object.entries(files));
    const unit = await roundTrip(
      files,
      (workspace) => renamed(workspace, "field:auftrag.waehrung", "devise"),
      { idempotent: false, linked },
    );
    expect(unit.files[HEADERS]).toContain('field devise "Währung"');
    expect(unit.files[LINES]).toContain("    unit devise\n");
    expect(unit.files[LINES]).toContain('field wert "Wert" { unit devise }');
    const header = await roundTrip(
      files,
      (workspace) => renamed(workspace, "data:auftrag", "order"),
      { idempotent: false, linked },
    );
    expect(header.files[LINES]).toContain("  partOf order\n");
  });
});
