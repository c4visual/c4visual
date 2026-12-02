import { deriveView, layoutView, type ViewGraph } from "@c4visual/views";
import { beforeAll, describe, expect, test } from "vitest";
import { asset, iface, model, system, zone } from "./builders";
import { exampleElements, exampleModel } from "./example";
import { landscape } from "./request";
import { warmUpLayout } from "./warm-up";

/** Group id of each top-level node; nested nodes are listed under their outermost node. */
function placement(graph: ViewGraph): Record<string, string | undefined> {
  return Object.fromEntries(graph.nodes.map((node) => [node.id, node.parent]));
}

describe("grouping by department", () => {
  const graph = deriveView(exampleModel(), landscape({ grouping: "department" }));

  test("puts systems into their owner's group", () => {
    expect(placement(graph)).toMatchObject({
      "element:erp": "group:org:it",
      "element:dms": "group:org:it",
      "element:crm": "group:org:vertrieb",
      "element:mes": "group:org:produktion",
      "element:wms": "group:org:logistik",
      "element:plm": "group:org:konstruktion",
      // A local system belongs to the department that declared it.
      "element:einkauf.lieferantenbewertung": "group:org:einkauf",
    });
    const it = graph.groups.find((group) => group.id === "group:org:it");
    expect(it).toEqual({
      id: "group:org:it",
      kind: "department",
      element: "org:it",
      label: { text: "IT" },
      // It holds cards, so it can be drawn collapsed.
      collapsible: true,
    });
  });

  test("puts zones into the shop-floor band and externals into the external group", () => {
    expect(placement(graph)).toMatchObject({
      "element:ot_werk_a": "group:level:ot",
      "element:sps_montage": "element:ot_werk_a",
      "element:speditionsportal": "group:external",
      "element:kunde": "group:external",
    });
  });

  test("collects internal systems without an owner in the unowned group", () => {
    const unowned = deriveView(
      model(system("legacy", { category: "database" }), system("erp", { owner: "it" })),
      landscape({ grouping: "department" }),
    );
    expect(placement(unowned)).toEqual({
      "element:legacy": "group:unowned",
      "element:erp": "group:org:it",
    });
    expect(unowned.groups.map((group) => [group.id, group.label])).toEqual([
      ["group:org:it", { text: "it" }],
      ["group:unowned", { key: "views.landscape.group.unowned" }],
    ]);
  });
});

describe("grouping by site", () => {
  const graph = deriveView(exampleModel(), landscape({ grouping: "site" }));

  test("puts single-site systems and zones into their site's group", () => {
    expect(placement(graph)).toMatchObject({
      "element:wms": "group:org:werk_a",
      "element:ot_werk_a": "group:org:werk_a",
      "element:ot_werk_b": "group:org:werk_b",
      "element:cnc_01": "element:ot_werk_b",
    });
    expect(graph.groups.find((group) => group.id === "group:org:werk_b")?.label).toEqual({
      text: "Werk B",
    });
  });

  test("puts systems with several sites or none into the company-wide group", () => {
    expect(placement(graph)).toMatchObject({
      "element:erp": "group:companyWide",
      "element:mes": "group:companyWide",
      "element:crm": "group:companyWide",
      "element:speditionsportal": "group:external",
    });
  });
});

describe("grouping by ISA-95 level", () => {
  const graph = deriveView(exampleModel(), landscape({ grouping: "isa95" }));

  test("puts every element into the band of its level", () => {
    expect(placement(graph)).toMatchObject({
      "element:erp": "group:level:isa4",
      "element:produktion.schichtplan": "group:level:isa4",
      "element:mes": "group:level:isa3",
      "element:wms": "group:level:isa3",
      "element:ot_werk_a": "group:level:ot",
      "element:speditionsportal": "group:external",
      "element:lieferant": "group:external",
    });
    expect(graph.groups.map((group) => [group.id, group.kind, group.category])).toEqual([
      ["group:external", "external", "external"],
      ["group:level:isa3", "level", "isa3"],
      ["group:level:isa4", "level", "isa4"],
      ["group:level:ot", "level", "ot"],
    ]);
  });

  test("a level-2 system and an asset without a zone go to the shop-floor band", () => {
    const small = deriveView(
      model(
        system("scada", { category: "scada" }),
        asset("robot", { kind: "robot" }),
        zone("halle"),
      ),
      landscape({ grouping: "isa95" }),
    );
    expect(placement(small)).toEqual({
      "element:halle": "group:level:ot",
      "element:robot": "group:level:ot",
      "element:scada": "group:level:ot",
    });
  });

  // The file's only layout: loading ELK and its first run go into the hook, so the case pays for
  // its own layout only (1.6 s as the first layout of the file on a loaded runner).
  beforeAll(warmUpLayout);

  test("the layout stacks the bands: external, level 4, level 3, levels 2–0", async () => {
    // A small view with one element per band: ELK's slow first run on the whole example
    // landscape took seconds on a loaded runner. Every edge points up, against the band order, so
    // the partitions and not the edges stack the bands.
    const small = deriveView(
      model(
        system("portal", { external: true }),
        system("erp", { category: "erp" }),
        system("mes", { category: "mes" }),
        system("scada", { category: "scada" }),
        zone("halle"),
        asset("cnc", { kind: "machine", zone: "halle" }),
        iface("erp_portal", "erp", "portal"),
        iface("mes_erp", "mes", "erp"),
        iface("scada_mes", "scada", "mes"),
      ),
      landscape({ grouping: "isa95" }),
    );
    const bands = ["group:external", "group:level:isa4", "group:level:isa3", "group:level:ot"];
    expect(small.groups.map((group) => group.id)).toEqual([...bands].sort());
    expect(small.edges.length).toBeGreaterThanOrEqual(3);
    const laidOut = await layoutView(small);
    const top = (id: string) => laidOut.groups.find((group) => group.id === id)?.layout;
    const boxes = bands.map((id) => top(id));
    for (let i = 1; i < boxes.length; i++) {
      const above = boxes[i - 1];
      const below = boxes[i];
      expect(above).toBeDefined();
      expect(below).toBeDefined();
      if (above === undefined || below === undefined) continue;
      expect(above.y + above.height).toBeLessThanOrEqual(below.y);
    }
  });
});

test("every grouping draws the same landscape elements", () => {
  const ids = (grouping: "department" | "site" | "isa95") =>
    deriveView(model(...exampleElements()), landscape({ grouping })).nodes.map((node) => node.id);
  expect(ids("site")).toEqual(ids("department"));
  expect(ids("isa95")).toEqual(ids("department"));
});
