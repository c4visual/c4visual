import {
  ancestorsOf,
  fieldPathReach,
  fieldPathText,
  measureFilterText,
  measurePaths,
  pathStartsAt,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { field, masterData, measure, model, transactionData } from "./builders";

// The path reachability helper (spec 1.1, ADR-0040 §4): where a field path starts, which objects
// it reaches hop by hop, and whether it starts at a measure's data or a `partOf` ancestor.

const DATA = model(
  masterData("kundengruppe"),
  field("kundengruppe.code", { type: "code" }),
  masterData("kunde"),
  field("kunde.branche", { type: "code" }),
  field("kunde.kundengruppe", { references: "kundengruppe" }),
  field("kunde.zentrale", { references: "kunde" }),
  transactionData("sammelrechnung"),
  field("sammelrechnung.datum", { type: "date" }),
  transactionData("rechnung", { partOf: "sammelrechnung" }),
  field("rechnung.datum", { type: "date" }),
  field("rechnung.auftraggeber", { references: "kunde" }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.material", { references: "material" }),
  masterData("material"),
  transactionData("zyklus_a", { partOf: "zyklus_b" }),
  transactionData("zyklus_b", { partOf: "zyklus_a" }),
);

describe("fieldPathReach", () => {
  test("a path's fields, start, end and the objects it reaches, many-to-one", () => {
    expect(
      fieldPathReach(DATA, [
        "field:rechnung.auftraggeber",
        "field:kunde.kundengruppe",
        "field:kundengruppe.code",
      ]),
    ).toMatchObject({
      start: "data:rechnung",
      end: "field:kundengruppe.code",
      objects: ["data:rechnung", "data:kunde", "data:kundengruppe"],
    });
    // The last field's reference counts: a breakdown by material reaches its dimension.
    expect(fieldPathReach(DATA, ["field:rechnungsposition.material"])?.objects).toEqual([
      "data:rechnungsposition",
      "data:material",
    ]);
    // A hierarchy reaches its object once.
    expect(
      fieldPathReach(DATA, ["field:kunde.zentrale", "field:kunde.zentrale", "field:kunde.branche"])
        ?.objects,
    ).toEqual(["data:kunde"]);
  });

  test("a path with a segment that names no field, or an empty one, reaches nothing", () => {
    expect(fieldPathReach(DATA, ["field:rechnung.auftraggeber", "field:fehlt"])).toBeUndefined();
    expect(fieldPathReach(DATA, ["field:kunde"])).toBeUndefined();
    expect(fieldPathReach(DATA, [])).toBeUndefined();
  });
});

describe("ancestorsOf and pathStartsAt", () => {
  test("an object, then its header, the header's header; a cycle ends the chain", () => {
    expect(ancestorsOf(DATA, "data:rechnungsposition")).toEqual([
      "data:rechnungsposition",
      "data:rechnung",
      "data:sammelrechnung",
    ]);
    expect(ancestorsOf(DATA, "data:zyklus_a")).toEqual(["data:zyklus_a", "data:zyklus_b"]);
    expect(ancestorsOf(DATA, "data:kunde")).toEqual(["data:kunde"]);
  });

  test("a limit ends the chain after that many objects", () => {
    expect(ancestorsOf(DATA, "data:rechnungsposition", 2)).toEqual([
      "data:rechnungsposition",
      "data:rechnung",
    ]);
    expect(ancestorsOf(DATA, "data:rechnungsposition", 10)).toHaveLength(3);
  });

  test("a path starts at the object or an ancestor, never at a line of it or elsewhere", () => {
    const lines = "data:rechnungsposition";
    expect(pathStartsAt(DATA, ["field:rechnungsposition.material"], lines)).toBe(true);
    expect(pathStartsAt(DATA, ["field:sammelrechnung.datum"], lines)).toBe(true);
    expect(pathStartsAt(DATA, ["field:rechnungsposition.material"], "data:rechnung")).toBe(false);
    expect(pathStartsAt(DATA, ["field:kunde.branche"], "data:rechnung")).toBe(false);
    expect(pathStartsAt(DATA, ["field:fehlt"], "data:rechnung")).toBe(false);
  });
});

describe("measurePaths", () => {
  test("every path of a measure with its statement, in statement order", () => {
    const m = measure("m", {
      department: "controlling",
      time: "rechnung.datum",
      by: [["rechnung.auftraggeber", "kunde.branche"], "rechnungsposition.material"],
      where: [{ path: "kunde.branche", values: ["MB"] }],
      unitPath: "rechnung.datum",
    });
    expect(measurePaths(m)).toEqual([
      { keyword: "time", path: ["field:rechnung.datum"] },
      { keyword: "by", path: ["field:rechnung.auftraggeber", "field:kunde.branche"] },
      { keyword: "by", path: ["field:rechnungsposition.material"] },
      { keyword: "where", path: ["field:kunde.branche"] },
      { keyword: "unit", path: ["field:rechnung.datum"] },
    ]);
    expect(measurePaths(measure("leer", { department: "controlling" }))).toEqual([]);
  });
});

describe("fieldPathText and measureFilterText", () => {
  test("a path and a filter as the DSL writes them", () => {
    expect(fieldPathText(["field:rechnung.kunde", "field:kunde.branche"])).toBe(
      "rechnung.kunde -> branche",
    );
    expect(fieldPathText(["field:einkauf.bewertung.note"])).toBe("einkauf.bewertung.note");
    expect(
      measureFilterText({ path: ["field:rechnung.art"], operator: "notIn", values: ["IC", 'a"b'] }),
    ).toBe('rechnung.art not in "IC", "a\\"b"');
    expect(
      measureFilterText({ path: ["field:rechnung.storniert"], operator: "in", values: [] }),
    ).toBe("rechnung.storniert in ");
  });
});
