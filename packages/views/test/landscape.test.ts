import { isElementKey } from "@c4visual/model";
import {
  AUDIENCES,
  deriveView,
  itemElement,
  type LandscapeRequest,
  LEADING_DATA_SUMMARY_MIN,
  type ViewFilters,
  type ViewRequest,
  ViewRequestError,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { finding, group, iface, masterData, model, module, system } from "./builders";
import { exampleDiagnostics, exampleModel } from "./example";
import { landscape } from "./request";

function view(request: Partial<LandscapeRequest> = {}) {
  return deriveView(exampleModel(), landscape(request), exampleDiagnostics());
}

function nodeIds(request: Partial<LandscapeRequest>): string[] {
  return view(request).nodes.map((node) => node.id);
}

describe("focus", () => {
  const error = (request: Partial<LandscapeRequest>) => {
    try {
      view(request);
    } catch (thrown) {
      return thrown instanceof ViewRequestError ? [thrown.code, thrown.focus] : thrown;
    }
    return undefined;
  };

  test("L1 to L3 need a focus that exists", () => {
    expect(error({ level: "L1" })).toEqual(["focusRequired", undefined]);
    expect(error({ level: "L2" })).toEqual(["focusRequired", undefined]);
    expect(error({ level: "L3", focus: "element:sap" })).toEqual(["focusNotFound", "element:sap"]);
    expect(error({ level: "L0", focus: "element:sap" })).toEqual(["focusNotFound", "element:sap"]);
  });

  test("L1 needs a department or site, L2 and L3 a system or one of its parts", () => {
    expect(error({ level: "L1", focus: "element:erp" })).toEqual(["focusKind", "element:erp"]);
    expect(error({ level: "L2", focus: "element:kunde" })).toEqual(["focusKind", "element:kunde"]);
    expect(error({ level: "L3", focus: "element:cnc_01" })).toEqual([
      "focusKind",
      "element:cnc_01",
    ]);
    expect(view({ level: "L2", focus: "element:erp.app.api" })).toEqual(
      view({ level: "L2", focus: "element:erp" }),
    );
  });

  test("an unknown view type is rejected", () => {
    const request = { ...landscape(), type: "interfaceCatalog" } as unknown as ViewRequest;
    expect(() => deriveView(exampleModel(), request)).toThrow(ViewRequestError);
  });

  test("L0 highlights a given focus", () => {
    const graph = view({ focus: "element:mes" });
    expect(graph.nodes.filter((node) => node.emphasis !== undefined)).toMatchObject([
      { id: "element:mes", emphasis: "focus" },
    ]);
    const department = view({ focus: "org:it" });
    expect(department.groups.find((group) => group.id === "group:org:it")?.emphasis).toBe("focus");
  });

  test("the L1 focus is a group, L2 and L3 focus the system node", () => {
    expect(view({ level: "L1", focus: "org:einkauf" }).groups).toContainEqual({
      id: "group:org:einkauf",
      kind: "department",
      element: "org:einkauf",
      label: { text: "Einkauf" },
      emphasis: "focus",
    });
    for (const level of ["L2", "L3"] as const) {
      const focused = view({ level, focus: "element:wms" }).nodes.filter(
        (node) => node.emphasis === "focus",
      );
      expect(focused.map((node) => node.id)).toEqual(["element:wms"]);
    }
  });

  test("L3 partners are context, L2 partners are content", () => {
    const emphasis = (level: "L2" | "L3") =>
      view({ level, focus: "element:wms" }).nodes.find((node) => node.id === "element:erp")
        ?.emphasis;
    expect(emphasis("L2")).toBeUndefined();
    expect(emphasis("L3")).toBe("context");
  });
});

describe("filters", () => {
  const filtered = (filters: ViewFilters, request: Partial<LandscapeRequest> = {}) =>
    nodeIds({ ...request, filters }).filter((id) => id.startsWith("element:"));

  test("sites keep elements there and elements without a declared site", () => {
    const ids = filtered({ sites: ["org:werk_b"] });
    expect(ids).toContain("element:erp"); // werk_a + werk_b
    expect(ids).toContain("element:crm"); // no site
    expect(ids).toContain("element:cnc_01");
    expect(ids).not.toContain("element:wms"); // werk_a only
    expect(ids).not.toContain("element:ot_werk_a");
    expect(ids).not.toContain("element:bde_werk_a");
  });

  test("departments keep systems the departments own or use", () => {
    expect(filtered({ departments: ["org:einkauf"], systemCategories: [] })).toEqual(
      [
        "element:cnc_01",
        "element:cnc_02",
        "element:dms",
        "element:edge_werk_b",
        "element:einkauf.lieferantenbewertung",
        "element:erp",
        "element:kunde",
        "element:lieferant",
        "element:ot_werk_a",
        "element:ot_werk_b",
        "element:bde_werk_a",
        "element:sps_montage",
        "element:spediteur",
      ].sort(),
    );
  });

  test("system categories only affect systems", () => {
    const ids = filtered({ systemCategories: ["erp", "mes"] });
    expect(ids.filter((id) => !/cnc|edge_|bde|sps|ot_|kunde|lieferant|spediteur/.test(id))).toEqual(
      ["element:erp", "element:mes"],
    );
  });

  test("tags keep tagged landscape elements", () => {
    expect(filtered({ tags: ["geschäftskritisch"] })).toEqual(["element:erp"]);
  });

  test("origin separates catalog from local elements and interfaces", () => {
    expect(filtered({ origin: "local" })).toEqual([
      "element:einkauf.lieferantenbewertung",
      "element:produktion.schichtplan",
    ]);
    const catalog = view({ filters: { origin: "catalog" } });
    expect(catalog.nodes.some((node) => node.status.includes("local"))).toBe(false);
    expect(catalog.edges.some((edge) => edge.status.includes("local"))).toBe(false);
  });

  test("the focus is shown even if the filters drop it", () => {
    expect(
      nodeIds({ level: "L2", focus: "element:wms", filters: { sites: ["org:werk_b"] } }),
    ).toContain("element:wms");
  });
});

describe("semantics", () => {
  const graph = view({ grouping: "isa95" });
  const node = (id: string) => graph.nodes.find((candidate) => candidate.id === id);
  const edge = (id: string) => graph.edges.find((candidate) => candidate.id === id);

  test("categories: ISA-95 band or external", () => {
    expect(
      ["erp", "mes", "cnc_01", "ot_werk_a", "speditionsportal", "kunde"].map(
        (id) => node(`element:${id}`)?.category,
      ),
    ).toEqual(["isa4", "isa3", "ot", "ot", "external", "external"]);
    const parts = view({ level: "L3", focus: "element:mes", audience: "expert" });
    expect(parts.nodes.every((n) => n.kind !== "container" || n.category === "isa3")).toBe(true);
  });

  test("status: local elements and interfaces, manual interfaces", () => {
    expect(node("element:einkauf.lieferantenbewertung")?.status).toEqual(["local"]);
    expect(node("element:erp")?.status).toEqual([]);
    expect(edge("edge:interface:einkauf.erp_bewertung")?.status).toEqual(["local", "manual"]);
    expect(edge("edge:interface:erp_webshop_preise")?.status).toEqual(["manual"]);
  });

  test("severity is the highest severity of the attached findings", () => {
    expect(node("element:einkauf.lieferantenbewertung")?.severity).toBe("warning");
    expect(edge("edge:interface:einkauf.erp_bewertung")?.severity).toBe("warning");
    expect(edge("edge:interface:erp_webshop_preise")?.severity).toBe("info");
    expect(edge("edge:interface:sps_erp_direkt")?.severity).toBe("warning");
    expect(node("element:erp")).not.toHaveProperty("severity");
  });

  test("findings attach to the nearest visible item and are dropped otherwise", () => {
    const findings = [
      finding("C4V-SYS-002", "info", "element:erp.pps"),
      finding("C4V-REF-001", "error", "element:erp.pps"),
      finding("C4V-MD-001", "error", "data:material.dispo"),
      finding("C4V-ORG-002", "error", "org:muster"),
    ];
    const l0 = deriveView(exampleModel(), landscape(), findings);
    expect(
      l0.badges.map((badge) => [
        badge.target,
        badge.kind,
        "severity" in badge ? badge.severity : undefined,
      ]),
    ).toEqual([
      ["element:erp", "finding", "error"],
      ["element:erp", "finding", "info"],
    ]);
    expect(l0.nodes.find((n) => n.id === "element:erp")?.severity).toBe("error");
    const l1 = deriveView(
      exampleModel(),
      landscape({ level: "L1", focus: "org:produktion" }),
      findings,
    );
    expect(l1.badges.map((badge) => badge.target)).toContain("data:material.dispo");
  });

  test("every node and edge carries element keys of the model", () => {
    for (const level of ["L0", "L1", "L2", "L3"] as const) {
      const focus = level === "L0" ? undefined : level === "L1" ? "org:vertrieb" : "element:erp";
      const graph = view({ level, audience: "expert", ...(focus ? { focus } : {}) });
      for (const n of graph.nodes) {
        expect(isElementKey(n.element)).toBe(true);
        expect(exampleModel().elements[n.element]).toBeDefined();
      }
      for (const e of graph.edges) {
        expect(e.elements.length).toBeGreaterThan(0);
        expect(e.elements.every((key) => isElementKey(key))).toBe(true);
      }
    }
  });

  test("the legend lists exactly the values in the graph, with i18n keys", () => {
    expect(graph.legend.filter((entry) => entry.facet === "category")).toEqual([
      { facet: "category", value: "isa4", label: { key: "views.legend.category.isa4" } },
      { facet: "category", value: "isa3", label: { key: "views.legend.category.isa3" } },
      { facet: "category", value: "ot", label: { key: "views.legend.category.ot" } },
      { facet: "category", value: "external", label: { key: "views.legend.category.external" } },
    ]);
    const small = deriveView(model(system("erp", { owner: "it" })), landscape());
    expect(small.legend.map((entry) => `${entry.facet}:${entry.value}`)).toEqual([
      "kind:system",
      "category:isa4",
    ]);
  });

  test("graphs are plain JSON", () => {
    const graph = view({ level: "L2", focus: "element:erp", audience: "expert" });
    expect(JSON.parse(JSON.stringify(graph))).toEqual(graph);
  });

  test("actors' usage is drawn at L0", () => {
    expect(edge("edge:uses:element:kunde|element:webshop")).toMatchObject({
      kind: "uses",
      elements: ["element:kunde", "element:webshop"],
    });
  });

  test("departments using a system are node data", () => {
    expect(node("element:erp")?.details.usedBy).toEqual([
      "org:einkauf",
      "org:produktion",
      "org:vertrieb",
    ]);
  });

  test("dangling references draw what resolves", () => {
    const broken = model(
      system("erp", { owner: "ghost" }),
      module("erp.pps"),
      iface("erp_x", "erp.pps", "missing"),
    );
    const graph = deriveView(broken, landscape({ level: "L3", focus: "element:erp" }));
    expect(graph.groups).toContainEqual({
      id: "group:org:ghost",
      kind: "department",
      element: "org:ghost",
      label: { text: "ghost" },
    });
    expect(graph.edges).toEqual([]);
  });
});

describe("the Stammdaten a hub system leads are one summary node", () => {
  const SUMMARY = "summary:leadingData";
  const isStammdaten = (kind: string) => kind === "masterData" || kind === "attributeGroup";

  test.each(AUDIENCES)(
    "the ERP's L2 for %s: one node for the five objects it leads",
    (audience) => {
      const graph = view({ level: "L2", focus: "element:erp", audience });
      expect(graph.nodes.filter((n) => isStammdaten(n.kind)).map((n) => n.id)).toEqual([SUMMARY]);
      const summary = graph.nodes.find((n) => n.id === SUMMARY);
      expect(summary).toMatchObject({
        element: "element:erp",
        kind: "masterData",
        label: "",
        status: [],
        details: {},
        summary: {
          kind: "leadingData",
          label: { key: "views.landscape.summary.leadingData", params: { count: 5 } },
          // only what it leads: the groups of these objects it consumes are edges
          elements: [
            "data:arbeitsplan",
            "data:kunde.kaufmaennisch",
            "data:lieferant",
            "data:material.dispo",
            "data:material.einkauf",
            "data:material.vertrieb",
            "data:stueckliste.fertigung",
          ],
        },
      });
      expect(summary?.parent).toBeUndefined();
      // One `leading` edge for everything it leads, and one `consumes` edge with each system
      // leading a group of these objects that the ERP consumes: from
      // that system to the summary, as every `consumes` edge runs to the consumer.
      const edge = (source: string, elements: readonly string[]) => ({
        id: `edge:consumes:${source}|${SUMMARY}`,
        kind: "consumes",
        source,
        target: SUMMARY,
        elements,
        bidirectional: false,
        status: [],
        details: {},
      });
      expect(graph.edges.filter((e) => e.source === SUMMARY || e.target === SUMMARY)).toEqual([
        edge("element:crm", ["data:kunde.kontakt", "element:crm"]),
        edge("element:plm", [
          "data:material.konstruktion",
          "data:stueckliste.konstruktion",
          "element:plm",
        ]),
        {
          id: `edge:leading:${SUMMARY}|element:erp`,
          kind: "leading",
          source: SUMMARY,
          target: "element:erp",
          elements: [
            "data:arbeitsplan",
            "data:kunde.kaufmaennisch",
            "data:lieferant",
            "data:material.dispo",
            "data:material.einkauf",
            "data:material.vertrieb",
            "data:stueckliste.fertigung",
            "element:erp",
          ],
          bidirectional: false,
          status: [],
          details: {},
        },
      ]);
      expect(graph.edges.filter((e) => e.kind === "consumes" && e.target !== SUMMARY)).toEqual([]);
      // It stands for several elements: no element panel, the canvas opens the Stammdaten map.
      expect(itemElement(graph, SUMMARY)).toBeUndefined();
    },
  );

  test("Experts keep the transaction data the ERP creates", () => {
    const graph = view({ level: "L2", focus: "element:erp", audience: "expert" });
    expect(graph.nodes.filter((n) => n.kind === "transactionData")).toHaveLength(5);
  });

  test("findings on the folded Stammdaten go to the summary node", () => {
    const graph = view({ level: "L2", focus: "element:erp" });
    expect(graph.badges.filter((b) => b.target === SUMMARY).map((b) => b.label)).toEqual([
      { key: "views.badge.finding", params: { code: "C4V-MD-003", count: 1 } },
    ]);
    expect(graph.nodes.find((n) => n.id === SUMMARY)?.severity).toBe("warning");
  });

  test("a system leading fewer objects draws them one by one (the PLM leads two)", () => {
    const graph = view({ level: "L2", focus: "element:plm" });
    expect(graph.nodes.some((n) => n.summary !== undefined)).toBe(false);
    expect(graph.nodes.filter((n) => isStammdaten(n.kind)).map((n) => n.id)).toEqual([
      "data:material",
      "data:material.konstruktion",
      "data:stueckliste",
      "data:stueckliste.konstruktion",
    ]);
  });

  /**
   * A hub leading `leads` objects (two groups of the first, consuming a third of it from
   * `other`), consuming one more object.
   */
  const hub = (leads: number) =>
    model(
      system("hub", { owner: "it" }),
      system("other", { owner: "it" }),
      masterData("a"),
      group("a.x", { leading: "hub" }),
      group("a.y", { leading: "hub" }),
      group("a.z", { leading: "other", consumers: ["hub"] }),
      group("a.w", { leading: "other" }),
      ...["b", "c", "d"].slice(0, leads - 1).map((path) => masterData(path, { leading: "hub" })),
      masterData("e", { leading: "other", consumers: ["hub"] }),
    );
  const hubView = (leads: number) =>
    deriveView(hub(leads), landscape({ level: "L2", focus: "element:hub" }));

  test(`from ${LEADING_DATA_SUMMARY_MIN} objects on (an object counts once)`, () => {
    expect(LEADING_DATA_SUMMARY_MIN).toBe(3);
    const below = hubView(LEADING_DATA_SUMMARY_MIN - 1);
    expect(below.nodes.map((n) => n.id)).toEqual([
      "data:a",
      "data:a.x",
      "data:a.y",
      "data:a.z",
      "data:b",
      "data:e",
      "element:hub",
    ]);
    const folded = hubView(LEADING_DATA_SUMMARY_MIN);
    // `other` leads the group a.z the hub consumes: drawn for its `consumes` edge to the summary.
    expect(folded.nodes.map((n) => n.id)).toEqual([
      "data:e",
      "element:hub",
      "element:other",
      SUMMARY,
    ]);
    expect(folded.nodes.find((n) => n.id === SUMMARY)?.summary).toEqual({
      kind: "leadingData",
      label: { key: "views.landscape.summary.leadingData", params: { count: 3 } },
      elements: ["data:a.x", "data:a.y", "data:b", "data:c"],
    });
  });

  test("objects it only consumes stay their own nodes; groups of folded ones are an edge", () => {
    const graph = hubView(4);
    expect(graph.edges.map((e) => [e.id, e.elements])).toEqual([
      ["edge:consumes:data:e|element:hub", ["data:e", "element:hub"]],
      [`edge:consumes:element:other|${SUMMARY}`, ["data:a.z", "element:other"]],
      [
        `edge:leading:${SUMMARY}|element:hub`,
        ["data:a.x", "data:a.y", "data:b", "data:c", "data:d", "element:hub"],
      ],
    ]);
  });

  test("a folded object it consumes as a whole (object-level consumers) has no card", () => {
    // Spec §8: an object's `consumers` consume at least one of its groups. It leads a.x, so the
    // object is folded; the object has no leading system, so there is no edge either.
    const whole = model(
      system("hub", { owner: "it" }),
      masterData("a", { consumers: ["hub"] }),
      group("a.x", { leading: "hub" }),
      ...["b", "c"].map((path) => masterData(path, { leading: "hub" })),
    );
    const graph = deriveView(whole, landscape({ level: "L2", focus: "element:hub" }));
    expect(graph.nodes.map((n) => n.id)).toEqual(["element:hub", SUMMARY]);
    expect(graph.nodes.find((n) => n.id === SUMMARY)?.summary).toEqual({
      kind: "leadingData",
      label: { key: "views.landscape.summary.leadingData", params: { count: 3 } },
      elements: ["data:a.x", "data:b", "data:c"],
    });
    expect(graph.edges.map((e) => e.id)).toEqual([`edge:leading:${SUMMARY}|element:hub`]);
  });

  test("a consumed group of a folded object without a drawn leading system keeps its card", () => {
    const orphan = model(
      system("hub", { owner: "it" }),
      system("other", { owner: "it", tags: ["legacy"] }),
      masterData("a"),
      group("a.x", { leading: "hub" }),
      group("a.z", { consumers: ["hub"] }),
      group("a.v", { leading: "other", consumers: ["hub"] }),
      ...["b", "c"].map((path) => masterData(path, { leading: "hub" })),
    );
    const graph = deriveView(
      orphan,
      landscape({ level: "L2", focus: "element:hub", filters: { tags: ["core"] } }),
    );
    // a.z has no leading system, the tag filter hides a.v's: their cards, in their object's
    expect(graph.nodes.map((n) => [n.id, n.parent])).toEqual([
      ["data:a", undefined],
      ["data:a.v", "data:a"],
      ["data:a.z", "data:a"],
      ["element:hub", "group:org:it"],
      [SUMMARY, undefined],
    ]);
    expect(graph.edges.map((e) => e.id)).toEqual([
      "edge:consumes:data:a.v|element:hub",
      "edge:consumes:data:a.z|element:hub",
      `edge:leading:${SUMMARY}|element:hub`,
    ]);
  });

  test("its findings attach there: the folded objects' and those of their other groups", () => {
    const findings = [
      finding("C4V-MD-001", "error", "data:b"),
      finding("C4V-MD-003", "warning", "data:a.z"),
      finding("C4V-MD-002", "info", "data:a"),
      finding("C4V-MD-003", "warning", "data:e"),
      finding("C4V-MD-004", "warning", "data:a.w"),
    ];
    const graph = deriveView(hub(3), landscape({ level: "L2", focus: "element:hub" }), findings);
    expect(graph.badges.map((b) => [b.target, b.kind === "finding" ? b.code : b.kind])).toEqual([
      ["data:e", "C4V-MD-003"],
      [SUMMARY, "C4V-MD-001"],
      [SUMMARY, "C4V-MD-002"],
      [SUMMARY, "C4V-MD-003"],
      [SUMMARY, "C4V-MD-004"],
    ]);
    expect(graph.nodes.find((n) => n.id === SUMMARY)?.severity).toBe("error");
  });
});
