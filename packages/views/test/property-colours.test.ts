// „Standard“'s default colours (ADR-0039 update 2026-11-30): keyed by the built-in values,
// their aliases resolved, overridden by a profile value by value, and the property a graph is
// coloured by; the system colourings by their systems' kinds and their legend rows.
import { WELL_KNOWN_PROPERTIES } from "@c4visual/model";
import {
  DATA_MODEL_COLOR_PROPERTY,
  NODE_CATEGORIES,
  type ViewGraph,
  type ViewPropertyBucket,
} from "@c4visual/views";
import {
  colouredProperty,
  PROPERTY_PALETTE,
  propertyLegendRows,
  STANDARD_PROPERTY_COLOURS,
  STANDARD_SYSTEM_KIND_COLOURS,
  standardColours,
  withStandardColours,
} from "@c4visual/views/export";
import { expect, test } from "vitest";

test("every built-in value of a closed value set has a palette colour", () => {
  for (const property of WELL_KNOWN_PROPERTIES) {
    if (property.type !== "value") continue;
    const colours = standardColours(property.key);
    for (const value of property.values) {
      expect(PROPERTY_PALETTE, `${property.key}.${value}`).toContain(colours[value]);
    }
  }
  expect(Object.keys(STANDARD_PROPERTY_COLOURS)).toEqual([
    "lifecycle",
    "criticality",
    "hosting",
    "disposition",
    "review_status",
  ]);
});

test("an alias takes its value's colour; other words and keys none", () => {
  expect(standardColours("criticality")).toEqual({
    low: "green",
    medium: "amber",
    high: "orange",
    critical: "red",
    niedrig: "green",
    mittel: "amber",
    hoch: "orange",
    kritisch: "red",
  });
  expect(standardColours("risiko")).toEqual({});
  expect(standardColours(undefined)).toEqual({});
  // Keys are compared exactly, as `wellKnownProperty` does.
  expect(standardColours("Lifecycle")).toEqual({});
});

test("a profile overrides the defaults value by value; a name outside the palette is ignored", () => {
  expect(withStandardColours("hosting", { saas: "red", on_premises: "#ffffff" })).toEqual({
    ...STANDARD_PROPERTY_COLOURS.hosting,
    saas: "red",
  });
  expect(withStandardColours("leadingSystem", { "element:erp": "red" })).toEqual({
    "element:erp": "red",
  });
  expect(withStandardColours("risiko", undefined)).toBeUndefined();
  expect(withStandardColours(undefined, {})).toBeUndefined();
});

test("the coloured property: the landscape's, else the capability map's property colourings", () => {
  const heatmap = (colorBy: "coverage" | "systemProperty") =>
    ({ colorBy, property: "hosting", buckets: [], refs: {} }) as NonNullable<ViewGraph["heatmap"]>;
  expect(
    colouredProperty({
      propertyColoring: { property: "lifecycle", label: { text: "" }, scale: [], buckets: [] },
    }),
  ).toBe("lifecycle");
  expect(colouredProperty({ heatmap: heatmap("systemProperty") })).toBe("hosting");
  expect(colouredProperty({ heatmap: heatmap("coverage") })).toBeUndefined();
  expect(colouredProperty(undefined)).toBeUndefined();
});

/** A system colouring's buckets: ERP and CRM (Ebene 4), MES (Ebene 3), a carrier (extern). */
const SYSTEMS: readonly ViewPropertyBucket[] = [
  { value: "element:crm", label: { text: "CRM" }, category: "isa4", items: ["a"] },
  { value: "element:erp", label: { text: "ERP" }, category: "isa4", items: ["b"] },
  { value: "element:mes", label: { text: "MES" }, category: "isa3", items: ["c"] },
  { value: "element:spedition", label: { text: "Spedition" }, category: "external", items: ["d"] },
  { mixed: true, label: { key: "views.heatmap.property.mixed" }, items: ["e"] },
  { label: { key: "views.heatmap.property.unset" }, items: ["f"] },
];
const coloring = { property: DATA_MODEL_COLOR_PROPERTY, buckets: SYSTEMS };

test("Standard colours a system by its kind: four palette colours, none repeated", () => {
  const colours = Object.values(STANDARD_SYSTEM_KIND_COLOURS);
  expect(Object.keys(STANDARD_SYSTEM_KIND_COLOURS)).toEqual([...NODE_CATEGORIES]);
  expect(new Set(colours).size).toBe(colours.length);
  for (const colour of colours) expect(PROPERTY_PALETTE).toContain(colour);
  expect(STANDARD_SYSTEM_KIND_COLOURS).toEqual({
    isa4: "blue",
    isa3: "teal",
    ot: "green",
    external: "grey",
  });
  expect(standardColours(DATA_MODEL_COLOR_PROPERTY, SYSTEMS)).toEqual({
    "element:crm": "blue",
    "element:erp": "blue",
    "element:mes": "teal",
    "element:spedition": "grey",
  });
  // Without the systems' kinds there is nothing to colour by.
  expect(standardColours(DATA_MODEL_COLOR_PROPERTY)).toEqual({});
  expect(withStandardColours(DATA_MODEL_COLOR_PROPERTY, undefined)).toBeUndefined();
});

test("a profile overrides single systems; the rest keep their kind's colour", () => {
  expect(withStandardColours(DATA_MODEL_COLOR_PROPERTY, { "element:erp": "red" }, SYSTEMS)).toEqual(
    {
      "element:crm": "blue",
      "element:erp": "red",
      "element:mes": "teal",
      "element:spedition": "grey",
    },
  );
});

test("the legend of a system colouring lists the kinds present, then systems with own colours", () => {
  const standard = withStandardColours(DATA_MODEL_COLOR_PROPERTY, undefined, SYSTEMS);
  expect(propertyLegendRows(coloring, standard)).toEqual([
    { facet: { label: { key: "views.legend.category.isa4" } }, kind: "isa4", colour: "blue" },
    { facet: { label: { key: "views.legend.category.isa3" } }, kind: "isa3", colour: "teal" },
    {
      facet: { label: { key: "views.legend.category.external" } },
      kind: "external",
      colour: "grey",
    },
    { facet: SYSTEMS[4] },
    { facet: SYSTEMS[5] },
  ]);
  // ERP in its own colour: listed by name after the kinds; Ebene 4 stays for the CRM.
  const own = withStandardColours(DATA_MODEL_COLOR_PROPERTY, { "element:erp": "red" }, SYSTEMS);
  expect(propertyLegendRows(coloring, own).map((row) => row.kind ?? row.facet.label)).toEqual([
    "isa4",
    "isa3",
    "external",
    { text: "ERP" },
    { key: "views.heatmap.property.mixed" },
    { key: "views.heatmap.property.unset" },
  ]);
  expect(propertyLegendRows(coloring, own)[3]?.colour).toBe("red");
  // Both Ebene-4 systems in another colour: Ebene 4 is no longer listed.
  const both = withStandardColours(
    DATA_MODEL_COLOR_PROPERTY,
    { "element:erp": "red", "element:crm": "pink" },
    SYSTEMS,
  );
  expect(propertyLegendRows(coloring, both).map((row) => row.kind)).not.toContain("isa4");
});

test("the legend of any other colouring is one row per bucket", () => {
  const buckets: readonly ViewPropertyBucket[] = [
    { value: "saas", label: { text: "SaaS" }, items: ["a"] },
    { label: { key: "views.heatmap.property.unset" }, items: ["b"] },
  ];
  expect(
    propertyLegendRows({ property: "hosting", buckets }, withStandardColours("hosting", {})),
  ).toEqual([{ facet: buckets[0], colour: "teal" }, { facet: buckets[1] }]);
  expect(propertyLegendRows(undefined, undefined)).toEqual([]);
});
