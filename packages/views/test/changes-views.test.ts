import { type CompanyModel, diff, type ModelElement } from "@c4visual/model";
import { deriveView, type ViewChanges, type ViewEdge, type ViewGraph } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import {
  capability,
  department,
  group,
  iface,
  masterData,
  model,
  module,
  process,
  role,
  system,
  transactionData,
} from "./builders";
import { heatmap, journey, masterDataMap } from "./request";

// The change overlay on the process journey and the Stammdaten map: the landscape's
// marks and ghosts (`overlayChanges`); the capability heatmap draws no change marks.

function changes(base: CompanyModel, head: CompanyModel, extra: Partial<ViewChanges> = {}) {
  return { base, diff: diff(base, head), ...extra };
}

/** Each node and edge (by id) with its change, and the ghosts' details. */
function marks(graph: ViewGraph) {
  const marked = <T extends { readonly id: string; readonly change?: string }>(
    items: readonly T[],
  ) => Object.fromEntries(items.map((item) => [item.id, item.change]));
  return { nodes: marked(graph.nodes), edges: marked(graph.edges) };
}

// ---------------------------------------------------------------------------------------------
// Process journey

/**
 * Order to cash: the offer is written in the CRM and read in the ERP without an interface (a
 * Medienbruch), the order goes to the WMS. The scenario replaces the CRM with a new portal that
 * sends the offer to the ERP and renames the ERP → WMS interface.
 */
function shop(scenario: boolean, ...extra: ModelElement[]): CompanyModel {
  const offerSystem = scenario ? "portal" : "crm";
  return model(
    department("vertrieb"),
    role("vertrieb.innendienst"),
    system(offerSystem, { name: scenario ? "Portal" : "CRM" }),
    system("erp", { name: "ERP" }),
    module("erp.vertrieb", { name: "Vertrieb" }),
    system("wms", { name: "WMS" }),
    transactionData("angebot", { name: "Angebot" }),
    transactionData("auftrag", { name: "Auftrag" }),
    iface("erp_wms", "erp", "wms", {
      name: scenario ? "Lieferauftrag" : "Auftrag",
      carries: ["auftrag"],
      protocol: "rest",
    }),
    ...(scenario
      ? [iface("portal_erp", "portal", "erp", { carries: ["angebot"], protocol: "rest" })]
      : []),
    process("o2c", {
      department: "vertrieb",
      steps: [
        { id: "angebot", name: "Angebot", system: offerSystem, writes: ["angebot"] },
        {
          id: "auftrag",
          name: "Auftrag",
          system: "erp.vertrieb",
          reads: ["angebot"],
          writes: ["auftrag"],
          role: "vertrieb.innendienst",
        },
        { id: "liefern", name: "Liefern", system: "wms", reads: ["auftrag"] },
      ],
    }),
    ...extra,
  );
}

describe("process journey", () => {
  test("marks what the comparison added and changed, removed systems and edges as ghosts", () => {
    const base = shop(false);
    const head = shop(true);
    const plain = deriveView(base, journey("process:o2c"));
    const graph = deriveView(head, journey("process:o2c"), [], { changes: changes(base, head) });
    expect(marks(graph)).toEqual({
      nodes: {
        // Removed: a ghost where the base's journey drew it.
        "element:crm": "removed",
        "element:erp": undefined,
        "element:erp.vertrieb": undefined,
        "element:portal": "added",
        "element:wms": undefined,
      },
      edges: {
        // The base's Medienbruch from the CRM, between drawn items: a ghost.
        "edge:handover:element:crm|element:erp.vertrieb": "removed",
        "edge:interface:erp_wms": "changed",
        "edge:interface:portal_erp": "added",
      },
    });
    // The ghosts keep no step numbers: they would count the base's journey, not this one.
    const crm = graph.nodes.find((node) => node.id === "element:crm");
    expect(plain.nodes.find((node) => node.id === "element:crm")?.details.steps).toEqual([1]);
    expect(crm?.details.steps).toBeUndefined();
    expect(crm?.status).toEqual([]);
    const ghostEdge = graph.edges.find((edge) => edge.change === "removed") as ViewEdge;
    expect(ghostEdge.details.steps).toBeUndefined();
    // The step list is the head's, unmarked.
    expect(graph.journey).toEqual(deriveView(head, journey("process:o2c")).journey);
    expect(graph.legend.filter((entry) => entry.facet === "change").map((e) => e.value)).toEqual([
      "added",
      "changed",
      "removed",
    ]);
  });

  test("the base's journey follows the base's step order (`changes.stepSequences`)", () => {
    const base = shop(false);
    const head = shop(true);
    // On the base, the BPMN leaves the CRM's step unplaced: its journey never touched the CRM.
    const stepSequences = { "process:o2c": { order: ["auftrag", "liefern"], lanes: {} } };
    const graph = deriveView(head, journey("process:o2c"), [], {
      changes: changes(base, head, { stepSequences }),
    });
    expect(graph.nodes.map((node) => node.id)).not.toContain("element:crm");
    expect(graph.edges.map((edge) => edge.id)).not.toContain(
      "edge:handover:element:crm|element:erp.vertrieb",
    );
  });

  test("a renamed process is compared with its base journey under the old key", () => {
    const base = shop(false);
    const renamedProcess = (element: ModelElement): ModelElement =>
      element.key === "process:o2c" ? { ...element, key: "process:auftrag" } : element;
    const head = model(...Object.values(shop(true).elements).map(renamedProcess));
    const graph = deriveView(head, journey("process:auftrag"), [], {
      changes: {
        base,
        diff: diff(base, head, { renamedKeys: { "process:o2c": "process:auftrag" } }),
      },
    });
    expect(graph.nodes.find((node) => node.id === "element:crm")?.change).toBe("removed");
  });

  test("a process the comparison added: marks by the diff, no ghosts", () => {
    const base = shop(false);
    const head = shop(
      true,
      process("retoure", {
        department: "vertrieb",
        steps: [{ id: "pruefen", name: "Prüfen", system: "portal" }],
      }),
    );
    const graph = deriveView(head, journey("process:retoure"), [], {
      changes: changes(base, head),
    });
    expect(marks(graph).nodes).toEqual({ "element:portal": "added" });
  });
});

// ---------------------------------------------------------------------------------------------
// Stammdaten map

/**
 * Materialstamm: the PLM leads the design data, the ERP the purchasing data, and the ERP sends
 * the material to the MES. The scenario replaces the PLM with a new PDM and makes the interface
 * to the MES a file transfer.
 */
function material(scenario: boolean): CompanyModel {
  const design = scenario ? "pdm" : "plm";
  return model(
    department("konstruktion", { name: "Konstruktion" }),
    system(design, { name: design.toUpperCase() }),
    system("erp", { name: "ERP" }),
    system("mes", { name: "MES" }),
    masterData("material", { name: "Materialstamm" }),
    group("material.konstruktion", {
      name: "Konstruktion",
      leading: design,
      maintainedBy: ["konstruktion"],
    }),
    group("material.einkauf", { name: "Einkauf", leading: "erp", consumers: ["mes"] }),
    iface("erp_mes", "erp", "mes", {
      carries: ["material.einkauf"],
      protocol: scenario ? "file" : "rest",
    }),
  );
}

describe("Stammdaten map", () => {
  const base = material(false);
  const head = material(true);

  test("marks what the comparison added and changed, removed systems and edges as ghosts", () => {
    const request = masterDataMap({ focus: "data:material" });
    const graph = deriveView(head, request, [], { changes: changes(base, head) });
    expect(marks(graph)).toEqual({
      nodes: {
        "data:material": undefined,
        "data:material.einkauf": undefined,
        // Its leading system changed.
        "data:material.konstruktion": "changed",
        "element:erp": undefined,
        "element:mes": undefined,
        "element:pdm": "added",
        "element:plm": "removed",
        "org:konstruktion": undefined,
      },
      edges: {
        "edge:consumes:data:material.einkauf|element:mes": undefined,
        "edge:interface:erp_mes": "changed",
        "edge:leading:data:material.einkauf|element:erp": undefined,
        "edge:leading:data:material.konstruktion|element:pdm": "added",
        "edge:leading:data:material.konstruktion|element:plm": "removed",
        "edge:maintains:org:konstruktion|data:material.konstruktion": undefined,
      },
    });
    // The Datenhoheitsmatrix is the head's, unmarked.
    expect(graph.matrix).toEqual(deriveView(head, request).matrix);
  });

  test("Management folds the groups: the object stands for its changed group", () => {
    const request = masterDataMap({ focus: "data:material", audience: "management" });
    const graph = deriveView(head, request, [], { changes: changes(base, head) });
    expect(graph.nodes.find((node) => node.id === "data:material")?.change).toBe("changed");
  });

  test("the same comparison gives a deep-equal graph", () => {
    const request = masterDataMap({ focus: "data:material" });
    const derive = () => deriveView(head, request, [], { changes: changes(base, head) });
    expect(derive()).toEqual(derive());
  });
});

// ---------------------------------------------------------------------------------------------
// Capability heatmap

test("the capability heatmap draws no change marks", () => {
  const capabilities = (scenario: boolean) =>
    model(
      capability("sales", { name: "Vertrieb" }),
      capability("quotes", { parent: "sales" }),
      ...(scenario ? [capability("pricing", { parent: "sales" })] : []),
      system("crm", { supports: scenario ? ["quotes", "pricing"] : ["quotes"] }),
    );
  const base = capabilities(false);
  const head = capabilities(true);
  expect(deriveView(head, heatmap(), [], { changes: changes(base, head) })).toEqual(
    deriveView(head, heatmap()),
  );
});
