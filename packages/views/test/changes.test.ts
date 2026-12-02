import { diff } from "@c4visual/model";
import {
  AUDIENCES,
  deriveView,
  type LandscapeRequest,
  layoutView,
  type ViewEdge,
  type ViewGraph,
} from "@c4visual/views";
import { beforeAll, describe, expect, test } from "vitest";
import { cardWidth, metaLineWidth } from "../src/layout/sizes";
import { group, masterData, model, module, system } from "./builders";
import { scenarioBase, scenarioChanges, scenarioHead } from "./changes-fixture";
import { layoutOnce } from "./layout-once";
import { landscape } from "./request";
import { warmUpLayout } from "./warm-up";

// The change overlay on the landscape: `deriveView` with `context.changes`.

function overlay(request: Partial<LandscapeRequest> = {}, reversed = false): ViewGraph {
  return deriveView(scenarioHead(reversed), landscape(request), [], {
    changes: scenarioChanges(reversed),
  });
}

/** Each marked node, edge (by the interfaces it stands for) and group: id → change. */
function marks(graph: ViewGraph) {
  const edgeName = (edge: ViewEdge) => edge.elements.join(",");
  return {
    nodes: Object.fromEntries(graph.nodes.map((node) => [node.id, node.change])),
    edges: Object.fromEntries(graph.edges.map((edge) => [edgeName(edge), edge.change])),
    groups: Object.fromEntries(
      graph.groups.flatMap((group) => (group.change ? [[group.id, group.change]] : [])),
    ),
  };
}

describe("markers in every audience", () => {
  test.each(AUDIENCES)("%s: L0 marks what the scenario added, changed and removed", (audience) => {
    const graph = overlay({ audience });
    expect(marks(graph)).toEqual({
      nodes: {
        "element:caq": "added",
        // Stands for its removed module Einkauf, which L0 does not draw.
        "element:erp": "changed",
        "element:kundenportal": "changed",
        // Stands for its new module Schichtplanung.
        "element:mes": "changed",
        "element:plm": undefined,
        "element:produktion.schichtplan": "removed",
      },
      edges: {
        "interface:caq_mes": "added",
        // Its source only follows the CRM's rename: no change.
        "interface:crm_erp": undefined,
        "interface:mes_erp": "changed",
        "interface:produktion.schichtplan_mes": "removed",
      },
      groups: { "group:org:qualitaet": "added" },
    });
    expect(graph.legend.filter((entry) => entry.facet === "change")).toEqual([
      { facet: "change", value: "added", label: { key: "views.legend.change.added" } },
      { facet: "change", value: "changed", label: { key: "views.legend.change.changed" } },
      { facet: "change", value: "removed", label: { key: "views.legend.change.removed" } },
    ]);
  });

  test.each(AUDIENCES)("%s: a removed element is a ghost where the base drew it", (audience) => {
    const graph = overlay({ audience });
    const ghost = graph.nodes.find((node) => node.change === "removed");
    // Placed in its department's group as on main; none of its former look (it was local).
    expect(ghost).toMatchObject({
      id: "element:produktion.schichtplan",
      label: "Schichtplan.xlsx",
      parent: "group:org:produktion",
      status: [],
      details: { systemCategory: "spreadsheet", declaredIn: "Produktion" },
    });
    expect(ghost?.severity).toBeUndefined();
    expect(ghost?.emphasis).toBeUndefined();
    const edge = graph.edges.find((item) => item.change === "removed");
    expect(edge).toMatchObject({
      source: "element:produktion.schichtplan",
      target: "element:mes",
      status: [],
    });
    // A ghost's former status is not in the legend: nothing else here is local.
    expect(graph.legend.some((entry) => entry.facet === "status")).toBe(false);
  });

  test.each(AUDIENCES)("%s: element keys only for Experts", (audience) => {
    const ids = overlay({ audience }).nodes.map((node) => node.details.id);
    if (audience === "expert") {
      expect(ids).toEqual(["caq", "erp", "kundenportal", "mes", "plm", "schichtplan"]);
    } else {
      expect(ids.filter((id) => id !== undefined)).toEqual([]);
    }
  });
});

describe("what the overlay marks", () => {
  test("a rename is one changed element, not a removal and an addition", () => {
    const graph = overlay();
    expect(graph.nodes.filter((node) => node.label === "Kundenportal")).toMatchObject([
      { id: "element:kundenportal", change: "changed" },
    ]);
    expect(graph.nodes.some((node) => node.id === "element:crm")).toBe(false);
    expect(graph.edges.filter((edge) => edge.change === "removed")).toHaveLength(1);

    // The same models without the rename: the CRM is a ghost and the Kundenportal is new.
    const base = scenarioBase();
    const unrenamed = deriveView(scenarioHead(), landscape(), [], {
      changes: { base, diff: diff(base, scenarioHead()) },
    });
    expect(marks(unrenamed).nodes).toMatchObject({
      "element:crm": "removed",
      "element:kundenportal": "added",
    });
  });

  test("L3 draws the parts: the removed module is a ghost inside its system", () => {
    const erp = marks(overlay({ level: "L3", focus: "element:erp", audience: "keyUser" }));
    expect(erp.nodes).toMatchObject({
      "element:erp": undefined,
      "element:erp.einkauf": "removed",
      "element:erp.vertrieb": undefined,
    });
    const graph = overlay({ level: "L3", focus: "element:mes", audience: "keyUser" });
    expect(marks(graph).nodes).toMatchObject({
      "element:mes": undefined,
      "element:mes.schichtplanung": "added",
    });
    expect(graph.nodes.find((node) => node.id === "element:erp.einkauf")).toBeUndefined();
  });

  test("a ghost inside its system on the base keeps that parent", () => {
    const graph = overlay({
      level: "L3",
      focus: "element:erp",
      audience: "expert",
      parts: "functional",
    });
    expect(graph.nodes.find((node) => node.change === "removed")).toMatchObject({
      id: "element:erp.einkauf",
      parent: "element:erp",
      details: { id: "einkauf" },
    });
  });

  test("the view of a focus the scenario added has no base view: no ghosts", () => {
    const graph = overlay({ level: "L2", focus: "element:caq" });
    expect(marks(graph)).toMatchObject({
      nodes: { "element:caq": "added", "element:mes": "changed" },
      edges: { "interface:caq_mes": "added" },
    });
    expect(graph.nodes.some((node) => node.change === "removed")).toBe(false);
  });

  test("without changes, or with an empty diff, the landscape is unchanged", () => {
    const head = scenarioHead();
    const plain = deriveView(head, landscape());
    expect(
      deriveView(head, landscape(), [], { changes: { base: head, diff: diff(head, head) } }),
    ).toEqual(plain);
    expect(JSON.stringify(plain)).not.toContain('"change"');
  });

  test("the overlay graph does not depend on the order of the models' elements", () => {
    for (const audience of AUDIENCES) {
      const graph = overlay({ audience });
      expect(overlay({ audience }, true)).toEqual(graph);
      expect(JSON.parse(JSON.stringify(graph))).toEqual(graph);
    }
  });

  test("cards have room for the change chip and the ghost's meta line", () => {
    const graph = overlay({ audience: "management" });
    const card = (id: string) => {
      const node = graph.nodes.find((item) => item.id === id);
      if (node === undefined) throw new Error(`no ${id}`);
      return node;
    };
    // "Kundenportal" with its chip "Geändert" is wider than its meta line ("CRM").
    const portal = card("element:kundenportal");
    expect(cardWidth(portal)).toBeGreaterThan(cardWidth({ ...portal, change: undefined }));
    // The ghost's meta line names its department instead of the category.
    const ghost = card("element:produktion.schichtplan");
    expect(metaLineWidth(ghost)).not.toBe(metaLineWidth({ ...ghost, change: undefined }));
  });
});

// The summary node of the Stammdaten a hub leads is marked by what it folds, never by its
// `element` (the system).
describe("the summary node of the Stammdaten a hub leads", () => {
  const SUMMARY = "summary:leadingData";
  const stammdaten = (
    options: {
      readonly erpName?: string;
      readonly crmName?: string;
      readonly kontaktName?: string;
      readonly scenario?: boolean;
    } = {},
  ) =>
    model(
      system("erp", { name: options.erpName ?? "ERP", owner: "it" }),
      system("crm", { name: options.crmName ?? "CRM", owner: "it" }),
      masterData("kunde"),
      group("kunde.kaufmaennisch", { leading: "erp" }),
      group("kunde.kontakt", {
        name: options.kontaktName ?? "Kontaktdaten",
        leading: "crm",
        ...(options.scenario ? { consumers: ["erp"] } : {}),
      }),
      masterData("material", { leading: "erp" }),
      ...(options.scenario
        ? [masterData("arbeitsplan", { leading: "erp" })]
        : [masterData("lieferant", { leading: "erp" })]),
      masterData("auftrag", { leading: "erp" }),
    );
  const compared = (base: ReturnType<typeof model>, head: ReturnType<typeof model>) =>
    deriveView(head, landscape({ level: "L2", focus: "element:erp" }), [], {
      changes: { base, diff: diff(base, head) },
    });

  test("folded Stammdaten added, changed or removed mark it changed; no ghosts", () => {
    // The scenario adds Arbeitsplan, drops Lieferantenstamm, lets the ERP consume Kontaktdaten.
    const graph = compared(stammdaten(), stammdaten({ scenario: true }));
    expect(marks(graph).nodes).toEqual({
      "element:crm": undefined,
      "element:erp": undefined,
      [SUMMARY]: "changed",
    });
    expect(edgeMarks(graph)).toEqual({
      // the group of a folded object it consumes is the summary's `consumes` edge
      [`edge:consumes:element:crm|${SUMMARY}`]: "added",
      [`edge:leading:${SUMMARY}|element:erp`]: "changed",
    });
  });

  test("a changed group it consumes marks the summary's consumes edge, not the summary", () => {
    const graph = compared(
      stammdaten({ scenario: true }),
      stammdaten({ scenario: true, kontaktName: "Kontakt- und Vertriebsdaten" }),
    );
    expect(marks(graph).nodes).toEqual({
      "element:crm": undefined,
      "element:erp": undefined,
      [SUMMARY]: undefined,
    });
    expect(edgeMarks(graph)).toEqual({
      [`edge:consumes:element:crm|${SUMMARY}`]: "changed",
      [`edge:leading:${SUMMARY}|element:erp`]: undefined,
    });
  });

  test("a change of the system it consumes from marks that system, not the edge", () => {
    const graph = compared(
      stammdaten({ scenario: true }),
      stammdaten({ scenario: true, crmName: "Salesforce" }),
    );
    expect(marks(graph).nodes).toEqual({
      "element:crm": "changed",
      "element:erp": undefined,
      [SUMMARY]: undefined,
    });
    expect(edgeMarks(graph)[`edge:consumes:element:crm|${SUMMARY}`]).toBeUndefined();
  });

  test("a change of the module leading the group it consumes does not mark the edge", () => {
    // Leading systems are systems or modules (spec §8): the edge starts at the module's card.
    const withModule = (moduleName: string) =>
      model(
        system("erp", { owner: "it" }),
        system("crm", { owner: "it" }),
        module("crm.vertrieb", { name: moduleName }),
        masterData("kunde"),
        group("kunde.kaufmaennisch", { leading: "erp" }),
        group("kunde.kontakt", { leading: "crm.vertrieb", consumers: ["erp"] }),
        ...["material", "auftrag"].map((path) => masterData(path, { leading: "erp" })),
      );
    const graph = compared(withModule("Vertrieb"), withModule("Vertrieb und Service"));
    const edge = graph.edges.find((e) => e.id === `edge:consumes:element:crm.vertrieb|${SUMMARY}`);
    expect(graph.nodes.find((n) => n.id === "element:crm.vertrieb")?.change).toBe("changed");
    expect(edge?.elements).toEqual(["data:kunde.kontakt", "element:crm.vertrieb"]);
    expect(edge?.change).toBeUndefined();
  });

  // The base folds exactly when the head does, so crossing the threshold pairs nodes and edges.
  const leads = (...objects: readonly string[]) =>
    model(
      system("erp", { owner: "it" }),
      ...objects.map((id) => masterData(id, { leading: "erp" })),
    );
  const edgeMarks = (graph: ViewGraph) =>
    Object.fromEntries(graph.edges.map((edge) => [edge.id, edge.change]));

  test("from 3 led objects to 2: a ghost for the removed one, the others unmarked", () => {
    const graph = compared(leads("kunde", "material", "lieferant"), leads("kunde", "material"));
    expect(marks(graph).nodes).toEqual({
      "data:kunde": undefined,
      "data:lieferant": "removed",
      "data:material": undefined,
      "element:erp": undefined,
    });
    expect(edgeMarks(graph)).toEqual({
      "edge:leading:data:kunde|element:erp": undefined,
      "edge:leading:data:lieferant|element:erp": "removed",
      "edge:leading:data:material|element:erp": undefined,
    });
  });

  test("from 2 led objects to 3: the summary is changed, nothing is a ghost", () => {
    const graph = compared(leads("kunde", "material"), leads("kunde", "material", "lieferant"));
    expect(marks(graph).nodes).toEqual({ "element:erp": undefined, [SUMMARY]: "changed" });
    expect(edgeMarks(graph)).toEqual({ [`edge:leading:${SUMMARY}|element:erp`]: "changed" });
  });

  test("a change of the system alone leaves it unmarked", () => {
    const graph = compared(stammdaten(), stammdaten({ erpName: "SAP S/4HANA" }));
    expect(marks(graph).nodes).toEqual({
      "element:crm": undefined,
      "element:erp": "changed",
      [SUMMARY]: undefined,
    });
  });
});

// One layout per case: the first lays the overlay out once, the second the same models
// and diff with their elements in reverse order.
describe("layout of the overlay", () => {
  beforeAll(warmUpLayout);
  const laidOut = layoutOnce((request) =>
    deriveView(scenarioHead(), request, [], { changes: scenarioChanges() }),
  );

  test("ghosts and their edges are laid out with the rest, in the base's group", async () => {
    const graph = await laidOut(landscape());
    const ghost = graph.nodes.find((node) => node.change === "removed");
    const group = graph.groups.find((item) => item.id === "group:org:produktion");
    if (ghost?.layout === undefined || group?.layout === undefined) throw new Error("no layout");
    expect(ghost.layout.x).toBeGreaterThanOrEqual(group.layout.x);
    expect(ghost.layout.y).toBeGreaterThanOrEqual(group.layout.y);
    expect(ghost.layout.x + ghost.layout.width).toBeLessThanOrEqual(
      group.layout.x + group.layout.width,
    );
    const edge = graph.edges.find((item) => item.change === "removed");
    expect(edge?.layout?.points.length).toBeGreaterThanOrEqual(2);
  });

  test("the same models and diff give the same laid-out graph", async () => {
    const graph = await laidOut(landscape());
    const again = await layoutView(overlay({}, true));
    expect(again).toEqual(graph);
  });
});
