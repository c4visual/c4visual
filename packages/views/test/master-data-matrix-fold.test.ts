// The Datenhoheitsmatrix by object: one row per object, its groups folded into the
// strongest role per system (F, else K, else K~, else K!), expanded on demand, and a text filter
// that matches only a group expands its object.
import {
  deriveMasterDataMatrix,
  filterMasterDataMatrix,
  foldableObjects,
  foldMasterDataMatrix,
  searchExpandedObjects,
  type ViewMatrix,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { group, iface, masterData, model, module, system } from "./builders";

/**
 * Kundenstamm has no groups. Materialstamm: the MES consumes the whole object without an interface
 * (K!), the PLM leads the Konstruktionsdaten, the ERP's module leads the Einkaufsdaten and the ERP
 * consumes the Konstruktionsdaten through an interface (K): so the ERP's cell is F.
 * Lieferantenstamm: the shop reads the Bankdaten by a manual interface (K~) and the Adressdaten
 * without one (K!): its cell is K~.
 */
function matrix(): ViewMatrix {
  const built = model(
    system("crm"),
    system("erp"),
    module("erp.einkauf"),
    system("mes"),
    system("plm"),
    system("shop"),
    masterData("kunde", { name: "Kundenstamm", leading: "crm", consumers: ["erp"] }),
    masterData("material", { name: "Materialstamm", consumers: ["mes"] }),
    group("material.konstruktion", {
      name: "Konstruktionsdaten",
      leading: "plm",
      consumers: ["erp"],
      maintainedBy: ["konstruktion"],
    }),
    group("material.einkauf", {
      name: "Einkaufsdaten",
      leading: "erp.einkauf",
      maintainedBy: ["einkauf"],
    }),
    iface("plm_erp", "plm", "erp", { carries: ["material.konstruktion"] }),
    masterData("lieferant", { name: "Lieferantenstamm" }),
    group("lieferant.bank", { name: "Bankdaten", leading: "erp", consumers: ["shop"] }),
    group("lieferant.adresse", { name: "Adressdaten", leading: "erp", consumers: ["shop"] }),
    iface("erp_shop", "erp", "shop", { carries: ["lieferant.bank"], protocol: "manual" }),
  );
  return deriveMasterDataMatrix(built, []);
}

const kinds = (shown: ViewMatrix, data: string) =>
  Object.fromEntries(
    (shown.rows.find((row) => row.data === data)?.cells ?? []).map((cell) => [
      cell.system,
      cell.kind,
    ]),
  );

describe("the Datenhoheitsmatrix by object", () => {
  test("one row per object; a collapsed object takes the strongest role per system", () => {
    const derived = matrix();
    const folded = foldMasterDataMatrix(derived, new Set());
    expect(folded.systems).toEqual(derived.systems);
    expect(folded.rows.map((row) => [row.data, row.fold])).toEqual([
      ["data:kunde", undefined],
      ["data:lieferant", "collapsed"],
      ["data:material", "collapsed"],
    ]);
    expect(kinds(folded, "data:material")).toEqual({
      "element:erp": "leading",
      "element:mes": "consumerMissing",
      "element:plm": "leading",
    });
    expect(kinds(folded, "data:lieferant")).toEqual({
      "element:erp": "leading",
      "element:shop": "consumerManual",
    });
    const material = folded.rows.find((row) => row.data === "data:material");
    expect(material?.level).toBe("object");
    expect(material?.maintainedBy).toEqual(["org:einkauf", "org:konstruktion"]);
    // The ERP's cell names the module that leads and the ERP that consumes.
    expect(material?.cells.find((cell) => cell.system === "element:erp")).toMatchObject({
      leading: ["element:erp.einkauf"],
      consumers: ["element:erp"],
      interfaces: ["interface:plm_erp"],
    });
    // An object without groups is its derived row, unchanged.
    expect(folded.rows[0]).toBe(derived.rows[0]);
  });

  test("an expanded object shows its own row and its groups as derived", () => {
    const derived = matrix();
    const folded = foldMasterDataMatrix(derived, new Set(["data:material" as const]));
    expect(folded.rows.map((row) => [row.data, row.fold])).toEqual([
      ["data:kunde", undefined],
      ["data:lieferant", "collapsed"],
      ["data:material", "expanded"],
      ["data:material.einkauf", undefined],
      ["data:material.konstruktion", undefined],
    ]);
    // The object's row keeps its object-level consumer; each group its own markers.
    expect(kinds(folded, "data:material")).toEqual({ "element:mes": "consumerMissing" });
    expect(kinds(folded, "data:material.konstruktion")).toEqual({
      "element:erp": "consumer",
      "element:plm": "leading",
    });
    expect(kinds(folded, "data:material.einkauf")).toEqual({ "element:erp": "leading" });
    expect(foldableObjects(derived)).toEqual(["data:lieferant", "data:material"]);
  });

  test("a text that matches a group, not its object, expands the object", () => {
    const derived = matrix();
    const byGroup = filterMasterDataMatrix(derived, { text: "konstruktion" });
    expect(searchExpandedObjects(byGroup)).toEqual(["data:material"]);
    const folded = foldMasterDataMatrix(byGroup, new Set(searchExpandedObjects(byGroup)));
    // The object's heading without cells, then the matching group.
    expect(folded.rows.map((row) => [row.data, row.fold, row.cells.length])).toEqual([
      ["data:material", "expanded", 0],
      ["data:material.konstruktion", undefined, 2],
    ]);
    // Collapsed by hand, it folds only the groups the filter kept.
    expect(kinds(foldMasterDataMatrix(byGroup, new Set()), "data:material")).toEqual({
      "element:erp": "consumer",
      "element:plm": "leading",
    });
    // A text that matches the object expands nothing.
    const byObject = filterMasterDataMatrix(derived, { text: "materialstamm" });
    expect(searchExpandedObjects(byObject)).toEqual([]);
    expect(searchExpandedObjects(filterMasterDataMatrix(derived, {}))).toEqual([]);
  });

  test("findings of the groups go to the collapsed row", () => {
    const derived = matrix();
    const withFindings: ViewMatrix = {
      ...derived,
      rows: derived.rows.map((row) =>
        row.data === "data:material.einkauf"
          ? { ...row, severity: "warning" as const, codes: ["C4V-MD-004" as const] }
          : row.data === "data:material.konstruktion"
            ? { ...row, severity: "error" as const, codes: ["C4V-MD-002" as const] }
            : row,
      ),
    };
    const material = foldMasterDataMatrix(withFindings, new Set()).rows.find(
      (row) => row.data === "data:material",
    );
    expect(material?.severity).toBe("error");
    expect(material?.codes).toEqual(["C4V-MD-002", "C4V-MD-004"]);
  });
});
