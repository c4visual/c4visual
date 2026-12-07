import { diff } from "@c4visual/model";
import { deriveView, layoutView } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { asset, department, iface, model, module, system, zone } from "./builders";
import { expectOrthogonalRoutes, expectRoutesBetweenEndpoints } from "./layout-checks";
import { landscape } from "./request";

const fixture = () =>
  model(
    department("it"),
    department("shop"),
    system("a", { owner: "it", tags: ["core"] }),
    system("b", { owner: "shop", tags: ["core"] }),
    system("c", { owner: "shop", tags: ["other"] }),
    system("d", { owner: "shop", tags: ["other"] }),
    system("isolated", { owner: "it", tags: ["other"] }),
    iface("ab", "a", "b"),
    iface("bc", "b", "c"),
    iface("cd", "c", "d"),
  );
const nodes = (graph: ReturnType<typeof deriveView>) => graph.nodes.map((n) => n.id);

describe("landscape neighbourhood", () => {
  test("one hop in either edge direction; hide unrelated cards and prune their groups/edges", () => {
    const graph = deriveView(fixture(), { ...landscape(), around: "element:b" as const });
    expect(nodes(graph)).toEqual(["element:a", "element:b", "element:c"]);
    expect(graph.edges.map((e) => e.elements)).toEqual([["interface:ab"], ["interface:bc"]]);
    expect(graph.groups.map((g) => g.id)).toEqual(["group:org:it", "group:org:shop"]);
    expect(graph.neighbourhood).toEqual({ around: "element:b", steps: 1, hidden: 2 });
    expect(graph.nodes.find((n) => n.id === "element:b")?.emphasis).toBe("focus");
  });
  test("two hops widen exactly once; isolated cards stay hidden", () => {
    const graph = deriveView(fixture(), {
      ...landscape(),
      around: "element:a" as const,
      steps: 2 as const,
    });
    expect(nodes(graph)).toEqual(["element:a", "element:b", "element:c"]);
    expect(graph.neighbourhood).toEqual({ around: "element:a", steps: 2, hidden: 2 });
  });
  test("filters still apply to neighbours, while the selected centre stays visible", () => {
    const graph = deriveView(fixture(), {
      ...landscape({ filters: { tags: ["other"] } }),
      around: "element:a" as const,
    });
    expect(nodes(graph)).toEqual(["element:a"]);
    expect(graph.edges).toEqual([]);
    expect(graph.neighbourhood?.hidden).toBe(3);
  });
  test("filter before collapse: centre's group stays open and other counts include only neighbours", () => {
    const graph = deriveView(fixture(), {
      ...landscape({ collapsed: "all" }),
      around: "element:a" as const,
    });
    expect(nodes(graph)).toEqual(["element:a"]);
    expect(graph.groups.find((g) => g.id === "group:org:it")?.collapsed).toBeUndefined();
    expect(
      graph.groups
        .find((g) => g.id === "group:org:shop")
        ?.collapsed?.counts.map(({ kind, count }) => ({ kind, count })),
    ).toEqual([{ kind: "system", count: 1 }]);
    expect(graph.neighbourhood?.hidden).toBe(3);
    expect(graph.edges).toHaveLength(1);
  });
  test("an unknown centre fails explicitly; the ordinary view is unchanged", () => {
    expect(() =>
      deriveView(fixture(), { ...landscape(), around: "element:missing" as const }),
    ).toThrow("focusNotFound");
    const graph = deriveView(fixture(), landscape());
    expect(nodes(graph)).toHaveLength(5);
    expect(graph.neighbourhood).toBeUndefined();
  });
  test("comparison ghosts participate in adjacency; input order and inputs stay unchanged", () => {
    const before = fixture();
    const head = model(
      ...Object.values(before.elements).filter(
        (e) => e.key !== "element:c" && e.key !== "interface:bc" && e.key !== "interface:cd",
      ),
    );
    const request = { ...landscape(), around: "element:b" as const };
    const context = { changes: { base: before, diff: diff(before, head) } };
    const graph = deriveView(head, request, [], context);
    expect(nodes(graph)).toEqual(["element:a", "element:b", "element:c"]);
    expect(graph.nodes.find((n) => n.id === "element:c")?.change).toBe("removed");
    expect(graph).toEqual(
      deriveView(
        { ...head, elements: Object.fromEntries(Object.entries(head.elements).reverse()) },
        request,
        [],
        context,
      ),
    );
    expect(nodes(deriveView(before, landscape()))).toHaveLength(5);
  });
  test("a folded part uses its containing card without inventing a separate node", () => {
    const built = model(...Object.values(fixture().elements), module("a.sales"));
    const graph = deriveView(built, { ...landscape(), around: "element:a.sales" as const });
    expect(nodes(graph)).toEqual(["element:a", "element:b"]);
    expect(graph.nodes[0]?.emphasis).toBe("focus");
    expect(graph.neighbourhood?.around).toBe("element:a.sales");
  });
  describe("a centre whose parts are drawn", () => {
    const compound = () =>
      model(
        department("it"),
        department("shop"),
        system("mes", { owner: "it" }),
        system("erp", { owner: "it" }),
        module("erp.sales"),
        module("erp.stock"),
        system("crm", { owner: "shop" }),
        system("far", { owner: "shop" }),
        zone("halle_1"),
        asset("presse_3", { zone: "halle_1" }),
        asset("presse_4", { zone: "halle_1" }),
        iface("int_1", "presse_3", "mes"),
        iface("int_2", "erp.sales", "crm"),
        iface("int_3", "crm", "far"),
        iface("int_4", "mes", "far"),
      );
    const ends = (graph: ReturnType<typeof deriveView>) =>
      graph.edges.map((e) => [e.source, e.target]);
    test("a zone keeps its assets and the neighbours their lines reach", () => {
      const graph = deriveView(compound(), { ...landscape(), around: "element:halle_1" as const });
      expect(nodes(graph)).toEqual([
        "element:halle_1",
        "element:mes",
        "element:presse_3",
        "element:presse_4",
      ]);
      expect(ends(graph)).toEqual([["element:presse_3", "element:mes"]]);
      expect(graph.nodes.filter((n) => n.emphasis === "focus").map((n) => n.id)).toEqual([
        "element:halle_1",
      ]);
      expect(graph.neighbourhood).toEqual({ around: "element:halle_1", steps: 1, hidden: 3 });
    });
    test("a system keeps its modules; the second hop starts at the neighbours", () => {
      const request = landscape({ level: "L3", focus: "element:erp" });
      const one = deriveView(compound(), { ...request, around: "element:erp" as const });
      expect(nodes(one)).toEqual([
        "element:crm",
        "element:erp",
        "element:erp.sales",
        "element:erp.stock",
      ]);
      expect(ends(one)).toEqual([["element:erp.sales", "element:crm"]]);
      expect(one.neighbourhood?.hidden).toBe(0);
      const two = deriveView(compound(), {
        ...landscape(),
        around: "element:halle_1" as const,
        steps: 2 as const,
      });
      expect(nodes(two)).toEqual([
        "element:far",
        "element:halle_1",
        "element:mes",
        "element:presse_3",
        "element:presse_4",
      ]);
    });
  });
  test("actual layout stays deterministic, orthogonal and endpoint-connected", async () => {
    const graph = deriveView(fixture(), { ...landscape(), around: "element:b" as const });
    const original = JSON.stringify(graph);
    const first = await layoutView(graph);
    const second = await layoutView(graph);
    expect(first).toEqual(second);
    expectOrthogonalRoutes(first);
    expectRoutesBetweenEndpoints(first);
    expect(JSON.stringify(graph)).toBe(original);
  });
});
