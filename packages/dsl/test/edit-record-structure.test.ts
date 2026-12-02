import type { SetGrain, SetPartOf, SetSnapshot, TransactionData } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { type LinkedWorkspace, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { DATA, FILES, modelOf, planned, VERTRIEB } from "./field-edit-helpers.js";
import { link } from "./link-helpers.js";

// `setGrain`, `setPartOf` and `setSnapshot`: the record structure of transaction data,
// set, replaced and removed through the round-trip harness (each idempotent).

const grain = (data: SetGrain["data"], value: string | null): SetGrain => ({
  op: "setGrain",
  data,
  grain: value,
});
const partOf = (data: SetPartOf["data"], header: SetPartOf["partOf"]): SetPartOf => ({
  op: "setPartOf",
  data,
  partOf: header,
});
const snapshot = (data: SetSnapshot["data"], kind: SetSnapshot["snapshot"]): SetSnapshot => ({
  op: "setSnapshot",
  data,
  snapshot: kind,
});

function dataOf(linked: LinkedWorkspace, key: `data:${string}`): TransactionData {
  const element = modelOf(linked).elements[key];
  if (element?.kind !== "transactionData") throw new Error(`no transaction data ${key}`);
  return element;
}

describe("the record structure of transaction data", () => {
  // The fixture is linked once for these cases.
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });

  test("setGrain inserts the label before the fields, replaces it and removes it", async () => {
    const set = await roundTrip(FILES, planned(grain("data:rechnung", "Eine Rechnung")), {
      linked: before,
    });
    expect(set.files[DATA]).toContain(
      ["  origin erp", '  grain "Eine Rechnung"', '  field nummer "Rechnungsnummer" { key }'].join(
        "\n",
      ),
    );
    expect(dataOf(set.linked, "data:rechnung").grain).toBe("Eine Rechnung");
    const replaced = await roundTrip(set.files, planned(grain("data:rechnung", "Eine Zeile")));
    expect(replaced.files[DATA]).toContain('  grain "Eine Zeile"\n');
    const removed = await roundTrip(replaced.files, planned(grain("data:rechnung", null)));
    expect(removed.files[DATA]).toBe(FILES[DATA]);
    // A brace-less declaration gets a block.
    const brace = await roundTrip(FILES, planned(grain("data:lagerbestand", "Je Monatsende")), {
      linked: before,
    });
    expect(brace.files[DATA]).toContain(
      'transactionData lagerbestand "Lagerbestand" {\n  grain "Je Monatsende"\n}\n',
    );
  });

  test("setPartOf names a header after the origin and removes it; a local line takes a catalog header", async () => {
    const set = await roundTrip(FILES, planned(partOf("data:gutschrift", "data:rechnung")), {
      linked: before,
    });
    expect(set.files[DATA]).toContain(
      ["  origin erp // aus der Faktura", "  partOf rechnung", "}"].join("\n"),
    );
    expect(dataOf(set.linked, "data:gutschrift").partOf).toBe("data:rechnung");
    const removed = await roundTrip(FILES, planned(partOf("data:rechnungsposition", null)), {
      linked: before,
    });
    expect(removed.files[DATA]).toContain(
      ['transactionData rechnungsposition "Rechnungsposition" {', "  origin erp", "  field"].join(
        "\n",
      ),
    );
    const local = await roundTrip(FILES, planned(partOf("data:vertrieb.besuch", "data:rechnung")), {
      linked: before,
    });
    expect(local.files[VERTRIEB]).toContain(
      ['  local transactionData besuch "Besuchsbericht" {', "    partOf rechnung"].join("\n"),
    );
  });

  test("setSnapshot marks a periodic snapshot and removes it", async () => {
    const set = await roundTrip(FILES, planned(snapshot("data:rechnung", "periodic")), {
      linked: before,
    });
    expect(set.files[DATA]).toContain("  origin erp\n  snapshot periodic\n  field nummer");
    expect(dataOf(set.linked, "data:rechnung").snapshot).toBe("periodic");
    const removed = await roundTrip(set.files, planned(snapshot("data:rechnung", null)));
    expect(removed.files[DATA]).toBe(FILES[DATA]);
  });

  test("refuses what is no transaction data, a header of another kind or itself, a local header in the catalog", () => {
    expect(planOperation(before, grain("data:kunde", "x"))).toEqual({
      reason: "wrong_kind",
      params: { element: "data:kunde" },
    });
    expect(planOperation(before, snapshot("data:fehlt", "periodic"))).toEqual({
      reason: "not_found",
      params: { element: "data:fehlt" },
    });
    expect(planOperation(before, snapshot("data:rechnung", "accumulating" as "periodic"))).toEqual({
      reason: "wrong_kind",
      params: { snapshot: "accumulating" },
    });
    expect(planOperation(before, partOf("data:rechnung", "data:rechnung"))).toEqual({
      reason: "wrong_kind",
      params: { element: "data:rechnung" },
    });
    expect(planOperation(before, partOf("data:gutschrift", "data:kunde"))).toEqual({
      reason: "wrong_kind",
      params: { element: "data:kunde" },
    });
    expect(planOperation(before, partOf("data:gutschrift", "data:vertrieb.besuch"))).toEqual({
      reason: "depends_on_local",
      params: { element: "data:gutschrift", local: "data:vertrieb.besuch" },
    });
  });
});
