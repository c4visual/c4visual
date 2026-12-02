// The Datenhoheitsmatrix at company size: a text filter for the rows, only the systems
// that lead, and the columns by their leading count (count, then key).
import {
  deriveMasterDataMatrix,
  filterMasterDataMatrix,
  leadingCounts,
  type ViewMatrix,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { group, masterData, model, module, system } from "./builders";

/**
 * The ERP leads two rows (one through its module), the CRM and the PLM one each, MES and shop
 * none: by key the columns are crm, erp, mes, plm, shop.
 */
function matrix(): ViewMatrix {
  const built = model(
    system("crm"),
    system("erp"),
    module("erp.einkauf"),
    system("mes"),
    system("plm"),
    system("shop"),
    masterData("kunde", { name: "Kundenstamm", leading: "crm", consumers: ["erp", "shop"] }),
    masterData("material", { name: "Materialstamm", consumers: ["mes"] }),
    group("material.konstruktion", { name: "Konstruktionsdaten", leading: "plm" }),
    group("material.einkauf", { name: "Einkaufsdaten", leading: "erp.einkauf" }),
    masterData("lieferant", { name: "Lieferantenstamm", leading: "erp", consumers: ["shop"] }),
  );
  return deriveMasterDataMatrix(built, []);
}

const rows = (shown: ViewMatrix) => shown.rows.map((row) => row.data);

describe("Datenhoheitsmatrix filters", () => {
  test("counts the rows each column leads; a module's lead counts for its system", () => {
    const derived = matrix();
    expect(derived.systems).toEqual([
      "element:crm",
      "element:erp",
      "element:mes",
      "element:plm",
      "element:shop",
    ]);
    expect([...leadingCounts(derived)]).toEqual([
      ["element:crm", 1],
      ["element:erp", 2],
      ["element:mes", 0],
      ["element:plm", 1],
      ["element:shop", 0],
    ]);
  });

  test("orders the columns by leading count, then key, by default; `key` keeps the key order", () => {
    const derived = matrix();
    const byCount = filterMasterDataMatrix(derived, {});
    expect(byCount.systems).toEqual([
      "element:erp",
      "element:crm",
      "element:plm",
      "element:mes",
      "element:shop",
    ]);
    expect(filterMasterDataMatrix(derived, { order: "leading" })).toEqual(byCount);
    // The rows and their cells stay as derived; the derived matrix is not changed.
    expect(byCount.rows).toEqual(derived.rows);
    expect(byCount.refs).toBe(derived.refs);
    expect(derived.systems[0]).toBe("element:crm");
    expect(filterMasterDataMatrix(derived, { order: "key" })).toEqual(derived);
  });

  test("only leading systems drops the columns that lead nothing, and their cells", () => {
    const shown = filterMasterDataMatrix(matrix(), { leadingOnly: true, order: "key" });
    expect(shown.systems).toEqual(["element:crm", "element:erp", "element:plm"]);
    for (const row of shown.rows) {
      for (const cell of row.cells) expect(shown.systems).toContain(cell.system);
    }
    const kunde = shown.rows.find((row) => row.data === "data:kunde");
    expect(kunde?.cells.map((cell) => [cell.system, cell.kind])).toEqual([
      ["element:crm", "leading"],
      ["element:erp", "consumerMissing"],
    ]);
    expect(rows(shown)).toEqual(rows(matrix()));
  });

  test("the text narrows rows by object or group, name or path, every word, any case", () => {
    const derived = matrix();
    const text = (value: string) => rows(filterMasterDataMatrix(derived, { text: value }));
    // An object's name keeps the object row and its groups' rows.
    expect(text("materialstamm")).toEqual([
      "data:material",
      "data:material.einkauf",
      "data:material.konstruktion",
    ]);
    // A group's name keeps that group's row; its object row does not name it.
    expect(text("KONSTRUKTION")).toEqual(["data:material.konstruktion"]);
    expect(text("  material   einkauf ")).toEqual(["data:material.einkauf"]);
    // The DSL path counts too (an Expert's word for it).
    expect(text("lieferant")).toEqual(["data:lieferant"]);
    expect(text("stamm daten")).toEqual(["data:material.einkauf", "data:material.konstruktion"]);
    expect(text("nirgends")).toEqual([]);
    expect(text("   ")).toEqual(rows(derived));
    // Columns do not move while the rows narrow.
    expect(filterMasterDataMatrix(derived, { text: "kunde" }).systems).toEqual(
      filterMasterDataMatrix(derived, {}).systems,
    );
  });

  test("the filters combine", () => {
    const shown = filterMasterDataMatrix(matrix(), { text: "material", leadingOnly: true });
    expect(shown.systems).toEqual(["element:erp", "element:crm", "element:plm"]);
    expect(rows(shown)).toEqual([
      "data:material",
      "data:material.einkauf",
      "data:material.konstruktion",
    ]);
  });
});
