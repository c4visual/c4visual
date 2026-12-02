// previewTarget (editor-live-preview): which view a declaration's live preview shows, shared by the
// web editor (apps/web/src/features/editor/preview.ts) and the VS Code preview. Moved from
// apps/web/test/editor-preview-rules.test.ts, against the hand-built example.
import type { ElementKey, ElementKind } from "@c4visual/model";
import { deriveView, drawnItem, itemElement, previewTarget } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { exampleDiagnostics, exampleModel, exampleStepSequences } from "./example";

const OPTIONS = { audience: "expert", ref: "main" } as const;

const model = exampleModel();

function firstOf(kind: ElementKind): ElementKey {
  const found = Object.values(model.elements).find((element) => element?.kind === kind);
  if (found === undefined) throw new Error(`no ${kind} in the example`);
  return found.key;
}

describe("the view of a declaration", () => {
  test("each kind gets one of the four views, and every request derives", () => {
    const kinds: ElementKind[] = [
      "company",
      "department",
      "site",
      "role",
      "system",
      "module",
      "container",
      "component",
      "actor",
      "zone",
      "asset",
      "interface",
      "process",
      "masterData",
      "attributeGroup",
      "transactionData",
      "capability",
      "measure",
      "report",
      "field",
      "schema",
      "table",
      "column",
    ];
    const views = Object.fromEntries(
      kinds.map((kind) => {
        const target = previewTarget(model, firstOf(kind), OPTIONS);
        if (target === undefined) throw new Error(`no preview for ${kind}`);
        const graph = deriveView(model, target.request, exampleDiagnostics(), {
          stepSequences: exampleStepSequences(),
        });
        expect(graph.type, kind).toBe(target.request.type);
        const level = target.request.type === "landscape" ? ` ${target.request.level}` : "";
        return [kind, `${target.view}${level}`];
      }),
    );
    expect(views).toEqual({
      company: "company L0",
      department: "landscape L1",
      site: "landscape L1",
      role: "landscape L1",
      system: "systemContext L2",
      module: "systemContext L2",
      container: "systemContext L2",
      component: "systemContext L2",
      actor: "company L0",
      zone: "company L0",
      asset: "company L0",
      interface: "systemContext L2",
      process: "journey",
      masterData: "masterData",
      attributeGroup: "masterData",
      transactionData: "masterDataAll",
      capability: "capabilities",
      // The example's first: a KPI over invoice lines, a report on the ERP, a customer field.
      measure: "masterDataAll",
      report: "systemContext L2",
      field: "masterData",
      // Spec 1.2: the ERP database's schemas, tables and columns.
      schema: "systemContext L2",
      table: "systemContext L2",
      column: "systemContext L2",
    });
  });

  test("a schema, a table and a column show the system context of the schema's system", () => {
    // `system erp.db`: the ERP's context centred on its database container, which is selected.
    const expected = {
      view: "systemContext",
      focus: "element:erp",
      request: { type: "landscape", level: "L2", focus: "element:erp.db" },
      selection: "element:erp.db",
    };
    for (const key of [
      "schema:erp_dbo",
      "schema:erp_dbo.rechnungskopf",
      "schema:erp_dbo.rechnungskopf.nummer",
    ] as const) {
      expect(previewTarget(model, key, OPTIONS), key).toMatchObject({ key, ...expected });
    }
    // The container's own preview is the same view.
    expect(previewTarget(model, "schema:erp_dbo", OPTIONS)?.request).toEqual(
      previewTarget(model, "element:erp.db", OPTIONS)?.request,
    );
    // A schema on a system that does not resolve: the company landscape.
    const schema = model.elements["schema:erp_dbo"];
    if (schema?.kind !== "schema") throw new Error("no schema");
    const elements = { ...model.elements, [schema.key]: { ...schema, system: "element:weg" } };
    expect(
      previewTarget({ ...model, elements }, "schema:erp_dbo.rechnungskopf.nummer", OPTIONS),
    ).toMatchObject({ view: "company", selection: "schema:erp_dbo.rechnungskopf.nummer" });
  });

  test("a field (spec 1.1): its object's map with its group selected, or all data", () => {
    expect(previewTarget(model, "field:kunde.nummer", OPTIONS)).toMatchObject({
      key: "field:kunde.nummer",
      view: "masterData",
      focus: "data:kunde",
      request: { type: "masterDataMap", focus: "data:kunde" },
      selection: "data:kunde.kontakt",
    });
    expect(previewTarget(model, "field:rechnung.nummer", OPTIONS)).toMatchObject({
      view: "masterDataAll",
      request: { type: "masterDataMap" },
      selection: "data:rechnung",
    });
    expect(previewTarget(model, "field:rechnung.nummer", OPTIONS)?.focus).toBeUndefined();
  });

  test("a KPI shows the data it is computed from, else its department", () => {
    // `from rechnungsposition.nettowert`: the view of its record, as the record's own preview.
    const target = previewTarget(model, "measure:nettoumsatz", OPTIONS);
    expect(target).toMatchObject({
      view: "masterDataAll",
      request: { type: "masterDataMap" },
      selection: "data:rechnungsposition",
    });
    expect(target?.request).toEqual(
      previewTarget(model, "data:rechnungsposition", OPTIONS)?.request,
    );
    // Over a masterData field: that object's map.
    const measure = model.elements["measure:nettoumsatz"];
    if (measure?.kind !== "measure") throw new Error("no measure");
    const overCustomers = { ...measure, from: "field:kunde.nummer" as const };
    const elements = { ...model.elements, [measure.key]: overCustomers };
    expect(previewTarget({ ...model, elements }, measure.key, OPTIONS)).toMatchObject({
      view: "masterData",
      focus: "data:kunde",
      selection: "data:kunde",
    });
    // A formula over other KPIs has no data of its own: its department's landscape.
    expect(previewTarget(model, "measure:gutschriftenquote", OPTIONS)).toMatchObject({
      view: "landscape",
      focus: "org:geschaeftsfuehrung",
      request: { type: "landscape", level: "L1", focus: "org:geschaeftsfuehrung" },
      selection: "org:geschaeftsfuehrung",
    });
  });

  test("a report shows its tool's system context, else its department", () => {
    expect(previewTarget(model, "report:monatsbericht", OPTIONS)).toMatchObject({
      view: "systemContext",
      focus: "element:erp",
      request: { type: "landscape", level: "L2", focus: "element:erp" },
      selection: "element:erp",
    });
    const report = model.elements["report:monatsbericht"];
    if (report?.kind !== "report") throw new Error("no report");
    const { system: _tool, ...noTool } = report;
    const elements = { ...model.elements, [report.key]: noTool };
    expect(previewTarget({ ...model, elements }, report.key, OPTIONS)).toMatchObject({
      view: "landscape",
      focus: "org:geschaeftsfuehrung",
    });
  });

  test("an interface shows the context of the system it starts at, with the interface selected", () => {
    const target = previewTarget(model, "interface:crm_erp_kunde", OPTIONS);
    expect(target).toMatchObject({
      key: "interface:crm_erp_kunde",
      view: "systemContext",
      focus: "element:crm",
      request: { type: "landscape", level: "L2", focus: "element:crm", audience: "expert" },
      selection: "edge:interface:crm_erp_kunde",
    });
    if (target === undefined) throw new Error("no target");
    const graph = deriveView(model, target.request, exampleDiagnostics());
    // Drawn as one line with the interface back (`bundleEdges`), which keeps its id.
    const line = graph.edges.find((edge) => edge.id === "edge:interface:crm_erp_kunde");
    expect(line?.bundle?.edges).toEqual([
      "edge:interface:crm_erp_kunde",
      "edge:interface:erp_crm_kunde",
    ]);
    expect(drawnItem(graph, "edge:interface:erp_crm_kunde")).toBe("edge:interface:crm_erp_kunde");
  });

  test("the selection is an item the graph draws (a node, an edge or a group), or none", () => {
    const target = previewTarget(model, "interface:crm_erp_kunde", OPTIONS);
    if (target === undefined) throw new Error("no target");
    const graph = deriveView(model, target.request, exampleDiagnostics());
    expect(drawnItem(graph, target.selection)).toBe("edge:interface:crm_erp_kunde");
    expect(drawnItem(graph, "element:crm")).toBe("element:crm");
    const group = graph.groups[0]?.id;
    if (group === undefined) throw new Error("no group");
    expect(drawnItem(graph, group)).toBe(group);
    expect(drawnItem(graph, "edge:nothing")).toBeNull();
  });

  test("a drawn item stands for its element: a node's, a group's, an interface edge's", () => {
    const target = previewTarget(model, "interface:crm_erp_kunde", OPTIONS);
    if (target === undefined) throw new Error("no target");
    const graph = deriveView(model, target.request, exampleDiagnostics());
    expect(itemElement(graph, target.selection)).toBe("interface:crm_erp_kunde");
    expect(itemElement(graph, "element:crm")).toBe("element:crm");
    const group = graph.groups[0];
    if (group === undefined) throw new Error("no group");
    expect(itemElement(graph, group.id)).toBe(group.element);
    expect(itemElement(graph, "edge:nothing")).toBeUndefined();
  });

  test("an interface drawn inside another's line stands for itself when preferred", () => {
    // erp_crm_kunde is bundled into crm_erp_kunde's line, whose first element is crm_erp_kunde.
    const target = previewTarget(model, "interface:erp_crm_kunde", OPTIONS);
    if (target === undefined) throw new Error("no target");
    const graph = deriveView(model, target.request, exampleDiagnostics());
    const selection = drawnItem(graph, target.selection);
    expect(selection).toBe("edge:interface:crm_erp_kunde");
    if (selection === null) throw new Error("not drawn");
    expect(itemElement(graph, selection)).toBe("interface:crm_erp_kunde");
    expect(itemElement(graph, selection, target.key)).toBe("interface:erp_crm_kunde");
    // A preferred key the line does not stand for changes nothing.
    expect(itemElement(graph, selection, "interface:mes_erp_rm")).toBe("interface:crm_erp_kunde");
    expect(itemElement(graph, "element:erp", target.key)).toBe("element:erp");
  });

  test("a module stands for its system; a group for its object", () => {
    expect(previewTarget(model, "element:erp.pps", OPTIONS)).toMatchObject({
      focus: "element:erp",
      request: { level: "L2", focus: "element:erp.pps" },
      selection: "element:erp.pps",
    });
    const group = firstOf("attributeGroup");
    const object = model.elements[group]?.kind === "attributeGroup" ? model.elements[group] : null;
    expect(previewTarget(model, group, OPTIONS)).toMatchObject({
      focus: object?.parent,
      request: { type: "masterDataMap", focus: object?.parent },
    });
  });

  test("the request carries the view's audience and the ref", () => {
    expect(
      previewTarget(model, "element:erp", { audience: "keyUser", ref: "scenario/x" })?.request,
    ).toMatchObject({ audience: "keyUser", ref: "scenario/x" });
  });

  test("a key the model lacks has no preview (it is still being typed)", () => {
    expect(previewTarget(model, "element:er" as ElementKey, OPTIONS)).toBeUndefined();
    // Only the model's own keys: an inherited property is no element.
    expect(previewTarget(model, "toString" as ElementKey, OPTIONS)).toBeUndefined();
  });
});
