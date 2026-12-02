import { diff } from "@c4visual/model";
import {
  deriveView,
  LEADING_DATA_SUMMARY_MIN,
  landscapeColorProperties,
  landscapeColorValues,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { department, iface, masterData, model, module, system, withScales } from "./builders";
import { landscape } from "./request";

const built = () =>
  model(
    department("it"),
    system("a", { owner: "it", tags: ["keep"], properties: { criticality: "hoch" } }),
    system("b", { owner: "it", tags: ["drop"], properties: { criticality: "critical" } }),
    system("c", { owner: "it", tags: ["keep"], properties: {} }),
    iface("ab", "a", "b"),
  );
const request = (extra = {}) => ({
  ...landscape(),
  colorBy: "property" as const,
  property: "criticality",
  ...extra,
});
const facet = (graph: ReturnType<typeof deriveView>, id: string) =>
  graph.nodes.find((n) => n.id === id)?.propertyFacet;

describe("landscape property facets", () => {
  test("built-in aliases share canonical scale/label; every colored system has a value or honest unset label", () => {
    const graph = deriveView(built(), request());
    expect(facet(graph, "element:a")).toEqual({
      value: "high",
      label: { key: "criticality.high", params: { ns: "enums" } },
      grade: 2,
    });
    expect(facet(graph, "element:b")?.grade).toBe(3);
    expect(facet(graph, "element:c")).toEqual({ label: { key: "views.heatmap.property.unset" } });
    expect(graph.propertyColoring?.scale).toEqual(["low", "medium", "high", "critical"]);
    expect(graph.propertyColoring?.buckets.map((b) => [b.value, b.items])).toEqual([
      ["high", ["element:a"]],
      ["critical", ["element:b"]],
      [undefined, ["element:c"]],
    ]);
  });
  test("an authored scale overrides the built-in order and keeps its authored value words", () => {
    const graph = deriveView(
      withScales(built(), { criticality: ["niedrig", "mittel", "hoch"] }),
      request(),
    );
    expect(facet(graph, "element:a")).toEqual({ value: "hoch", label: { text: "hoch" }, grade: 3 });
    expect(facet(graph, "element:b")).toEqual({ value: "critical", label: { text: "critical" } });
    expect(graph.propertyColoring?.scale).toEqual(["niedrig", "mittel", "hoch"]);
  });
  test("a collapsed group ranks only filtered live systems and preserves missing/unranked counts", () => {
    const graph = deriveView(built(), request({ collapsed: "all", filters: { tags: ["keep"] } }));
    expect(graph.nodes).toEqual([]);
    expect(graph.groups[0]?.propertyFacet).toEqual({
      value: "high",
      label: { key: "criticality.high", params: { ns: "enums" } },
      grade: 2,
      count: 1,
      total: 2,
      unranked: 1,
    });
    expect(graph.propertyColoring?.buckets.map((b) => [b.value, b.items])).toEqual([
      ["high", ["group:org:it"]],
    ]);
  });
  test("an unranked group never invents an ordering; different unlisted values remain mixed", () => {
    const base = model(
      department("it"),
      system("a", { owner: "it", properties: { risk: "one" } }),
      system("b", { owner: "it", properties: { risk: "two" } }),
    );
    const graph = deriveView(
      withScales(base, { risk: ["low", "high"] }),
      request({ property: "risk", collapsed: "all" }),
    );
    expect(graph.groups[0]?.propertyFacet).toEqual({
      mixed: true,
      label: { key: "views.heatmap.property.mixed" },
      count: 2,
      total: 2,
      unranked: 2,
    });
  });
  test("comparison ghosts retain earlier values but do not change the live collapsed maximum/count", () => {
    const before = model(
      department("it"),
      system("a", { owner: "it", properties: { criticality: "low" } }),
      system("b", { owner: "it", properties: { criticality: "critical" } }),
    );
    const head = model(...Object.values(before.elements).filter((e) => e.key !== "element:b"));
    const context = { changes: { base: before, diff: diff(before, head) } };
    const shown = deriveView(head, request(), [], context);
    expect(facet(shown, "element:b")?.value).toBe("critical");
    expect(shown.nodes.find((n) => n.id === "element:b")?.change).toBe("removed");
    const folded = deriveView(head, request({ collapsed: "all" }), [], context);
    expect(folded.groups[0]?.propertyFacet).toEqual({
      value: "low",
      label: { key: "criticality.low", params: { ns: "enums" } },
      grade: 1,
      count: 1,
      total: 1,
      unranked: 0,
    });
  });
  test("standard remains exactly unchanged, and a property choice requires its key", () => {
    expect(
      deriveView(built(), {
        ...landscape(),
        colorBy: "standard" as const,
        property: "criticality",
      }),
    ).toEqual(deriveView(built(), landscape()));
    expect(() => deriveView(built(), { ...landscape(), colorBy: "property" as const })).toThrow(
      "propertyRequired",
    );
  });
  test("property-only custom scales are deterministic, pure and follow the whole declared scale", () => {
    const source = withScales(
      model(department("it"), system("a", { owner: "it", properties: { risk: "medium" } })),
      { risk: ["low", "medium", "high"] },
    );
    const original = JSON.stringify(source);
    const graph = deriveView(source, request({ property: "risk" }));
    expect(facet(graph, "element:a")?.grade).toBe(2);
    expect(graph).toEqual(
      deriveView(
        { ...source, elements: Object.fromEntries(Object.entries(source.elements).reverse()) },
        request({ property: "risk" }),
      ),
    );
    expect(JSON.stringify(source)).toBe(original);
  });
  test("a folded master-data summary is not a system even when its representative key is ERP", () => {
    const source = model(
      department("it"),
      system("erp", { owner: "it", properties: { criticality: "low" } }),
      ...Array.from({ length: LEADING_DATA_SUMMARY_MIN + 1 }, (_, i) =>
        masterData(`data${i}`, { leading: "erp" }),
      ),
    );
    const graph = deriveView(source, request({ level: "L2", focus: "element:erp" }));
    const summary = graph.nodes.find((node) => node.summary !== undefined);
    expect(summary).toBeDefined();
    expect(summary?.propertyFacet).toBeUndefined();
    expect(facet(graph, "element:erp")?.value).toBe("low");
  });
  test("parts inherit the containing system's value rather than inventing a different system classification", () => {
    const source = model(
      ...Object.values(built().elements),
      module("a.sales", { properties: { criticality: "critical" } }),
    );
    const graph = deriveView(
      source,
      request({ level: "L3", focus: "element:a", parts: "functional" }),
    );
    expect(facet(graph, "element:a.sales")?.value).toBe("high");
  });
});

test("the colour-by keys are the four decided fields, then authored scales", () => {
  expect(landscapeColorProperties(built())).toEqual([
    "lifecycle",
    "criticality",
    "hosting",
    "disposition",
  ]);
  expect(
    landscapeColorProperties(withScales(built(), { score: ["a"], criticality: ["x"], age: ["b"] })),
  ).toEqual(["lifecycle", "criticality", "hosting", "disposition", "age", "score"]);
});

test("the values a property colours by are the facets its cards get (ADR-0039)", () => {
  const plain = built();
  const values = landscapeColorValues(plain, "hosting");
  expect(values.map((v) => [v.value, v.grade])).toEqual([
    ["on_premises", 1],
    ["private_cloud", 2],
    ["saas", 2],
    ["hybrid", 3],
    ["external_provider", 3],
  ]);
  expect(values[2]?.label).toEqual({ key: "hosting.saas", params: { ns: "enums" } });
  // The facet of a card with the value is the listed one.
  const graph = deriveView(plain, request());
  const listed = landscapeColorValues(plain, "criticality").find((v) => v.value === "high");
  expect(listed).toEqual(facet(graph, "element:a"));
  // An authored scale wins, with its words; a value listed twice ranks at its first position.
  const scaled = withScales(plain, { reife: ["neu", "stabil", "neu", "alt"] });
  expect(landscapeColorValues(scaled, "reife")).toEqual([
    { value: "neu", label: { text: "neu" }, grade: 1 },
    { value: "stabil", label: { text: "stabil" }, grade: 2 },
    { value: "alt", label: { text: "alt" }, grade: 3 },
  ]);
  expect(landscapeColorValues(plain, "no_scale")).toEqual([]);
});
