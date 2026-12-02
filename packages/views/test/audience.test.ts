import {
  AUDIENCE_PRESETS,
  type Audience,
  deriveView,
  type LandscapeRequest,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { asset, model, site, system, zone } from "./builders";
import { exampleDiagnostics, exampleModel, exampleStepSequences } from "./example";
import { journey, landscape } from "./request";

// One test per difference between the audience presets (docs/product/views.md). The presets are
// presentation only: they never hide what the model contains from other modes.

function view(audience: Audience, request: Partial<LandscapeRequest> = {}) {
  return deriveView(exampleModel(), landscape({ ...request, audience }), exampleDiagnostics());
}

const erpContext = { level: "L2", focus: "element:erp" } as const;

describe("audience presets", () => {
  test("Management aggregates interfaces between the same two nodes", () => {
    const management = view("management").edges.filter((edge) =>
      edge.elements.includes("interface:crm_erp_kunde"),
    );
    expect(management).toEqual([
      {
        id: "edge:interface:element:crm|element:erp",
        kind: "interface",
        source: "element:crm",
        target: "element:erp",
        elements: ["interface:crm_erp_kunde", "interface:erp_crm_kunde"],
        label: { key: "views.landscape.edge.interfaces", params: { count: 2 } },
        labelOnDemand: true,
        bidirectional: true,
        status: [],
        details: {},
      },
    ]);
    // Key users get one edge per interface, and the two between the same two cards are one
    // line with their count (cleaner lines, 2026-11-16, `bundleEdges`).
    const keyUser = view("keyUser").edges.filter((edge) =>
      ["interface:crm_erp_kunde", "interface:erp_crm_kunde"].includes(edge.elements[0] ?? ""),
    );
    expect(
      keyUser.map((edge) => [edge.id, edge.source, edge.target, edge.label, edge.bundle]),
    ).toEqual([
      [
        "edge:interface:crm_erp_kunde",
        "element:crm",
        "element:erp",
        { text: "2" },
        { count: 2, edges: ["edge:interface:crm_erp_kunde", "edge:interface:erp_crm_kunde"] },
      ],
    ]);
  });

  test("Management draws departments instead of roles", () => {
    const management = view("management", erpContext);
    expect(management.nodes.filter((node) => node.kind === "role")).toEqual([]);
    expect(
      management.edges.filter((edge) => edge.kind === "uses").map((edge) => edge.source),
    ).toEqual(["group:org:einkauf", "group:org:produktion", "group:org:vertrieb"]);

    const keyUser = view("keyUser", erpContext);
    expect(
      keyUser.nodes.filter((node) => node.kind === "role").map((node) => [node.id, node.parent]),
    ).toEqual([
      ["role:einkauf.einkaeufer", "group:org:einkauf"],
      ["role:produktion.fertigungsplaner", "group:org:produktion"],
      ["role:vertrieb.innendienst", "group:org:vertrieb"],
    ]);
  });

  test("Management folds attribute groups into their master-data object", () => {
    // The PLM leads two objects, so its L2 draws them (the ERP's are one summary node).
    const plmContext = { level: "L2", focus: "element:plm" } as const;
    const data = (audience: Audience) =>
      view(audience, plmContext)
        .nodes.filter((node) => node.kind === "masterData" || node.kind === "attributeGroup")
        .map((node) => [node.id, node.parent]);
    expect(data("management")).toEqual([
      ["data:material", undefined],
      ["data:stueckliste", undefined],
    ]);
    expect(data("keyUser")).toEqual([
      ["data:material", undefined],
      ["data:material.konstruktion", "data:material"],
      ["data:stueckliste", undefined],
      ["data:stueckliste.konstruktion", "data:stueckliste"],
    ]);
    const leading = view("management", plmContext).edges.find(
      (edge) => edge.id === "edge:leading:data:material|element:plm",
    );
    expect(leading?.elements).toEqual(["data:material.konstruktion", "element:plm"]);
  });

  test("Management collapses zones and counts their assets", () => {
    const management = view("management");
    expect(management.nodes.filter((node) => node.kind === "asset")).toEqual([]);
    expect(management.badges.filter((badge) => badge.kind === "collapsed")).toEqual([
      {
        id: "badge:element:ot_werk_a:collapsed",
        kind: "collapsed",
        target: "element:ot_werk_a",
        elementKind: "asset",
        count: 2,
        label: { key: "views.badge.collapsed.asset", params: { count: 2 } },
      },
      {
        id: "badge:element:ot_werk_b:collapsed",
        kind: "collapsed",
        target: "element:ot_werk_b",
        elementKind: "asset",
        count: 3,
        label: { key: "views.badge.collapsed.asset", params: { count: 3 } },
      },
    ]);
    // The direct PLC → ERP interface now starts at the zone.
    expect(
      management.edges.find((edge) => edge.elements.includes("interface:sps_erp_direkt"))?.source,
    ).toBe("element:ot_werk_a");
    expect(view("keyUser").nodes.filter((node) => node.kind === "asset")).toHaveLength(5);
  });

  test("Management counts every asset that passes a filter its zone fails, and draws none", () => {
    // Tags are judged per element: the zone fails the tag filter, its assets pass it.
    const data = model(
      site("werk"),
      zone("halle", { site: "werk" }),
      asset("presse", { zone: "halle", tags: ["ot"] }),
      asset("roboter", { zone: "halle", tags: ["ot"] }),
      asset("waage", { zone: "halle", tags: ["ot"] }),
    );
    const graph = deriveView(
      data,
      landscape({ audience: "management", filters: { tags: ["ot"] } }),
      [],
    );
    expect(graph.nodes.filter((node) => node.kind === "asset")).toEqual([]);
    expect(graph.nodes.map((node) => node.id)).toContain("element:halle");
    expect(
      graph.badges.filter((badge) => badge.kind === "collapsed").map((badge) => badge.count),
    ).toEqual([3]);
  });

  test("Experts also see the transaction data a system creates", () => {
    const origins = (audience: Audience) =>
      view(audience, erpContext)
        .edges.filter((edge) => edge.kind === "origin")
        .map((edge) => edge.source);
    expect(origins("expert")).toEqual([
      "data:bestellung",
      "data:eingangsrechnung",
      "data:fertigungsauftrag",
      "data:kundenauftrag",
      "data:rechnung",
    ]);
    expect(origins("keyUser")).toEqual([]);
    expect(origins("management")).toEqual([]);
  });

  test("L3 shows modules by default, containers and components for Experts", () => {
    const parts = (audience: Audience, request: Partial<LandscapeRequest> = {}) =>
      view(audience, { level: "L3", focus: "element:erp", ...request })
        .nodes.filter((node) => node.parent === "element:erp" || node.parent === "element:erp.app")
        .map((node) => node.id);
    const modules = [
      "element:erp.einkauf",
      "element:erp.fibu",
      "element:erp.pps",
      "element:erp.vertrieb",
    ];
    const technical = ["element:erp.app", "element:erp.app.api", "element:erp.db"];
    expect(parts("management")).toEqual(modules);
    expect(parts("keyUser")).toEqual(modules);
    expect(parts("expert")).toEqual(technical);
    // The request overrides the default.
    expect(parts("keyUser", { parts: "technical" })).toEqual(technical);
    expect(parts("expert", { parts: "functional" })).toEqual(modules);
  });

  test("Management sees one summary badge per item, the others one badge per code", () => {
    const bewertung = (audience: Audience) =>
      view(audience).badges.filter(
        (badge) =>
          badge.target.includes("erp_bewertung") ||
          badge.target.includes("einkauf.lieferantenbewertung|"),
      );
    expect(bewertung("management")).toEqual([
      {
        id: "badge:edge:interface:element:einkauf.lieferantenbewertung|element:erp:findings",
        kind: "findings",
        target: "edge:interface:element:einkauf.lieferantenbewertung|element:erp",
        count: 2,
        severity: "warning",
        codes: ["C4V-IF-002", "C4V-LOC-001"],
        label: { key: "views.badge.findings", params: { count: 2 } },
      },
    ]);
    expect(bewertung("keyUser").map((badge) => [badge.kind, badge.id])).toEqual([
      ["finding", "badge:edge:interface:einkauf.erp_bewertung:C4V-IF-002"],
      ["finding", "badge:edge:interface:einkauf.erp_bewertung:C4V-LOC-001"],
    ]);
  });

  test("a partial model never folds an asset into a system mistaken for a zone", () => {
    const erp = system("erp");
    const press = asset("press", { zone: "erp", tags: ["ot"] });
    const graph = deriveView(
      model(erp, press),
      landscape({ audience: "management", filters: { tags: ["ot"] } }),
      [],
    );
    expect(graph.nodes.some((node) => node.element === press.key)).toBe(true);
    expect(
      graph.badges.some((badge) => badge.kind === "collapsed" && badge.target === erp.key),
    ).toBe(false);
  });

  test("Experts see technical details: ids, levels, protocols, formats, triggers, middleware", () => {
    const lieferavis = (audience: Audience) =>
      view(audience).edges.find((edge) => edge.id === "edge:interface:erp_kunde_lieferavis")
        ?.details;
    expect(lieferavis("expert")).toEqual({
      carries: ["data:lieferschein"],
      protocol: "as2",
      format: "edifact",
      trigger: { kind: "event" },
      middleware: "element:edi",
    });
    expect(lieferavis("keyUser")).toEqual({ carries: ["data:lieferschein"] });

    const erp = (audience: Audience) =>
      view(audience).nodes.find((node) => node.id === "element:erp")?.details;
    expect(erp("expert")).toMatchObject({ id: "erp", level: 4, systemCategory: "erp" });
    expect(erp("keyUser")).not.toHaveProperty("id");
    expect(erp("keyUser")).not.toHaveProperty("level");
    expect(erp("keyUser")).toMatchObject({ systemCategory: "erp", vendor: "Beispiel ERP AG" });
  });

  test("Management sees no carried data and no usage purposes", () => {
    const dmsUsage = (audience: Audience) =>
      view(audience, { level: "L1", focus: "org:vertrieb" }).edges.find(
        (edge) => edge.id === "edge:uses:group:org:vertrieb|element:dms",
      );
    expect(dmsUsage("keyUser")).toMatchObject({
      label: { text: "Angebote und Auftragsbestätigungen ablegen" },
      details: { purposes: ["Angebote und Auftragsbestätigungen ablegen"] },
    });
    const management = dmsUsage("management");
    expect(management?.label).toBeUndefined();
    expect(management?.details).toEqual({});
  });

  test("Management shows edge labels with text only on hover or selection; chips and badges stay", () => {
    const edges = view("management").edges;
    const onDemand = edges.filter((edge) => edge.labelOnDemand);
    expect(onDemand.map((edge) => edge.id)).toContain("edge:interface:element:crm|element:erp");
    // Only labelled edges without a badge or a step: the label stays in the graph (hover,
    // selection, accessible name).
    const badged = new Set(view("management").badges.map((badge) => badge.target));
    for (const edge of onDemand) {
      expect(edge.label, edge.id).toBeDefined();
      expect(badged.has(edge.id), edge.id).toBe(false);
      expect(edge.details.steps ?? [], edge.id).toEqual([]);
    }
    // A label with a finding badge stays beside its route.
    const bewertung = edges.find(
      (edge) => edge.id === "edge:interface:element:einkauf.lieferantenbewertung|element:erp",
    );
    expect(badged.has(bewertung?.id ?? "")).toBe(true);
    expect(bewertung?.label).toBeDefined();
    expect(bewertung).not.toHaveProperty("labelOnDemand");
    // So does a journey label with its step chips.
    const o2c = deriveView(
      exampleModel(),
      journey("process:o2c", { audience: "management" }),
      exampleDiagnostics(),
      { stepSequences: exampleStepSequences() },
    );
    const stepped = o2c.edges.filter((edge) => (edge.details.steps ?? []).length > 0);
    expect(stepped.length).toBeGreaterThan(0);
    for (const edge of stepped) expect(edge, edge.id).not.toHaveProperty("labelOnDemand");
    // Key users and Experts see every label.
    for (const audience of ["keyUser", "expert"] as const) {
      expect(view(audience).edges.filter((edge) => edge.labelOnDemand)).toEqual([]);
    }
  });

  test("every preset differs from the others", () => {
    const presets = Object.values(AUDIENCE_PRESETS).map((preset) => JSON.stringify(preset));
    expect(new Set(presets).size).toBe(presets.length);
  });
});
