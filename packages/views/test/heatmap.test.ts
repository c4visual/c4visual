import { capabilityCoverage } from "@c4visual/model";
import { deriveView, ViewRequestError } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { heatmapGrade } from "../src/capabilities/derive-heatmap";
import { capability, department, model, module, process, system, withScales } from "./builders";
import { exampleDiagnostics, exampleModel } from "./example";
import { heatmap } from "./request";

/** Two domains: sales (one catalog system, one local tool) and quality (a gap). */
function capabilities() {
  return model(
    department("vertrieb"),
    capability("sales", { name: "Vertrieb", properties: { criticality: "hoch" } }),
    capability("quotes", { parent: "sales", properties: { criticality: "hoch" } }),
    capability("pricing", { parent: "sales", properties: { criticality: "mittel" } }),
    capability("quality"),
    capability("inspection", { parent: "quality" }),
    system("crm", { supports: ["quotes"] }),
    system("vertrieb.preisliste", { local: true, supports: ["pricing"] }),
    system("erp"),
    module("erp.sd", { supports: ["pricing"] }),
    process("o2c", { department: "vertrieb", capabilities: ["quotes"] }),
  );
}

describe("capability heatmap", () => {
  test("one tile per capability, nested in its parent, with coverage and support", () => {
    const graph = deriveView(capabilities(), heatmap());
    expect(graph.edges).toEqual([]);
    expect(
      graph.nodes.map((n) => [
        n.id,
        n.parent,
        n.details.coverage,
        n.details.supportedBy,
        n.details.processes,
      ]),
    ).toEqual([
      ["capability:inspection", "capability:quality", "gap", undefined, undefined],
      [
        "capability:pricing",
        "capability:sales",
        "overlap",
        ["element:erp.sd", "element:vertrieb.preisliste"],
        undefined,
      ],
      ["capability:quality", undefined, "gap", undefined, undefined],
      ["capability:quotes", "capability:sales", "single", ["element:crm"], ["process:o2c"]],
      ["capability:sales", undefined, "overlap", undefined, undefined],
    ]);
  });

  test("coverage, supportedBy and processes are those of the coverage analysis", () => {
    const built = exampleModel();
    const coverage = new Map(capabilityCoverage(built).map((c) => [c.capability, c]));
    for (const node of deriveView(built, heatmap()).nodes) {
      const entry = coverage.get(node.element as `capability:${string}`);
      expect(node.details.coverage, node.id).toBe(entry?.status);
      expect(node.details.supportedBy ?? [], node.id).toEqual(entry?.supportedBy);
      expect(node.details.processes ?? [], node.id).toEqual(entry?.processes);
      expect(node.parent, node.id).toBe(entry?.parent);
    }
  });

  test("by coverage (default): buckets in legend order, empty ones left out", () => {
    const data = deriveView(capabilities(), heatmap()).heatmap;
    expect(data?.colorBy).toBe("coverage");
    expect(data?.buckets).toEqual([
      {
        value: "gap",
        label: { key: "views.heatmap.coverage.gap" },
        capabilities: ["capability:inspection", "capability:quality"],
      },
      {
        value: "single",
        label: { key: "views.heatmap.coverage.single" },
        capabilities: ["capability:quotes"],
      },
      {
        value: "overlap",
        label: { key: "views.heatmap.coverage.overlap" },
        capabilities: ["capability:pricing", "capability:sales"],
      },
    ]);
    expect(Object.keys(data?.refs ?? {})).toEqual([
      "element:crm",
      "element:erp",
      "element:erp.sd",
      "element:vertrieb.preisliste",
      "process:o2c",
    ]);
  });

  test("by local share of the supporting systems", () => {
    const data = deriveView(capabilities(), heatmap({ colorBy: "local" })).heatmap;
    expect(data?.buckets.map((b) => [b.value, b.label, b.capabilities])).toEqual([
      ["none", { key: "views.heatmap.local.none" }, ["capability:quotes"]],
      ["some", { key: "views.heatmap.local.some" }, ["capability:pricing", "capability:sales"]],
      [
        "unsupported",
        { key: "views.heatmap.local.unsupported" },
        ["capability:inspection", "capability:quality"],
      ],
    ]);
    const onlyLocal = model(
      capability("pricing"),
      system("vertrieb.preisliste", { local: true, supports: ["pricing"] }),
    );
    expect(deriveView(onlyLocal, heatmap({ colorBy: "local" })).heatmap?.buckets).toEqual([
      {
        value: "all",
        label: { key: "views.heatmap.local.all" },
        capabilities: ["capability:pricing"],
      },
    ]);
  });

  test("by a property of the capability: values in order, then not set", () => {
    const data = deriveView(
      capabilities(),
      heatmap({ colorBy: "property", property: "criticality" }),
    ).heatmap;
    expect(data).toMatchObject({ colorBy: "property", property: "criticality" });
    // The German words are the built-in values' aliases: the buckets carry the values.
    expect(data?.buckets).toEqual([
      {
        value: "high",
        label: { key: "criticality.high", params: { ns: "enums" } },
        capabilities: ["capability:quotes", "capability:sales"],
      },
      {
        value: "medium",
        label: { key: "criticality.medium", params: { ns: "enums" } },
        capabilities: ["capability:pricing"],
      },
      {
        label: { key: "views.heatmap.property.unset" },
        capabilities: ["capability:inspection", "capability:quality"],
      },
    ]);
    const error = (property?: string) => {
      try {
        deriveView(capabilities(), heatmap({ colorBy: "property", property }));
      } catch (thrown) {
        return thrown instanceof ViewRequestError ? thrown.code : thrown;
      }
      return undefined;
    };
    expect(error()).toBe("propertyRequired");
    expect(error("")).toBe("propertyRequired");
  });

  test("the example coloured by criticality: graded niedrig, mittel, hoch, then not set", () => {
    const built = exampleModel();
    const data = deriveView(
      built,
      heatmap({ colorBy: "property", property: "criticality" }),
    ).heatmap;
    expect(data?.scale).toEqual(["niedrig", "mittel", "hoch"]);
    const set = [
      {
        value: "niedrig",
        grade: 1,
        label: { text: "niedrig" },
        capabilities: ["capability:archivierung"],
      },
      {
        value: "mittel",
        grade: 2,
        label: { text: "mittel" },
        capabilities: ["capability:bestandsfuehrung", "capability:ersatzteilverkauf"],
      },
      {
        value: "hoch",
        grade: 3,
        label: { text: "hoch" },
        capabilities: [
          "capability:auftragsabwicklung",
          "capability:fertigungssteuerung",
          "capability:qualitaetspruefung",
        ],
      },
    ];
    const withValue = new Set<string>(set.flatMap((bucket) => bucket.capabilities));
    const unset = capabilityCoverage(built)
      .map((entry) => entry.capability)
      .filter((key) => !withValue.has(key));
    expect(unset).toHaveLength(14);
    expect(data?.buckets).toEqual([
      ...set,
      { label: { key: "views.heatmap.property.unset" }, capabilities: unset },
    ]);
  });

  test("a declared scale grades its values; values outside it follow ungraded", () => {
    const built = withScales(
      model(
        capability("a", { properties: { criticality: "hoch" } }),
        capability("b", { properties: { criticality: "Hoch" } }),
        capability("c", { properties: { criticality: "niedrig" } }),
        capability("d", { properties: { criticality: "egal" } }),
        capability("e"),
      ),
      { criticality: ["niedrig", "mittel", "hoch"] },
    );
    const data = deriveView(
      built,
      heatmap({ colorBy: "property", property: "criticality" }),
    ).heatmap;
    expect(data?.scale).toEqual(["niedrig", "mittel", "hoch"]);
    expect(data?.buckets).toEqual([
      { value: "niedrig", grade: 1, label: { text: "niedrig" }, capabilities: ["capability:c"] },
      { value: "hoch", grade: 3, label: { text: "hoch" }, capabilities: ["capability:a"] },
      { value: "Hoch", label: { text: "Hoch" }, capabilities: ["capability:b"] },
      { value: "egal", label: { text: "egal" }, capabilities: ["capability:d"] },
      { label: { key: "views.heatmap.property.unset" }, capabilities: ["capability:e"] },
    ]);
    // A focus shows fewer values; each keeps the step of its place on the whole scale.
    const focused = deriveView(
      built,
      heatmap({ colorBy: "property", property: "criticality", focus: "capability:a" }),
    ).heatmap;
    expect(focused?.buckets).toEqual([
      { value: "hoch", grade: 3, label: { text: "hoch" }, capabilities: ["capability:a"] },
    ]);
    // Another property has no scale: plain, ungraded buckets and no `scale`.
    const other = deriveView(
      withScales(model(capability("a", { properties: { owner: "x" } })), { criticality: ["a"] }),
      heatmap({ colorBy: "property", property: "owner" }),
    ).heatmap;
    expect(other).not.toHaveProperty("scale");
    expect(other?.buckets).toEqual([
      { value: "x", label: { text: "x" }, capabilities: ["capability:a"] },
    ]);
    // The coverage and local modes ignore scales.
    expect(deriveView(built, heatmap()).heatmap).not.toHaveProperty("scale");
  });

  test("the steps spread the scale evenly from the first to the last", () => {
    const steps = (length: number) =>
      Array.from({ length }, (_, rank) => heatmapGrade(rank, length));
    expect(steps(1)).toEqual([3]);
    expect(steps(2)).toEqual([1, 3]);
    expect(steps(3)).toEqual([1, 2, 3]);
    expect(steps(4)).toEqual([1, 2, 2, 3]);
    expect(steps(5)).toEqual([1, 2, 2, 3, 3]);
    expect(steps(7)).toEqual([1, 1, 2, 2, 2, 3, 3]);
  });

  test("by a property of the supporting systems: a common value on the scale is graded", () => {
    const built = withScales(
      model(
        capability("sales"),
        capability("quotes", { parent: "sales" }),
        capability("pricing", { parent: "sales" }),
        system("crm", { supports: ["quotes"], properties: { lifecycle: "active" } }),
        system("erp", { supports: ["pricing"], properties: { lifecycle: "phase_out" } }),
      ),
      { lifecycle: ["phase_out", "active"] },
    );
    expect(
      deriveView(built, heatmap({ colorBy: "systemProperty", property: "lifecycle" })).heatmap,
    ).toEqual({
      colorBy: "systemProperty",
      property: "lifecycle",
      scale: ["phase_out", "active"],
      buckets: [
        {
          value: "phase_out",
          grade: 1,
          label: { text: "phase_out" },
          capabilities: ["capability:pricing"],
        },
        {
          value: "active",
          grade: 3,
          label: { text: "active" },
          capabilities: ["capability:quotes"],
        },
        {
          mixed: true,
          label: { key: "views.heatmap.property.mixed" },
          capabilities: ["capability:sales"],
        },
      ],
      refs: expect.any(Object),
      // the builders declare every element at the same place: then by key
      order: ["capability:pricing", "capability:quotes", "capability:sales"],
    });
  });

  test("lists the tiles in the declared order: by file path, then position, a parent before its children", () => {
    const at = <T extends ReturnType<typeof capability>>(
      element: T,
      file: string,
      line: number,
    ): T => {
      const range = { start: { line, character: 0 }, end: { line: line + 1, character: 0 } };
      return {
        ...element,
        provenance: { ...element.provenance, file, range, selectionRange: range },
      };
    };
    const built = model(
      at(capability("zeta"), "catalog/a.c4v", 2),
      at(capability("zeta_late", { parent: "zeta" }), "catalog/a.c4v", 4),
      at(capability("zeta_early", { parent: "zeta" }), "catalog/a.c4v", 3),
      at(capability("alpha"), "catalog/a.c4v", 9),
      at(capability("first"), "catalog/0-start.c4v", 40),
      at(capability("beta"), "catalog/b.c4v", 0),
    );
    expect(deriveView(built, heatmap()).heatmap?.order).toEqual([
      "capability:first",
      "capability:zeta",
      "capability:zeta_early",
      "capability:zeta_late",
      "capability:alpha",
      "capability:beta",
    ]);
    // a focus lists its subtree only, in the same order
    expect(deriveView(built, heatmap({ focus: "capability:zeta" })).heatmap?.order).toEqual([
      "capability:zeta",
      "capability:zeta_early",
      "capability:zeta_late",
    ]);
  });

  test("by a property of the supporting systems: the common value, mixed, then not set", () => {
    const built = model(
      capability("sales"),
      capability("quotes", { parent: "sales" }),
      capability("pricing", { parent: "sales" }),
      capability("billing", { parent: "sales" }),
      capability("archive", { properties: { lifecycle: "active" } }),
      capability("planning"),
      system("crm", { supports: ["quotes"], properties: { lifecycle: "active" } }),
      system("erp", { properties: { lifecycle: "phase_out" } }),
      // A module counts as its system: the ERP's value, not the module's own.
      module("erp.sd", { supports: ["pricing"], properties: { lifecycle: "active" } }),
      system("shop", { supports: ["pricing"], properties: { lifecycle: "phase_out" } }),
      system("billing_tool", { supports: ["billing"] }),
      system("dms", { supports: ["archive"] }),
    );
    const data = deriveView(
      built,
      heatmap({ colorBy: "systemProperty", property: "lifecycle" }),
    ).heatmap;
    expect(data).toMatchObject({ colorBy: "systemProperty", property: "lifecycle" });
    expect(data?.buckets).toEqual([
      {
        value: "active",
        label: { key: "lifecycle.active", params: { ns: "enums" } },
        capabilities: ["capability:quotes"],
      },
      {
        value: "phase_out",
        label: { key: "lifecycle.phase_out", params: { ns: "enums" } },
        capabilities: ["capability:pricing"],
      },
      {
        // sales aggregates quotes, pricing and billing: active, phase_out and not set differ.
        mixed: true,
        label: { key: "views.heatmap.property.mixed" },
        capabilities: ["capability:sales"],
      },
      {
        // billing's only system sets nothing; archive's own value does not count; planning has
        // no system.
        label: { key: "views.heatmap.property.unset" },
        capabilities: ["capability:archive", "capability:billing", "capability:planning"],
      },
    ]);
    const partly = model(
      capability("pricing"),
      system("erp", { supports: ["pricing"], properties: { lifecycle: "active" } }),
      system("shop", { supports: ["pricing"] }),
    );
    expect(
      deriveView(partly, heatmap({ colorBy: "systemProperty", property: "lifecycle" })).heatmap
        ?.buckets,
    ).toEqual([
      {
        mixed: true,
        label: { key: "views.heatmap.property.mixed" },
        capabilities: ["capability:pricing"],
      },
    ]);
    const error = (property?: string) => {
      try {
        deriveView(built, heatmap({ colorBy: "systemProperty", property }));
      } catch (thrown) {
        return thrown instanceof ViewRequestError ? thrown.code : thrown;
      }
      return undefined;
    };
    expect(error()).toBe("propertyRequired");
    expect(error("")).toBe("propertyRequired");
  });

  test("an alias and its value are one bucket, for a capability's and its systems' property", () => {
    // No `propertyScale criticality`: `hoch` (written by hand) and `high` (from the import) agree.
    const built = model(
      capability("sales", { properties: { criticality: "hoch" } }),
      capability("quotes", { parent: "sales", properties: { criticality: "high" } }),
      capability("planning", { properties: { criticality: "Hoch" } }),
      system("erp", { supports: ["quotes"], properties: { criticality: "hoch" } }),
      system("mes", { supports: ["quotes"], properties: { criticality: "high" } }),
    );
    const own = deriveView(built, heatmap({ colorBy: "property", property: "criticality" }));
    expect(own.heatmap?.buckets).toEqual([
      // Not an alias (case matters): its own bucket, as written.
      { value: "Hoch", label: { text: "Hoch" }, capabilities: ["capability:planning"] },
      {
        value: "high",
        label: { key: "criticality.high", params: { ns: "enums" } },
        capabilities: ["capability:quotes", "capability:sales"],
      },
    ]);
    const systems = deriveView(
      built,
      heatmap({ colorBy: "systemProperty", property: "criticality" }),
    );
    expect(systems.heatmap?.buckets).toEqual([
      {
        value: "high",
        label: { key: "criticality.high", params: { ns: "enums" } },
        capabilities: ["capability:quotes", "capability:sales"],
      },
      { label: { key: "views.heatmap.property.unset" }, capabilities: ["capability:planning"] },
    ]);
    // A declared scale keeps the text as written: its values are the workspace's own.
    const scaled = withScales(built, { criticality: ["hoch", "high"] });
    expect(
      deriveView(
        scaled,
        heatmap({ colorBy: "systemProperty", property: "criticality" }),
      ).heatmap?.buckets.find((bucket) => bucket.mixed === true)?.capabilities,
    ).toEqual(["capability:quotes", "capability:sales"]);
  });

  test("the example coloured by the systems' lifecycle: the ERP's value, mixed, not set", () => {
    const data = deriveView(
      exampleModel(),
      heatmap({ colorBy: "systemProperty", property: "lifecycle" }),
    ).heatmap;
    const byLabel = new Map(
      data?.buckets.map((bucket) => [
        "text" in bucket.label ? bucket.label.text : bucket.label.key,
        bucket.capabilities,
      ]),
    );
    expect([...byLabel.keys()]).toEqual([
      "lifecycle.active",
      "views.heatmap.property.mixed",
      "views.heatmap.property.unset",
    ]);
    // Only the ERP sets `lifecycle`: its modules alone support these, so they agree.
    expect(byLabel.get("lifecycle.active")).toEqual(
      expect.arrayContaining([
        "capability:auftragsabwicklung",
        "capability:beschaffung",
        "capability:finanzbuchhaltung",
        "capability:produktionsplanung",
      ]),
    );
    // The ERP and the LVS both support Bestandsführung; the LVS sets no lifecycle.
    expect(byLabel.get("views.heatmap.property.mixed")).toContain("capability:bestandsfuehrung");
    expect(byLabel.get("views.heatmap.property.unset")).toContain("capability:qualitaetspruefung");
  });

  test("a focus capability shows its subtree, highlighted", () => {
    const graph = deriveView(capabilities(), heatmap({ focus: "capability:sales" }));
    expect(graph.nodes.map((n) => [n.id, n.emphasis])).toEqual([
      ["capability:pricing", undefined],
      ["capability:quotes", undefined],
      ["capability:sales", "focus"],
    ]);
    const leaf = deriveView(capabilities(), heatmap({ focus: "capability:quotes" }));
    expect(leaf.nodes.map((n) => [n.id, n.parent])).toEqual([["capability:quotes", undefined]]);
    const error = (focus: string) => {
      try {
        deriveView(capabilities(), heatmap({ focus: focus as `capability:${string}` }));
      } catch (thrown) {
        return thrown instanceof ViewRequestError ? [thrown.code, thrown.focus] : thrown;
      }
      return undefined;
    };
    expect(error("capability:nope")).toEqual(["focusNotFound", "capability:nope"]);
    expect(error("element:crm")).toEqual(["focusKind", "element:crm"]);
  });

  test("gap findings go on their tile", () => {
    const graph = deriveView(
      exampleModel(),
      heatmap({ audience: "keyUser" }),
      exampleDiagnostics(),
    );
    expect(graph.badges.map((b) => [b.target, b.kind === "finding" ? b.code : b.kind])).toEqual([
      ["capability:qualitaetspruefung", "C4V-CAP-001"],
    ]);
    expect(graph.nodes.find((n) => n.id === "capability:qualitaetspruefung")?.severity).toBe(
      "info",
    );
  });
});
