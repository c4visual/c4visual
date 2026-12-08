import {
  type AddTransactionData,
  type EditOperation,
  type ElementKey,
  merge,
  type SetOrigin,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModels,
  isEditFailure,
  type LinkedWorkspace,
  planOperation,
  type WorkspaceEdit,
} from "../src/index.js";
import { type RoundTrip, roundTrip } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

// `addTransactionData` and `setOrigin` (ADR-0032 update 2026-11-14): the Stammdaten sheet's
// transaction data rows and their origin system, through the round-trip harness. `setOrigin` and
// the transaction data's `name` (`setElementField`) are idempotent, `addTransactionData` is not.

const SYSTEMS = "catalog/systems.c4v";
const DATA = "catalog/masterdata.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: [
    'system erp "ERP" {',
    '  module sd "Vertrieb"',
    "}",
    'system mes "MES" {}',
    'system crm "CRM" {}',
    "",
  ].join("\n"),
  [DATA]: [
    "// Bewegungsdaten der IT.",
    'masterData material "Material" {',
    "  leading erp",
    "}",
    "",
    'transactionData auftrag "Auftrag" {',
    "  origin erp // aus dem Vertrieb",
    "}",
    "",
    'transactionData rueckmeldung "Rückmeldung" {',
    '  description "Aus der Fertigung"',
    "}",
    "",
    'transactionData lieferschein "Lieferschein"',
    "",
    'transactionData rechnung "Rechnung" { description "Ausgang" }',
    "",
  ].join("\n"),
  [EINKAUF]: [
    'department einkauf "Einkauf" {',
    '  local system tabelle "Tabelle.xlsx" {}',
    "}",
    "",
  ].join("\n"),
};

async function edit(
  operation: EditOperation,
  linked: LinkedWorkspace,
  idempotent: boolean,
): Promise<RoundTrip> {
  return roundTrip(FILES, (workspace) => planned(workspace, operation), { idempotent, linked });
}

function planned(linked: LinkedWorkspace, operation: EditOperation): WorkspaceEdit {
  const result = planOperation(linked, operation);
  if (isEditFailure(result)) {
    throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
  }
  return result;
}

/** The compiled element, without its provenance. */
function elementOf(linked: LinkedWorkspace, key: ElementKey): Record<string, unknown> {
  const element = merge(buildPartialModels(linked)).model.elements[key];
  if (element === undefined) throw new Error(`no element ${key}`);
  return element as unknown as Record<string, unknown>;
}

const add = (fields: Partial<AddTransactionData> = {}): AddTransactionData => ({
  op: "addTransactionData",
  name: "Kundenauftrag",
  ...fields,
});

const setOrigin = (data: SetOrigin["data"], origin: SetOrigin["origin"]): SetOrigin => ({
  op: "setOrigin",
  data,
  origin,
});

describe("addTransactionData", () => {
  // The fixture is linked once for these cases.
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  test("adds the object with its origin to the Stammdaten file, after its id neighbour", async () => {
    const result = await edit(add({ origin: "element:erp.sd" }), before, false);
    // After `auftrag`, the greatest smaller transactionData id; nothing else moves.
    const rueckmeldung = 'transactionData rueckmeldung "Rückmeldung" {';
    expect(result.files[DATA]).toBe(
      FILES[DATA]?.replace(
        rueckmeldung,
        [
          'transactionData kundenauftrag "Kundenauftrag" {',
          "  origin erp.sd",
          "}",
          "",
          rueckmeldung,
        ].join("\n"),
      ),
    );
    expect(result.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([[DATA, 1]]);
    expect(elementOf(result.linked, "data:kundenauftrag")).toMatchObject({
      kind: "transactionData",
      name: "Kundenauftrag",
      origin: "element:erp.sd",
      provenance: { file: DATA },
    });
    expect(result.linked.diagnostics).toEqual([]);
  });

  test("without an origin it is {}; the id comes from the name and skips taken ids", async () => {
    const empty = await edit(add({ name: "Wareneingang" }), before, false);
    // After `rueckmeldung`, the greatest smaller id, in the middle of the file.
    expect(empty.files[DATA]).toContain(
      '}\n\ntransactionData wareneingang "Wareneingang" {}\n\ntransactionData lieferschein',
    );
    const taken = await edit(add({ name: "Auftrag" }), before, false);
    expect(taken.files[DATA]).toContain(
      '}\n\ntransactionData auftrag_2 "Auftrag" {}\n\ntransactionData rueckmeldung',
    );
  });

  test("is placed among the transactionData declarations only; a file without one gets it at its end", async () => {
    // No smaller transactionData id: before `auftrag`, the smallest one, below the masterData.
    const first = await edit(add({ id: "abruf" }), before, false);
    expect(first.files[DATA]).toBe(
      FILES[DATA]?.replace(
        'transactionData auftrag "Auftrag" {',
        'transactionData abruf "Kundenauftrag" {}\n\ntransactionData auftrag "Auftrag" {',
      ),
    );
    expect(first.edit.files.map(({ file, edits }) => [file, edits.length])).toEqual([[DATA, 1]]);
    // `material` (masterData) is a smaller id and no neighbour: `mahnung` follows `lieferschein`.
    const middle = await edit(add({ id: "mahnung" }), before, false);
    expect(middle.files[DATA]).toContain(
      'transactionData lieferschein "Lieferschein"\n\ntransactionData mahnung "Kundenauftrag" {}\n\ntransactionData rechnung',
    );

    // Only master data in the file: the object is appended.
    const master = 'masterData material "Material" {\n  leading erp\n}\n';
    const files = { ...FILES, [DATA]: master };
    const appended = await roundTrip(files, (workspace) => planned(workspace, add()), {
      idempotent: false,
    });
    expect(appended.files[DATA]).toBe(
      `${master}\ntransactionData kundenauftrag "Kundenauftrag" {}\n`,
    );
  });

  test("refuses a taken id, an origin that is no system or module, and a local origin", () => {
    expect(planOperation(before, add({ id: "material" }))).toMatchObject({
      reason: "id_taken",
      params: { id: "material", element: "data:material" },
    });
    // A department id is taken for a data object (C4V-ID-003).
    expect(planOperation(before, add({ id: "einkauf" }))).toMatchObject({
      reason: "id_taken",
      params: { id: "einkauf", element: "org:einkauf" },
    });
    expect(planOperation(before, add({ origin: "element:unbekannt" }))).toMatchObject({
      reason: "not_found",
    });
    expect(planOperation(before, add({ id: "x", origin: "element:einkauf.tabelle" }))).toEqual({
      reason: "depends_on_local",
      params: { element: "data:x", local: "element:einkauf.tabelle" },
    });
  });
});

describe("setOrigin", () => {
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  test("replaces the first origin; the trailing comment stays", async () => {
    const result = await edit(setOrigin("data:auftrag", "element:crm"), before, true);
    expect(result.files[DATA]).toContain("  origin crm // aus dem Vertrieb\n");
    expect(elementOf(result.linked, "data:auftrag")).toMatchObject({ origin: "element:crm" });
  });

  test("inserts the origin after the description, else first; a brace-less one gets a block", async () => {
    const described = await edit(setOrigin("data:rueckmeldung", "element:mes"), before, true);
    expect(described.files[DATA]).toContain(
      [
        'transactionData rueckmeldung "Rückmeldung" {',
        '  description "Aus der Fertigung"',
        "  origin mes",
        "}",
      ].join("\n"),
    );
    const bare = await edit(setOrigin("data:lieferschein", "element:erp"), before, true);
    expect(elementOf(bare.linked, "data:lieferschein")).toMatchObject({ origin: "element:erp" });
    expect(bare.files[DATA]).toMatch(
      /transactionData lieferschein "Lieferschein" \{\s+origin erp\s+\}/,
    );
    const oneLine = await edit(setOrigin("data:rechnung", "element:erp"), before, true);
    expect(elementOf(oneLine.linked, "data:rechnung")).toMatchObject({
      origin: "element:erp",
      description: "Ausgang",
    });
  });

  test("the same origin plans no edit", () => {
    const result = planOperation(before, setOrigin("data:auftrag", "element:erp"));
    expect(isEditFailure(result)).toBe(false);
    expect((result as WorkspaceEdit).files.flatMap(({ edits }) => edits)).toEqual([]);
  });

  test("refuses master data, an unknown object and a local origin", () => {
    expect(planOperation(before, setOrigin("data:material", "element:erp"))).toEqual({
      reason: "wrong_kind",
      params: { element: "data:material" },
    });
    expect(planOperation(before, setOrigin("data:unbekannt", "element:erp"))).toEqual({
      reason: "not_found",
      params: { element: "data:unbekannt" },
    });
    expect(planOperation(before, setOrigin("data:auftrag", "element:einkauf.tabelle"))).toEqual({
      reason: "depends_on_local",
      params: { element: "data:auftrag", local: "element:einkauf.tabelle" },
    });
  });
});

describe("setElementField name on transaction data", () => {
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  test("renames the display name, never the id; other fields stay refused", async () => {
    const result = await edit(
      { op: "setElementField", element: "data:auftrag", name: "Kundenauftrag" },
      before,
      true,
    );
    expect(result.files[DATA]).toContain('transactionData auftrag "Kundenauftrag" {');
    expect(
      planOperation(before, { op: "setElementField", element: "data:auftrag", key: "Nr" }),
    ).toEqual({ reason: "wrong_kind", params: { element: "data:auftrag" } });
  });
});
