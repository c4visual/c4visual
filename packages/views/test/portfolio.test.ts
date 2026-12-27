// The well-known properties in the views (spec §5): the element facts' "Betrieb und
// Portfolio" fields and the landscape filters by lifecycle and criticality.
import {
  deriveView,
  elementDetails,
  elementFacts,
  freeDetails,
  type ViewFilters,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { actor, asset, department, model, system, withScales, zone } from "./builders";
import { landscape } from "./request";

const workspace = model(
  department("it"),
  system("erp", {
    owner: "it",
    tags: ["kern"],
    properties: {
      gdpr: "ja",
      contract_end: "2028-12-31",
      lifecycle: "active",
      criticality: "hoch",
    },
  }),
  system("crm", { owner: "it", properties: { lifecycle: "phase_out", criticality: "medium" } }),
  system("altsystem", { owner: "it", properties: { lifecycle: "end_of_life" } }),
  system("wiki", { owner: "it" }),
  actor("kunde"),
  zone("halle"),
  asset("presse", { zone: "halle", properties: { lifecycle: "end_of_life" } }),
);

describe("element facts", () => {
  test("portfolio: the well-known properties in table order; details keep every property", () => {
    const facts = elementFacts(workspace, [], "element:erp", {});
    expect(facts?.portfolio).toEqual([
      { key: "lifecycle", type: "value", raw: "active", value: "active" },
      { key: "criticality", type: "value", raw: "hoch", value: "high" },
      { key: "contract_end", type: "date", raw: "2028-12-31", value: "2028-12-31" },
    ]);
    const properties = (facts?.details ?? []).flatMap((item) =>
      item.name === "property" ? [item.property] : [],
    );
    expect(properties).toEqual(["gdpr", "contract_end", "lifecycle", "criticality"]);
    expect(elementDetails(workspace, "element:erp")).toEqual(facts?.details);
  });

  test("freeDetails: the details without the properties the portfolio shows", () => {
    const facts = elementFacts(workspace, [], "element:erp", {});
    if (facts === undefined) throw new Error("no facts");
    const free = freeDetails(facts);
    expect(free.flatMap((item) => (item.name === "property" ? [item.property] : []))).toEqual([
      "gdpr",
    ]);
    expect(free.map((item) => item.name)).toEqual(
      facts.details
        .filter((item) => item.name !== "property" || item.property === "gdpr")
        .map((item) => item.name),
    );
  });

  test("an element without well-known properties has an empty portfolio", () => {
    expect(elementFacts(workspace, [], "element:wiki", {})?.portfolio).toEqual([]);
    expect(elementFacts(workspace, [], "org:it", {})?.portfolio).toEqual([]);
  });

  test("a declared scale keeps the company's words", () => {
    const scaled = withScales(workspace, { criticality: ["niedrig", "mittel", "hoch"] });
    expect(
      elementFacts(scaled, [], "element:erp", {})?.portfolio.find(
        (field) => field.key === "criticality",
      ),
    ).toEqual({ key: "criticality", type: "value", raw: "hoch" });
  });
});

describe("landscape filters", () => {
  const SYSTEMS = ["element:altsystem", "element:crm", "element:erp", "element:wiki"];
  const nodes = (filters: ViewFilters, from = workspace) =>
    deriveView(from, landscape({ filters }), [])
      .nodes.map((node) => node.id)
      .sort();
  /** The systems the filters keep. */
  const shown = (filters: ViewFilters, from = workspace) =>
    nodes(filters, from).filter((id) => SYSTEMS.includes(id));

  test("lifecycle keeps the systems in one of the phases; other kinds are not affected", () => {
    expect(shown({ lifecycles: ["end_of_life"] })).toEqual(["element:altsystem"]);
    // The actor, the zone and the asset stay, whatever their properties say.
    expect(nodes({ lifecycles: ["active"] })).toEqual(
      expect.arrayContaining(["element:kunde", "element:halle", "element:presse"]),
    );
    expect(shown({ lifecycles: ["active", "phase_out"] })).toEqual(["element:crm", "element:erp"]);
  });

  test("criticality matches the built-in value, also when an alias is written", () => {
    expect(shown({ criticalities: ["high"] })).toEqual(["element:erp"]);
    expect(shown({ criticalities: ["hoch"] })).toEqual([]);
  });

  test("under a declared scale the filter compares the words as written", () => {
    const scaled = withScales(workspace, { criticality: ["niedrig", "mittel", "hoch"] });
    expect(shown({ criticalities: ["hoch"] }, scaled)).toEqual(["element:erp"]);
  });

  test("both filters must match; empty lists filter nothing", () => {
    expect(shown({ lifecycles: ["phase_out"], criticalities: ["medium"] })).toEqual([
      "element:crm",
    ]);
    expect(shown({ lifecycles: ["phase_out"], criticalities: ["high"] })).toEqual([]);
    expect(shown({ lifecycles: [], criticalities: [] })).toEqual(shown({}));
  });
});
