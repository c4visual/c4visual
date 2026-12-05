import { type CompanyModel, diff, type ModelElement } from "@c4visual/model";
import {
  AUDIENCES,
  COLLAPSE_AUTO_MAX_CARDS,
  deriveView,
  GROUP_COUNT_KINDS,
  LANDSCAPE_GROUPINGS,
  type LandscapeRequest,
  layoutView,
  type ViewBadge,
  type ViewGraph,
  type ViewNode,
} from "@c4visual/views";
import { beforeAll, describe, expect, test } from "vitest";
import { COLLAPSED_GROUP_HEIGHT, collapsedGroupSize } from "../src/layout/sizes";
import { actor, department, iface, model, role, site, system } from "./builders";
import { scenarioChanges, scenarioHead } from "./changes-fixture";
import { exampleDiagnostics, exampleModel } from "./example";
import { layoutOnce } from "./layout-once";
import { outline } from "./outline";
import { landscape } from "./request";
import { warmUpLayout } from "./warm-up";

// Collapsible groups and bundled edges of the landscape: `LandscapeRequest.collapsed`.

function view(request: Partial<LandscapeRequest> = {}): ViewGraph {
  return deriveView(exampleModel(), landscape(request), exampleDiagnostics());
}

const collapsedIds = (graph: ViewGraph) =>
  graph.groups.filter((group) => group.collapsed !== undefined).map((group) => group.id);

/** The group a node of `graph` lies in, through its enclosing nodes. */
function groupOf(graph: ViewGraph, node: ViewNode): string | undefined {
  const groups = new Set(graph.groups.map((group) => group.id));
  let current: ViewNode | undefined = node;
  while (current?.parent !== undefined) {
    if (groups.has(current.parent)) return current.parent;
    const parent: string = current.parent;
    current = graph.nodes.find((other) => other.id === parent);
  }
  return undefined;
}

const findingCount = (badges: readonly ViewBadge[]) =>
  badges
    .filter((badge) => badge.kind === "finding" || badge.kind === "findings")
    .reduce((sum, badge) => sum + badge.count, 0);

describe("which groups collapse", () => {
  test("without `collapsed` nothing collapses; groups with cards say that they can", () => {
    const graph = view({ grouping: "department" });
    expect(collapsedIds(graph)).toEqual([]);
    // Only the lines of one look between the same two boxes are bundled (`bundleEdges`), which
    // name the edges they stand for; no edge is bundled for a collapsed group.
    expect(graph.edges.some((edge) => edge.bundle !== undefined && !edge.bundle.edges)).toBe(false);
    for (const group of graph.groups) {
      const holds = graph.nodes.some((node) => groupOf(graph, node) === group.id);
      expect(group.collapsible === true, group.id).toBe(holds);
    }
    // An empty list is the same request; the flag aside, the graph is the one without collapsing.
    expect(view({ grouping: "department", collapsed: [] })).toEqual(graph);
    expect(graph.nodes.length).toBeGreaterThan(10);
  });

  test("a list collapses the groups it names and ignores other ids", () => {
    const graph = view({
      grouping: "department",
      collapsed: ["group:org:it", "group:org:nirgends", "element:erp"],
    });
    expect(collapsedIds(graph)).toEqual(["group:org:it"]);
    expect(graph.nodes.some((node) => node.id === "element:erp")).toBe(false);
    expect(graph.nodes.some((node) => node.id === "element:mes")).toBe(true);
    // The IT's interfaces to the MES card are one bundle between the group and the card.
    const bundle = graph.edges.find(
      (edge) => edge.id === "edge:interface:element:mes|group:org:it",
    );
    expect(bundle?.bundle).toEqual({ count: 2 });
    expect(bundle?.elements).toEqual(["interface:erp_mes_fa", "interface:mes_erp_rm"]);
    expect(bundle?.label).toEqual({ text: "2" });
    expect(bundle?.bidirectional).toBe(true);
    expect(bundle?.details).toEqual({});
  });

  test("`all` collapses every group that holds cards", () => {
    const graph = view({ grouping: "isa95", audience: "management", collapsed: "all" });
    expect(graph.nodes).toEqual([]);
    expect(outline(graph)).toMatchInlineSnapshot(`
      "group:external [external external collapsed=1 system+3 actor] <views.landscape.group.external>
      group:level:isa3 [level isa3 collapsed=2 system] <views.landscape.group.level.isa3>
      group:level:isa4 [level isa4 severity=warning collapsed=9 system] <views.landscape.group.level.isa4>
      group:level:ot [level ot collapsed=2 zone+5 asset] <views.landscape.group.level.ot>
      --- edges
      group:level:isa3 -> group:external [interface bundle=1] "1" {interface:wms_spedition}
      group:level:isa4 -> group:external [interface bundle=2] "2" {interface:edi_lieferant_bestellung, interface:erp_kunde_lieferavis}
      group:level:isa4 -> group:level:isa3 [interface both ways bundle=4] "4" {interface:erp_mes_fa, interface:erp_wms, interface:mes_erp_rm, interface:wms_erp}
      group:level:ot -> group:level:isa3 [interface bundle=2] "2" {interface:bde_mes, interface:edge_mes}
      group:level:ot -> group:level:isa4 [interface severity=warning bundle=1] "1" {interface:sps_erp_direkt}
      group:external -> group:level:isa4 [uses bundle=1] "1" {element:kunde, element:webshop}
      --- badges
      edge:interface:group:level:isa4|group:level:ot: findings C4V-OT-001 warning x1
      group:level:isa4: findings C4V-IF-002,C4V-LOC-001 warning x5
      --- legend
      category: isa4, isa3, ot, external
      edge: interface, uses
      severity: warning"
    `);
  });

  test("`auto` at L0: the overview for Management, expanded for the others up to 40 cards", () => {
    const management = view({ audience: "management", collapsed: "auto" });
    expect(management.nodes).toEqual([]);
    expect(management).toEqual(view({ audience: "management", collapsed: "all" }));
    for (const audience of ["keyUser", "expert"] as const) {
      expect(view({ audience, collapsed: "auto" })).toEqual(view({ audience }));
    }
  });

  test("`auto` with a filter: Management sees the filtered cards expanded up to 40", () => {
    // Einkauf's shadow IT: one local system, which the overview would hide in a group card.
    const filters = { departments: ["org:einkauf"], origin: "local" } as const;
    const filtered = view({ audience: "management", collapsed: "auto", filters });
    expect(collapsedIds(filtered)).toEqual([]);
    expect(filtered.nodes.length).toBeGreaterThan(0);
    expect(filtered).toEqual(view({ audience: "management", filters }));
    // An empty filter list is no filter; an explicit choice in the URL still wins.
    expect(view({ audience: "management", collapsed: "auto", filters: { tags: [] } })).toEqual(
      view({ audience: "management", collapsed: "all" }),
    );
    expect(view({ audience: "management", collapsed: "all", filters }).nodes).toEqual([]);
    // Beyond the card limit a filtered landscape still starts collapsed.
    const many = model(
      department("it"),
      ...Array.from({ length: COLLAPSE_AUTO_MAX_CARDS + 1 }, (_, index) =>
        system(`s${index}`, { owner: "it" }),
      ),
    );
    const at = (filters: LandscapeRequest["filters"]) =>
      collapsedIds(
        deriveView(many, landscape({ audience: "management", collapsed: "auto", filters })),
      );
    expect(at({ departments: ["org:it"] })).toEqual(["group:org:it"]);
  });

  test("`auto` collapses a Key user's landscape beyond 40 cards; the example's contexts stay open", () => {
    const at = (systems: number) =>
      deriveView(
        model(
          department("it"),
          ...Array.from({ length: systems }, (_, index) => system(`s${index}`, { owner: "it" })),
        ),
        landscape({ collapsed: "auto" }),
      );
    expect(collapsedIds(at(COLLAPSE_AUTO_MAX_CARDS))).toEqual([]);
    expect(collapsedIds(at(COLLAPSE_AUTO_MAX_CARDS + 1))).toEqual(["group:org:it"]);
    for (const audience of AUDIENCES) {
      for (const grouping of LANDSCAPE_GROUPINGS) {
        const unit = { level: "L1", focus: "org:vertrieb", audience, grouping } as const;
        expect(view({ ...unit, collapsed: "auto" })).toEqual(view(unit));
        for (const level of ["L2", "L3"] as const) {
          const context = { level, focus: "element:erp", audience, grouping } as const;
          expect(view({ ...context, collapsed: "auto" })).toEqual(view(context));
        }
      }
    }
  });

  // Readable at company size (2026-11-17): a context (L1–L3) counts its cards and the lanes that
  // would collapse, each about a card's room, against the same limit; beyond it every group but
  // the focus's collapses. A hub with n partners, each of its own department: n + 1 cards, n lanes.
  test.each(["L2", "L3"] as const)(
    "`auto` at %s: a hub's partners stay open up to 40 cards and lanes, collapse beyond",
    (level) => {
      const hub = (partners: number) =>
        deriveView(
          model(
            department("it"),
            system("hub", { owner: "it" }),
            ...Array.from({ length: partners }, (_, index) => [
              department(`d${index}`),
              system(`p${index}`, { owner: `d${index}` }),
              iface(`i${index}`, `p${index}`, "hub"),
            ]).flat(),
          ),
          landscape({ level, focus: "element:hub", collapsed: "auto" }),
        );
      // 19 partners: 20 cards and 19 lanes, 39 in all.
      const open = hub(19);
      expect(collapsedIds(open)).toEqual([]);
      expect(open.groups.filter((group) => group.collapsible === true)).toHaveLength(19);
      // 20 partners: 21 cards and 20 lanes, 41: every partner's lane collapses, the hub's stays.
      const closed = hub(20);
      expect(collapsedIds(closed)).toHaveLength(20);
      expect(collapsedIds(closed)).not.toContain("group:org:it");
      expect(closed.nodes.map((node) => node.id)).toEqual(["element:hub"]);
      const bundled = closed.edges.filter((edge) => edge.bundle !== undefined);
      expect(bundled.reduce((sum, edge) => sum + (edge.bundle?.count ?? 0), 0)).toBe(20);
    },
  );

  test("the focus stays: its group, and the group that holds it, never collapse", () => {
    const unit = view({ level: "L1", focus: "org:vertrieb", collapsed: "all" });
    const focus = unit.groups.find((group) => group.id === "group:org:vertrieb");
    expect(focus?.emphasis).toBe("focus");
    expect(focus?.collapsed).toBeUndefined();
    expect(focus?.collapsible).toBeUndefined();
    expect(collapsedIds(unit).length).toBeGreaterThan(0);

    const context = view({ level: "L2", focus: "element:erp", collapsed: "all" });
    const erp = context.nodes.find((node) => node.id === "element:erp");
    expect(erp?.emphasis).toBe("focus");
    expect(context.groups.find((group) => group.id === erp?.parent)?.collapsed).toBeUndefined();

    const highlighted = view({ focus: "element:mes", collapsed: "all" });
    expect(highlighted.nodes.map((node) => node.id)).toContain("element:mes");
  });

  test("a graph with collapsed groups round-trips through JSON", () => {
    const graph = view({ grouping: "site", collapsed: "all" });
    expect(JSON.parse(JSON.stringify(graph))).toEqual(graph);
  });
});

describe("nothing is dropped silently", () => {
  const cases = LANDSCAPE_GROUPINGS.flatMap((grouping) =>
    AUDIENCES.map((audience) => ({ grouping, audience })),
  );

  test.each(cases)("L0 by $grouping, $audience: the counts add up", ({ grouping, audience }) => {
    const expanded = view({ grouping, audience });
    const graph = view({ grouping, audience, collapsed: "all" });
    const collapsed = new Set(collapsedIds(graph));
    expect(collapsed.size).toBeGreaterThan(0);

    // Every card is drawn, or counted by its collapsed group, or drawn inside a counted card.
    // Management draws a zone's assets as the zone's `collapsed` badge: a collapsed group that
    // hides the zone counts them on with its cards.
    const counted = (node: ViewNode) =>
      (GROUP_COUNT_KINDS as readonly string[]).includes(node.kind);
    const badged = (badges: readonly ViewBadge[], kind: string) =>
      badges
        .filter((badge) => badge.kind === "collapsed" && badge.elementKind === kind)
        .reduce((sum, badge) => sum + badge.count, 0);
    for (const kind of GROUP_COUNT_KINDS) {
      const drawn = graph.nodes.filter((node) => node.kind === kind).length;
      const held = graph.groups
        .flatMap((group) => group.collapsed?.counts ?? [])
        .filter((part) => part.kind === kind)
        .reduce((sum, part) => sum + part.count, 0);
      expect(drawn + held + badged(graph.badges, kind), kind).toBe(
        expanded.nodes.filter((node) => node.kind === kind).length + badged(expanded.badges, kind),
      );
    }
    if (audience === "management") expect(badged(expanded.badges, "asset")).toBeGreaterThan(0);
    for (const node of expanded.nodes) {
      if (graph.nodes.some((other) => other.id === node.id)) continue;
      expect(collapsed.has(groupOf(expanded, node) ?? ""), node.id).toBe(true);
      if (!counted(node)) expect(node.parent, node.id).not.toBe(groupOf(expanded, node));
    }

    // Every edge is drawn as it was, in exactly one bundle, or inside one collapsed group.
    const drawnAt = (id: string) => {
      const node = expanded.nodes.find((other) => other.id === id);
      const group = node === undefined ? undefined : groupOf(expanded, node);
      return group !== undefined && collapsed.has(group) ? group : id;
    };
    let bundledEdges = 0;
    const bundledInterfaces = new Set<string>();
    for (const edge of expanded.edges) {
      const [source, target] = [drawnAt(edge.source), drawnAt(edge.target)];
      const same = graph.edges.filter((other) => other.id === edge.id);
      const bundles = graph.edges.filter(
        (other) =>
          other.bundle !== undefined &&
          other.kind === edge.kind &&
          [other.source, other.target].sort().join() === [source, target].sort().join(),
      );
      if (!collapsed.has(source) && !collapsed.has(target)) {
        expect(same, edge.id).toEqual([edge]);
      } else if (source === target) {
        expect([...same, ...bundles], edge.id).toEqual([]);
      } else {
        expect(bundles.length, edge.id).toBe(1);
        for (const element of edge.elements) expect(bundles[0]?.elements).toContain(element);
        bundledEdges += edge.kind === "interface" ? 0 : 1;
        if (edge.kind === "interface") for (const key of edge.elements) bundledInterfaces.add(key);
      }
    }
    const counts = (interfaces: boolean) =>
      graph.edges
        .filter((edge) => edge.bundle !== undefined && (edge.kind === "interface") === interfaces)
        .reduce((sum, edge) => sum + (edge.bundle?.count ?? 0), 0);
    expect(counts(true)).toBe(bundledInterfaces.size);
    expect(counts(false)).toBe(bundledEdges);
    for (const edge of graph.edges) {
      if (edge.bundle !== undefined) expect(edge.label).toEqual({ text: `${edge.bundle.count}` });
    }

    // The findings: every badge count of the expanded view is in the collapsed one.
    expect(findingCount(graph.badges)).toBe(findingCount(expanded.badges));
    const targets = new Set([...graph.groups, ...graph.nodes, ...graph.edges].map((i) => i.id));
    for (const badge of graph.badges) expect(targets.has(badge.target), badge.id).toBe(true);
  });

  test("a collapsed group shows the highest severity inside, as one findings badge", () => {
    const expanded = view({ grouping: "site", audience: "expert" });
    const graph = view({ grouping: "site", audience: "expert", collapsed: ["group:companyWide"] });
    const group = graph.groups.find((other) => other.id === "group:companyWide");
    const inside = expanded.nodes.filter((node) => groupOf(expanded, node) === group?.id);
    expect(inside.some((node) => node.severity === "warning")).toBe(true);
    expect(group?.severity).toBe("warning");
    const badges = graph.badges.filter((badge) => badge.target === group?.id);
    expect(badges.map((badge) => badge.kind)).toEqual(["findings"]);
    expect(badges[0]?.id).toBe("badge:group:companyWide:findings");
  });

  test("Management's bundled counts are always drawn, never on demand", () => {
    const graph = view({ audience: "management", collapsed: "all" });
    const bundles = graph.edges.filter((edge) => edge.bundle !== undefined);
    expect(bundles.length).toBeGreaterThan(0);
    expect(bundles.some((edge) => edge.labelOnDemand)).toBe(false);
  });
});

describe("bundled edges", () => {
  function hub(...interfaces: readonly ModelElement[]): CompanyModel {
    return model(
      department("einkauf"),
      department("it"),
      system("erp", { owner: "it" }),
      system("dms", { owner: "it" }),
      system("srm", { owner: "einkauf" }),
      actor("lieferant", { uses: ["srm"] }),
      ...interfaces,
    );
  }
  const bundleOf = (built: CompanyModel, audience: LandscapeRequest["audience"] = "keyUser") =>
    deriveView(built, landscape({ audience, collapsed: ["group:org:it"] })).edges.find(
      (edge) => edge.id === "edge:interface:element:srm|group:org:it",
    );

  test.each(AUDIENCES)("%s: manual only when every bundled interface is manual", (audience) => {
    const manual = { protocol: "manual" } as const;
    const all = hub(iface("a", "srm", "erp", manual), iface("b", "srm", "dms", manual));
    expect(bundleOf(all, audience)?.status).toEqual(["manual"]);
    expect(bundleOf(all, audience)?.bundle).toEqual({ count: 2 });
    const some = hub(iface("a", "srm", "erp", manual), iface("b", "srm", "erp"));
    expect(bundleOf(some, audience)?.status).toEqual([]);
    expect(bundleOf(some, audience)?.bundle).toEqual({ count: 2 });
  });

  test("it points from the end most of its edges start at", () => {
    const outgoing = hub(
      iface("a", "erp", "srm"),
      iface("b", "dms", "srm"),
      iface("c", "srm", "erp"),
    );
    const bundle = bundleOf(outgoing);
    expect([bundle?.source, bundle?.target]).toEqual(["group:org:it", "element:srm"]);
    expect(bundle?.bidirectional).toBe(true);
    const incoming = bundleOf(hub(iface("a", "srm", "erp")));
    expect([incoming?.source, incoming?.target]).toEqual(["element:srm", "group:org:it"]);
    expect(incoming?.bidirectional).toBe(false);
  });

  test("`uses` edges bundle the same way, and edges inside a collapsed group are not drawn", () => {
    const built = hub(iface("a", "erp", "dms"), iface("b", "srm", "erp"));
    const graph = deriveView(built, landscape({ collapsed: "all" }));
    expect(graph.edges.map((edge) => [edge.id, edge.bundle?.count])).toEqual([
      ["edge:interface:group:org:einkauf|group:org:it", 1],
      ["edge:uses:group:external|group:org:einkauf", 1],
    ]);
  });
});

describe("with a comparison", () => {
  const overlay = (request: Partial<LandscapeRequest>) =>
    deriveView(scenarioHead(), landscape(request), [], { changes: scenarioChanges() });

  test("a collapsed group counts the changes inside as a neutral badge", () => {
    const graph = overlay({ collapsed: "all" });
    const changes = Object.fromEntries(
      graph.badges
        .filter((badge) => badge.kind === "changes")
        .map((badge) => [badge.target, badge.count]),
    );
    // IT: the ERP and the renamed CRM; Produktion: the MES, the removed Schichtplan.xlsx and its
    // removed interface to the MES, which ran inside the group.
    expect(changes).toEqual({
      "group:org:it": 2,
      "group:org:produktion": 3,
      "group:org:qualitaet": 1,
    });
    const produktion = graph.groups.find((group) => group.id === "group:org:produktion");
    // The ghost is a change, not a system the group holds.
    expect(produktion?.collapsed?.counts.map((part) => [part.kind, part.count])).toEqual([
      ["system", 1],
    ]);
    expect(graph.groups.find((group) => group.id === "group:org:qualitaet")?.change).toBe("added");
    expect(graph.legend.filter((entry) => entry.facet === "change").length).toBeGreaterThan(0);
  });

  test("a change that is only an interface inside a collapsed group counts too", () => {
    // Base and head differ by one interface between two systems of IT: the overlay marks the
    // edge, not its ends, and the collapsed group does not draw the edge.
    const elements = [
      department("it", { name: "IT" }),
      system("erp", { name: "ERP", category: "erp", owner: "it" }),
      system("dms", { name: "DMS", category: "dms", owner: "it" }),
    ];
    const base = model(...elements, iface("erp_dms", "erp", "dms", { name: "Belege" }));
    const head = model(...elements, iface("erp_dms", "erp", "dms", { name: "Rechnungen" }));
    const changes = { base, diff: diff(base, head) };
    const request = landscape({ grouping: "department" });
    const expanded = deriveView(head, request, [], { changes });
    expect(expanded.nodes.filter((node) => node.change !== undefined)).toEqual([]);
    expect(expanded.edges.map((edge) => edge.change)).toEqual(["changed"]);

    const graph = deriveView(head, { ...request, collapsed: "all" }, [], { changes });
    expect(graph.edges).toEqual([]);
    expect(graph.badges.filter((badge) => badge.kind === "changes")).toMatchObject([
      { id: "badge:group:org:it:changes", target: "group:org:it", count: 1 },
    ]);

    // A new interface inside the group is one change as well.
    const added = deriveView(head, { ...request, collapsed: "all" }, [], {
      changes: { base: model(...elements), diff: diff(model(...elements), head) },
    });
    expect(added.badges.filter((badge) => badge.kind === "changes")).toMatchObject([
      { target: "group:org:it", count: 1 },
    ]);
  });

  test("a bundle counts the live interfaces, not the ghost of a removed one", () => {
    // IT's ERP and Produktion's MES: one interface stays, one was removed. Collapsed, both
    // edges are one bundle that counts the live interface only; collapsed and drawn as lines
    // between the cards (`bundleEdges`) count the same way.
    const elements = [
      department("it", { name: "IT" }),
      department("produktion", { name: "Produktion" }),
      system("erp", { name: "ERP", category: "erp", owner: "it" }),
      system("mes", { name: "MES", category: "mes", owner: "produktion" }),
      iface("erp_mes", "erp", "mes", { name: "Aufträge" }),
    ];
    const base = model(...elements, iface("mes_erp", "mes", "erp", { name: "Rückmeldungen" }));
    const head = model(...elements);
    const changes = { base, diff: diff(base, head) };
    const request = landscape({ grouping: "department", collapsed: ["group:org:it"] });
    const graph = deriveView(head, request, [], { changes });
    const bundle = graph.edges.find((edge) => edge.bundle !== undefined);
    expect(bundle?.elements).toEqual(["interface:erp_mes", "interface:mes_erp"]);
    expect(bundle?.bundle?.count).toBe(1);
    expect(bundle?.label).toEqual({ text: "1" });
    // Only ghosts: the bundle counts its edges.
    const gone = deriveView(model(...elements.slice(0, 4)), request, [], {
      changes: {
        base,
        diff: diff(base, model(...elements.slice(0, 4))),
      },
    });
    expect(gone.edges.find((edge) => edge.bundle !== undefined)?.bundle?.count).toBe(2);
  });

  test("a moved interface does not count at its previous endpoints", () => {
    const elements = [
      department("it"),
      department("produktion"),
      system("erp", { owner: "it" }),
      system("mes", { owner: "produktion" }),
      system("billing", { owner: "produktion" }),
      iface("retained", "erp", "mes"),
    ];
    const base = model(...elements, iface("moved", "erp", "mes"));
    const head = model(...elements, iface("moved", "erp", "billing"));
    const graph = deriveView(
      head,
      landscape({ audience: "management", grouping: "department", collapsed: ["group:org:it"] }),
      [],
      { changes: { base, diff: diff(base, head) } },
    );
    const old = graph.edges.find((edge) => edge.elements.includes("interface:retained"));
    expect(old?.bundle?.count).toBe(1);
  });

  test("a bundle takes its edges' common change, `changed` when they differ", () => {
    const graph = overlay({ collapsed: "all" });
    const changeOf = (id: string) => graph.edges.find((edge) => edge.id === id)?.change;
    // MES → ERP changed and the unchanged CRM interface is inside IT; the CAQ's is new.
    expect(changeOf("edge:interface:group:org:it|group:org:produktion")).toBe("changed");
    expect(changeOf("edge:interface:group:org:produktion|group:org:qualitaet")).toBe("added");
  });
});

describe("a group without cards (2026-11-17)", () => {
  // The MES of a demo company drew IT, Produktion and Teilefertigung as empty frames with a line
  // into them: Management hides the roles that use the system, and a department may use it
  // itself. Such a group is a compact card, never an empty frame.
  const users = model(
    system("mes", { owner: "it" }),
    department("it"),
    department("produktion"),
    department("einkauf", { uses: ["mes"] }),
    role("produktion.planer", { uses: ["mes"] }),
    role("produktion.meister", { uses: ["mes"] }),
  );
  const context = (audience: LandscapeRequest["audience"]) =>
    deriveView(users, landscape({ level: "L2", focus: "element:mes", audience }));

  test("Management: a user department is a card counting the roles behind its line", () => {
    const graph = context("management");
    const produktion = graph.groups.find((group) => group.id === "group:org:produktion");
    expect(produktion?.collapsed).toEqual({
      counts: [
        {
          kind: "role",
          count: 2,
          label: { key: "views.landscape.holds.role", params: { count: 2 } },
        },
      ],
    });
    // Nothing to open: no chevron, and "Alle aufklappen" does not count it.
    expect(produktion?.collapsible).toBeUndefined();
    // A department that uses the system itself is a card without a count line.
    const einkauf = graph.groups.find((group) => group.id === "group:org:einkauf");
    expect(einkauf?.collapsed).toEqual({ counts: [] });
    // Their lines still end on them.
    expect(graph.edges.map((edge) => [edge.source, edge.target].sort().join(" "))).toEqual(
      expect.arrayContaining(["element:mes group:org:einkauf", "element:mes group:org:produktion"]),
    );
    // The focus's own group holds the focus and stays open.
    expect(graph.groups.find((group) => group.id === "group:org:it")?.collapsed).toBeUndefined();
  });

  test("Key user: the department holds its roles and stays an open lane", () => {
    const graph = context("keyUser");
    const produktion = graph.groups.find((group) => group.id === "group:org:produktion");
    expect(produktion?.collapsed).toBeUndefined();
    expect(graph.nodes.filter((node) => node.parent === "group:org:produktion")).toHaveLength(2);
  });
});

describe("layout", () => {
  beforeAll(warmUpLayout);
  const laidOut = layoutOnce((request) =>
    deriveView(exampleModel(), request, exampleDiagnostics()),
  );

  test.each(LANDSCAPE_GROUPINGS)(
    "the overview by %s: one fixed card per group",
    async (grouping) => {
      const graph = await laidOut(
        landscape({ grouping, audience: "management", collapsed: "all" }),
      );
      expect(graph.groups.length).toBeGreaterThan(0);
      for (const group of graph.groups) {
        const badges = graph.badges.filter((badge) => badge.target === group.id);
        const size = collapsedGroupSize(group, badges);
        expect(group.layout, group.id).toMatchObject(size);
        expect(size.height).toBe(COLLAPSED_GROUP_HEIGHT);
      }
      for (const edge of graph.edges) {
        expect(edge.layout?.label, edge.id).toBeDefined();
        expect(edge.layout?.points.length, edge.id).toBeGreaterThan(1);
      }
      expect(graph.layout?.uncleared).toBeUndefined();
      // No card overlaps another.
      const boxes = graph.groups.map((group) => group.layout);
      for (const [index, a] of boxes.entries()) {
        for (const b of boxes.slice(index + 1)) {
          if (a === undefined || b === undefined) continue;
          const apart =
            a.x + a.width <= b.x ||
            b.x + b.width <= a.x ||
            a.y + a.height <= b.y ||
            b.y + b.height <= a.y;
          expect(apart).toBe(true);
        }
      }
    },
  );

  test("the same overview twice, and on the model in reverse order, is the same layout", async () => {
    const request = landscape({ grouping: "department", collapsed: "all" });
    const first = await laidOut(request);
    const reversed: Record<string, ModelElement> = {};
    for (const element of Object.values(exampleModel().elements).reverse()) {
      reversed[element.key] = element;
    }
    const again = await layoutView(
      deriveView({ elements: reversed as CompanyModel["elements"] }, request, exampleDiagnostics()),
    );
    expect(again).toEqual(first);
  });

  test("a group collapsed beside expanded lanes keeps the lanes' layout rules", async () => {
    const graph = await laidOut(landscape({ grouping: "isa95", collapsed: ["group:level:ot"] }));
    const ot = graph.groups.find((group) => group.id === "group:level:ot");
    expect(ot?.layout?.height).toBe(COLLAPSED_GROUP_HEIGHT);
    const isa4 = graph.groups.find((group) => group.id === "group:level:isa4");
    expect(isa4?.layout?.height).toBeGreaterThan(COLLAPSED_GROUP_HEIGHT);
    // The shop-floor band still lies below the level-4 band.
    expect(ot?.layout?.y).toBeGreaterThan((isa4?.layout?.y ?? 0) + (isa4?.layout?.height ?? 0));
  });
});

/**
 * A synthetic company of 120 systems: 12 departments at 4 sites with 10 systems each (a
 * tenth of them shop-floor systems, level 3), 5 external partners, and about 200 interfaces
 * (a chain inside every department, each department's first system to the ERP of the first, and
 * every seventh system to a system five departments on).
 */
function largeModel(): CompanyModel {
  const elements: ModelElement[] = [];
  const systems: string[] = [];
  for (let s = 0; s < 4; s++) elements.push(site(`werk${s}`, { name: `Werk ${s + 1}` }));
  for (let d = 0; d < 12; d++) {
    const dept = `abteilung${String(d).padStart(2, "0")}`;
    elements.push(department(dept, { name: `Abteilung ${d + 1}` }));
    for (let i = 0; i < 10; i++) {
      const id = `sys${String(d).padStart(2, "0")}${i}`;
      systems.push(id);
      elements.push(
        system(id, {
          name: `System ${d + 1}.${i + 1}`,
          owner: dept,
          category: i === 9 ? "mes" : "erp",
          sites: [`werk${d % 4}`],
        }),
      );
      if (i > 0) elements.push(iface(`chain_${id}`, systems[systems.length - 2] as string, id));
    }
    if (d > 0) elements.push(iface(`hub_${dept}`, `sys${String(d).padStart(2, "0")}0`, "sys000"));
  }
  for (const [index, id] of systems.entries()) {
    if (index % 7 !== 0) continue;
    const other = systems[(index + 50) % systems.length] as string;
    elements.push(iface(`cross_${id}`, id, other, index % 14 === 0 ? { protocol: "manual" } : {}));
  }
  for (let p = 0; p < 5; p++) {
    elements.push(system(`partner${p}`, { name: `Partner ${p + 1}`, external: true }));
    elements.push(iface(`ext_${p}`, `sys0${p}0`, `partner${p}`));
  }
  return model(...elements);
}

describe("a landscape of 120 systems", () => {
  beforeAll(warmUpLayout);
  const large = largeModel();

  test("the model holds 120 internal systems, more than the automatic limit", () => {
    const internal = Object.values(large.elements).filter(
      (element) => element.kind === "system" && !element.external,
    );
    expect(internal.length).toBe(120);
    expect(internal.length).toBeGreaterThan(COLLAPSE_AUTO_MAX_CARDS);
  });

  test.each(LANDSCAPE_GROUPINGS)(
    "the overview by %s lays out under 2 s on a canvas under 2400 px",
    async (grouping) => {
      const graph = deriveView(
        large,
        landscape({ grouping, audience: "keyUser", collapsed: "auto" }),
      );
      expect(graph.nodes).toEqual([]);
      const held = graph.groups
        .flatMap((group) => group.collapsed?.counts ?? [])
        .filter((part) => part.kind === "system")
        .reduce((sum, part) => sum + part.count, 0);
      expect(held).toBe(125);
      const timed = async () => {
        const started = Date.now();
        const laid = await layoutView(graph);
        return { laid, elapsed: Date.now() - started };
      };
      const first = await timed();
      const second = await timed();
      // The faster of the two runs: the runners share one machine, and one starved run says
      // nothing about the layout.
      // The product's two-second budget applies to an ordinary run. Coverage instruments
      // both layouts, but still checks their size and identical results below.
      if (process.env.C4V_MEASURE_COVERAGE !== "1") {
        expect(Math.min(first.elapsed, second.elapsed)).toBeLessThan(2000);
      }
      expect(first.laid.layout?.width).toBeLessThan(2400);
      expect(first.laid.layout?.height).toBeLessThan(2400);
      expect(second.laid).toEqual(first.laid);
    },
  );
});
