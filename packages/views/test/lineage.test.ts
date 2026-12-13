import { readdirSync, readFileSync, statSync } from "node:fs";
import { type CompileResult, compile } from "@c4visual/engine";
import type { CompanyModel } from "@c4visual/model";
import {
  DATA_MODEL_COLOR_PROPERTY,
  deriveView,
  LINEAGE_LEGEND_WITHOUT_INTERFACE,
  LINEAGE_STAGES,
  LINEAGE_UNTRACED_ID,
  type LineageRequest,
  layoutView,
  lineageGroupId,
  type ViewBox,
  type ViewGraph,
  ViewRequestError,
} from "@c4visual/views";
import { renderViewSvg } from "@c4visual/views/export";
import { describe, expect, test } from "vitest";
import { exampleDiagnostics, exampleModel } from "./example";
import { exportLabelText } from "./export-text";
import {
  expectLaneLabelsFit,
  expectOrthogonalRoutes,
  expectRoutesBetweenEndpoints,
  expectRoutesClearOf,
  expectRoutesClearOfLaneLabels,
  overlaps,
} from "./layout-checks";

// The lineage diagram (untraced KPIs collapsed): where the numbers of a KPI or a report
// come from, over the demo company
// (examples/demo-company, compiled once: the design's data) and the golden example. Its layout
// is arithmetic (no ELK), so each case lays its view out on its own.

const DEMO_COMPANY = new URL("../../../examples/demo-company/", import.meta.url);

let demo: Promise<CompileResult> | undefined;

/** The demo company's files by path. */
function demoFiles(): Map<string, string> {
  return new Map(
    readdirSync(DEMO_COMPANY, { recursive: true, encoding: "utf8" })
      .map((name) => name.replaceAll("\\", "/"))
      .filter((name) => statSync(new URL(name, DEMO_COMPANY)).isFile())
      .sort()
      .map((path) => [path, readFileSync(new URL(path, DEMO_COMPANY), "utf8")]),
  );
}

/** The demo company compiled once per file. */
function demoCompany(): Promise<CompileResult> {
  demo ??= compile(demoFiles());
  return demo;
}

/** The demo company with `edit` applied to the text of the file at `path`. */
function demoCompanyWith(path: string, edit: (text: string) => string): Promise<CompileResult> {
  return demoCompanyFiles([[path, edit]]);
}

/** The demo company with each edit applied to the text of its file; every edit changes it. */
function demoCompanyFiles(
  edits: readonly (readonly [path: string, edit: (text: string) => string])[],
): Promise<CompileResult> {
  const files = demoFiles();
  for (const [path, edit] of edits) {
    const text = files.get(path);
    if (text === undefined) throw new Error(`no ${path} in the demo company`);
    const edited = edit(text);
    expect(edited, path).not.toBe(text);
    files.set(path, edited);
  }
  return compile(files);
}

const KPIS = "departments/controlling/kennzahlen.c4v";
const BI = "catalog/schemas/bi.c4v";

/** Nettoumsatz broken down by the invoice's recipient itself, not by a customer attribute. */
const byRecipient = (text: string) =>
  text.replace(
    "by rechnungsposition.rechnung -> rechnungsempfaenger -> kundengruppe",
    "by rechnung.rechnungsempfaenger",
  );

function lineage(overrides: Partial<Omit<LineageRequest, "type">> = {}): LineageRequest {
  return {
    type: "lineage",
    audience: "expert",
    filters: {},
    ref: "main",
    focus: "report:monatsbericht",
    ...overrides,
  };
}

/** The same model with its elements inserted in the reverse order. */
function reversed(model: CompanyModel): CompanyModel {
  return {
    ...model,
    elements: Object.fromEntries(
      Object.entries(model.elements).reverse(),
    ) as CompanyModel["elements"],
  };
}

function node(graph: ViewGraph, id: string) {
  const found = graph.nodes.find((candidate) => candidate.id === id);
  expect(found, id).toBeDefined();
  return found as NonNullable<typeof found>;
}

function edge(graph: ViewGraph, id: string) {
  const found = graph.edges.find((candidate) => candidate.id === id);
  expect(found, id).toBeDefined();
  return found as NonNullable<typeof found>;
}

/** The ids of a lane's cards in their drawn order. */
function lane(graph: ViewGraph, stage: (typeof LINEAGE_STAGES)[number]): string[] {
  const members = new Set(
    graph.nodes.filter((item) => item.parent === lineageGroupId(stage)).map((item) => item.id),
  );
  return (graph.lineage?.order ?? []).filter((id) => members.has(id));
}

const FACT_SALES = "schema:bi_mart.fakt_umsatz";
const DIM_DATE = "schema:bi_mart.dim_datum";
const DIM_CUSTOMER = "schema:bi_mart.dim_kunde";
const DIM_MATERIAL = "schema:bi_mart.dim_material";
const DIM_COMPANY = "schema:bi_mart.gesellschaft";
const RECHNUNGSKOPF = "schema:erp_dbo.rechnungskopf";
const RECHNUNGSPOS = "schema:erp_dbo.rechnungsposition";
const ACCOUNT = "schema:crm_dbo.kunde";
const MATERIAL = "schema:erp_dbo.material";

/** Every card inside its lane, the lanes left to right and as tall as each other, no overlap. */
function expectLanes(graph: ViewGraph): void {
  const lanes = LINEAGE_STAGES.map((stage) => {
    const group = graph.groups.find((candidate) => candidate.id === lineageGroupId(stage));
    expect(group?.kind, stage).toBe("stage");
    return group?.layout as ViewBox;
  });
  for (const [index, box] of lanes.entries()) {
    expect(box.y).toBe(lanes[0]?.y);
    expect(box.height).toBe(lanes[0]?.height);
    const next = lanes[index + 1];
    if (next !== undefined) expect(box.x + box.width).toBeLessThan(next.x);
  }
  const cards = graph.nodes.map((item) => ({ id: item.id, box: item.layout as ViewBox }));
  for (const item of graph.nodes) {
    const box = item.layout as ViewBox;
    const outer = lanes[LINEAGE_STAGES.findIndex((stage) => lineageGroupId(stage) === item.parent)];
    expect(outer, item.id).toBeDefined();
    if (outer === undefined) continue;
    expect(box.x, item.id).toBeGreaterThanOrEqual(outer.x);
    expect(box.x + box.width, item.id).toBeLessThanOrEqual(outer.x + outer.width);
    expect(box.y, item.id).toBeGreaterThanOrEqual(outer.y + 40);
    expect(box.y + box.height, item.id).toBeLessThanOrEqual(outer.y + outer.height);
  }
  for (const [index, a] of cards.entries())
    for (const b of cards.slice(index + 1))
      expect(overlaps(a.box, b.box), `${a.id} ${b.id}`).toBe(false);
  // The cards of a lane are equally wide and stand in the derived order, top to bottom.
  for (const stage of LINEAGE_STAGES) {
    const boxes = lane(graph, stage).map((id) => node(graph, id).layout as ViewBox);
    expect(new Set(boxes.map((box) => box.width)).size, stage).toBeLessThanOrEqual(1);
    for (const [index, box] of boxes.entries()) {
      const before = boxes[index - 1];
      if (before !== undefined) expect(box.y, stage).toBeGreaterThan(before.y + before.height);
    }
  }
}

/**
 * Every line's label shows once per bundle: a load's on the line into its DWH table, the
 * others' on the line out of their source. One line of the bundle carries the box, which sits on a
 * horizontal run of its route; the other lines of the bundle share that run. No two boxes overlap.
 */
function expectSharedLabels(graph: ViewGraph): void {
  const boxes: ViewBox[] = [];
  for (const line of graph.edges) {
    if (line.label === undefined) {
      expect(line.layout?.label, line.id).toBeUndefined();
      continue;
    }
    const anchor = (other: typeof line) =>
      line.kind === "loadedInto" ? other.target === line.target : other.source === line.source;
    const carrier = graph.edges.find(
      (other) =>
        other.layout?.label !== undefined &&
        other.kind === line.kind &&
        anchor(other) &&
        JSON.stringify(other.label) === JSON.stringify(line.label),
    );
    expect(carrier, line.id).toBeDefined();
    const box = carrier?.layout?.label as ViewBox;
    const row = box.y + box.height / 2;
    const points = line.layout?.points ?? [];
    const onRow = points.some((point, index) => {
      const next = points[index + 1];
      return (
        next !== undefined &&
        Math.abs(point.y - row) <= 1 &&
        Math.abs(next.y - row) <= 1 &&
        Math.min(point.x, next.x) <= box.x &&
        Math.max(point.x, next.x) >= box.x + box.width
      );
    });
    expect(onRow, line.id).toBe(true);
    if (carrier?.id === line.id) boxes.push(box);
  }
  for (const [index, a] of boxes.entries())
    for (const b of boxes.slice(index + 1)) expect(overlaps(a, b)).toBe(false);
}

/** A label box never covers a card. */
function expectLabelsClearOfCards(graph: ViewGraph): void {
  for (const line of graph.edges) {
    const label = line.layout?.label;
    if (label === undefined) continue;
    for (const item of graph.nodes)
      expect(overlaps(label, item.layout as ViewBox), `${line.id} ${item.id}`).toBe(false);
  }
}

const middle = (box: ViewBox | undefined) => (box === undefined ? 0 : box.y + box.height / 2);

describe("source-only KPI lineage", () => {
  test("a source column and a record count each link directly to their source table", async () => {
    const files = demoFiles();
    expect(files.delete(BI)).toBe(true);
    const { model, diagnostics } = await compile(files);
    for (const [focus, table, column] of [
      ["measure:nettoumsatz", RECHNUNGSPOS, `${RECHNUNGSPOS}.nettowert`],
      ["measure:lieferpositionen", "schema:erp_dbo.lieferscheinposition", undefined],
    ] as const) {
      const graph = deriveView(model, lineage({ focus }), diagnostics);
      expect(lane(graph, "dwh")).toEqual([]);
      expect(lane(graph, "source")).toEqual([table]);
      expect(node(graph, focus).details.meta).toEqual({ key: "views.lineage.traced" });
      const basis = edge(graph, `edge:basisFor:${table}|${focus}`);
      expect(basis.elements).toEqual(
        column === undefined ? [focus, table] : [focus, table, column],
      );
    }
  });

  test("a report's direct source lines stay clear of DWH table cards", async () => {
    const { model, diagnostics } = await demoCompanyWith(BI, (text) =>
      text.replace("  maps rechnungsposition.nettowert", ""),
    );
    const focus = "measure:nettoumsatz";
    const graph = await layoutView(deriveView(model, lineage(), diagnostics), {
      labelText: exportLabelText("de"),
    });
    expect(lane(graph, "dwh")).toContain(FACT_SALES);
    const inputs = graph.edges.filter((line) => line.kind === "basisFor" && line.target === focus);
    expect(inputs.map((line) => line.source)).toEqual([RECHNUNGSPOS]);
    const direct = graph.edges.filter(
      (line) => line.kind === "basisFor" && line.source === RECHNUNGSPOS,
    );
    expect(direct.map((line) => line.target)).toContain("measure:deckungsbeitrag");
    expect(direct.some((line) => line.layout?.label !== undefined)).toBe(true);
    for (const line of direct) expect(line.layout?.points.length).toBeGreaterThan(2);
    expectOrthogonalRoutes(graph);
    expectRoutesClearOf(
      { ...graph, edges: direct },
      graph.nodes.flatMap((card) =>
        card.layout === undefined ? [] : [{ name: card.id, box: card.layout }],
      ),
    );
  });
});

describe("the lineage diagram of the demo's Monatsbericht (8a and 8b)", () => {
  test("Expert: four lanes, the traced KPIs with their tables, the untraced ones collapsed", async () => {
    const { model, diagnostics } = await demoCompany();
    const graph = deriveView(model, lineage(), diagnostics);
    expect(graph.type).toBe("lineage");
    expect(graph.groups.map((group) => group.id)).toEqual(
      LINEAGE_STAGES.map(lineageGroupId).sort(),
    );
    // The source tables in the order of the DWH tables they load.
    expect(lane(graph, "source")).toEqual([
      "schema:erp_dbo.auftragskopf",
      "schema:erp_dbo.auftragsposition",
      ACCOUNT,
      MATERIAL,
      RECHNUNGSKOPF,
      RECHNUNGSPOS,
      "schema:erp_dbo.lieferscheinkopf",
      "schema:erp_dbo.lieferscheinposition",
      "schema:erp_dbo.offene_posten",
      "schema:erp_dbo.rueckmeldung",
      "schema:erp_dbo.bestellkopf",
      "schema:erp_dbo.bestellposition",
      "schema:erp_dbo.lieferant",
    ]);
    // The facts and dimensions in the order the traced KPIs read them: Auftragseingang's fact
    // and breakdowns first, then Nettoumsatz's, then each further KPI's own.
    expect(lane(graph, "dwh")).toEqual([
      "schema:bi_mart.fakt_auftrag",
      DIM_DATE,
      DIM_CUSTOMER,
      DIM_MATERIAL,
      FACT_SALES,
      DIM_COMPANY,
      "schema:bi_mart.fakt_lieferung",
      "schema:bi_mart.fakt_offene_posten",
      "schema:bi_mart.fakt_rueckmeldung",
      "schema:bi_mart.fakt_bestellung",
      "schema:bi_mart.dim_lieferant",
    ]);
    expect(lane(graph, "measure")).toEqual([
      "measure:auftragseingang",
      "measure:nettoumsatz",
      "measure:deckungsbeitrag",
      "measure:liefertreue",
      "measure:dso",
      "measure:offene_forderungen",
      "measure:ausschussquote",
      "measure:bestellvolumen",
      LINEAGE_UNTRACED_ID,
    ]);
    expect(lane(graph, "report")).toEqual(["report:monatsbericht"]);
    expect(node(graph, "report:monatsbericht")).toMatchObject({
      emphasis: "focus",
      details: {
        meta: { key: "views.lineage.meta.report", params: { rhythm: "monatlich, 4. Werktag" } },
      },
    });

    // The cards: physical names, role and schema, the path in the namespace schema:.
    expect(node(graph, FACT_SALES)).toMatchObject({
      label: "FACT_SALES",
      kind: "table",
      details: {
        id: "bi_mart.fakt_umsatz",
        meta: { key: "views.lineage.meta.fact", params: { schema: "mart" } },
      },
    });
    expect(node(graph, FACT_SALES).title).toBeUndefined();
    expect(node(graph, DIM_DATE).details.meta).toEqual({
      key: "views.lineage.meta.date",
      params: { schema: "mart" },
    });
    expect(node(graph, RECHNUNGSKOPF).details).toMatchObject({
      id: "erp_dbo.rechnungskopf",
      meta: { key: "views.lineage.meta.source", params: { schema: "dbo" } },
    });
    expect(node(graph, "measure:nettoumsatz").details.meta).toEqual({
      key: "views.lineage.traced",
    });

    // The 4 KPIs not yet traced to a source: one grey card, their names in the report's order.
    const untraced = graph.lineage?.untraced ?? [];
    expect(untraced).toEqual([
      "measure:bestandswert",
      "measure:bestandsreichweite",
      "measure:lieferverzug",
      "measure:kundenzufriedenheit",
    ]);
    expect(graph.lineage?.collapsed).toBe(LINEAGE_UNTRACED_ID);
    const card = node(graph, LINEAGE_UNTRACED_ID);
    expect(card).toMatchObject({
      kind: "measure",
      emphasis: "context",
      title: { key: "views.lineage.untraced.title", params: { count: 4 } },
    });
    expect(card.details.meta).toMatchObject({
      text: expect.stringMatching(/^Bestandswert, Bestandsreichweite, /),
    });

    // Lines: the loads with their interface and rhythm, the warning line without an interface.
    for (const source of [RECHNUNGSKOPF, RECHNUNGSPOS])
      expect(edge(graph, `edge:loadedInto:${source}|${FACT_SALES}`)).toMatchObject({
        kind: "loadedInto",
        label: { text: "erp_bi · nächtlich" },
      });
    const withoutInterface = edge(graph, `edge:loadedInto:${ACCOUNT}|${DIM_CUSTOMER}`);
    expect(withoutInterface).toMatchObject({
      label: { key: "views.lineage.load.noInterface" },
      severity: "warning",
    });
    // The bundle out of FACT_SALES names its columns; each line keeps its own in `elements`.
    const net = edge(graph, `edge:basisFor:${FACT_SALES}|measure:nettoumsatz`);
    const margin = edge(graph, `edge:basisFor:${FACT_SALES}|measure:deckungsbeitrag`);
    expect(net.label).toEqual({ text: "NET_AMOUNT, COST_AMOUNT" });
    expect(margin.label).toEqual(net.label);
    expect(net.elements).toContain("schema:bi_mart.fakt_umsatz.nettowert");
    expect(net.elements).not.toContain("schema:bi_mart.fakt_umsatz.herstellkosten");
    expect(margin.elements).toContain("schema:bi_mart.fakt_umsatz.herstellkosten");
    expect(edge(graph, `edge:basisFor:${DIM_DATE}|measure:nettoumsatz`).label).toEqual({
      text: "CALENDAR_DATE",
    });
    // The lines out of the customer dimension share the columns of every KPI they lead to.
    expect(edge(graph, `edge:basisFor:${DIM_CUSTOMER}|measure:nettoumsatz`).label).toEqual({
      text: "INDUSTRY, CUSTOMER_GROUP",
    });
    expect(
      graph.edges.filter((line) => line.kind === "shownIn").map((line) => line.source),
    ).toEqual([
      LINEAGE_UNTRACED_ID,
      "measure:auftragseingang",
      "measure:ausschussquote",
      "measure:bestellvolumen",
      "measure:deckungsbeitrag",
      "measure:dso",
      "measure:liefertreue",
      "measure:nettoumsatz",
      "measure:offene_forderungen",
    ]);
    // The untraced KPIs read no table here.
    expect(graph.edges.some((line) => line.target === LINEAGE_UNTRACED_ID)).toBe(false);

    // Findings as every card shows them: C4V-SRC-005 on DIM_CUSTOMER, C4V-KPI-008 on Nettoumsatz,
    // C4V-SRC-003 on the tables loaded from the ERP's copies.
    expect(graph.badges.map((badge) => badge.id)).toEqual([
      "badge:measure:nettoumsatz:C4V-KPI-008",
      `badge:${DIM_CUSTOMER}:C4V-SRC-005`,
      `badge:${DIM_MATERIAL}:C4V-SRC-003`,
      "badge:schema:bi_mart.fakt_lieferung:C4V-SRC-003",
      "badge:schema:bi_mart.fakt_rueckmeldung:C4V-SRC-003",
    ]);
    // The legend: the dashed „ohne Schnittstelle“ after the three line kinds, and the
    // grey card „nicht bis zur Quelle belegt“.
    expect(
      graph.legend.filter((entry) => entry.facet === "edge").map((entry) => entry.value),
    ).toEqual(["loadedInto", "basisFor", "shownIn", LINEAGE_LEGEND_WITHOUT_INTERFACE]);
    expect(graph.legend.find((entry) => entry.value === LINEAGE_LEGEND_WITHOUT_INTERFACE)).toEqual({
      facet: "edge",
      value: LINEAGE_LEGEND_WITHOUT_INTERFACE,
      label: { key: "views.lineage.load.noInterface" },
    });
    expect(
      graph.legend.find((entry) => entry.facet === "emphasis" && entry.value === "context")?.label,
    ).toEqual({ key: "views.lineage.untraced.kpi" });
  });

  test("Management: business names, grain lines and words on the lines, findings summed up", async () => {
    const { model, diagnostics } = await demoCompany();
    const graph = deriveView(model, lineage({ audience: "management" }), diagnostics);
    expect(node(graph, RECHNUNGSKOPF)).toMatchObject({
      title: {
        key: "views.lineage.title.source.data",
        params: { data: "Ausgangsrechnung", system: "ERP" },
      },
    });
    expect(node(graph, FACT_SALES)).toMatchObject({
      title: { key: "views.lineage.title.dwh.data", params: { data: "Rechnungsposition" } },
      details: { meta: { text: "Eine Zeile je Rechnungsposition" } },
    });
    expect(node(graph, FACT_SALES).details.id).toBeUndefined();
    expect(node(graph, DIM_DATE)).toMatchObject({
      title: { key: "views.lineage.title.dwh.date" },
      details: { meta: { key: "views.lineage.grain.date" } },
    });
    expect(node(graph, DIM_CUSTOMER).details.meta).toEqual({
      key: "views.lineage.grain.dataHistory",
      params: { data: "Kundenstamm" },
    });
    expect(edge(graph, `edge:basisFor:${FACT_SALES}|measure:nettoumsatz`).label).toEqual({
      text: "Nettowert, Herstellkosten",
    });
    // The lines out of the date dimension share the dates of every KPI they lead to.
    expect(edge(graph, `edge:basisFor:${DIM_DATE}|measure:nettoumsatz`).label).toEqual({
      text: "Auftragsdatum, Rechnungsdatum, Stichtag, Bestelldatum",
    });
    expect(edge(graph, `edge:loadedInto:${RECHNUNGSKOPF}|${FACT_SALES}`).label).toEqual({
      key: "views.lineage.load.scheduled",
      params: { rhythm: "nächtlich" },
    });
    // Labels show for every audience: the columns and loads are what the view is about.
    expect(graph.edges.some((line) => line.labelOnDemand === true)).toBe(false);
    expect(graph.badges.map((badge) => [badge.kind, badge.target])).toEqual([
      ["findings", "measure:nettoumsatz"],
      ["findings", DIM_CUSTOMER],
      ["findings", DIM_MATERIAL],
      ["findings", "schema:bi_mart.fakt_lieferung"],
      ["findings", "schema:bi_mart.fakt_rueckmeldung"],
    ]);
  });

  test("is laid out in four lanes: the report at the middle of its KPIs, lines that join", async () => {
    const { model, diagnostics } = await demoCompany();
    const labelText = exportLabelText("de");
    const graph = await layoutView(deriveView(model, lineage(), diagnostics), { labelText });
    expectLanes(graph);
    expectOrthogonalRoutes(graph);
    expectRoutesBetweenEndpoints(graph);
    expectLaneLabelsFit(graph);
    expectRoutesClearOfLaneLabels(graph);
    expectSharedLabels(graph);
    expectLabelsClearOfCards(graph);
    const kpis = lane(graph, "measure").map((id) => node(graph, id).layout);
    expect(middle(node(graph, "report:monatsbericht").layout)).toBe(
      (middle(kpis[0]) + middle(kpis[kpis.length - 1])) / 2,
    );
    // The loads into FACT_SALES join and carry one label; so do the lines out of FACT_SALES.
    const loads = [RECHNUNGSKOPF, RECHNUNGSPOS].map(
      (source) => edge(graph, `edge:loadedInto:${source}|${FACT_SALES}`).layout,
    );
    expect(loads.filter((layout) => layout?.label !== undefined)).toHaveLength(1);
    expect(loads[0]?.points.at(-1)).toEqual(loads[1]?.points.at(-1));
    const out = ["nettoumsatz", "deckungsbeitrag"].map(
      (kpi) => edge(graph, `edge:basisFor:${FACT_SALES}|measure:${kpi}`).layout,
    );
    expect(out.filter((layout) => layout?.label !== undefined)).toHaveLength(1);
    expect(out[0]?.points[0]).toEqual(out[1]?.points[0]);
    // The same graph and labels give the same boxes.
    expect(await layoutView(deriveView(model, lineage(), diagnostics), { labelText })).toEqual(
      graph,
    );
    // The SVG export draws it: the lanes, the collapsed card, the warning line.
    const svg = renderViewSvg(graph, {
      labelText,
      metadata: {
        company: "Demo",
        view: "Herkunft der Zahlen",
        ref: "main",
        commit: "x",
        date: "2026-11-30",
        asOf: "Stand",
      },
    }).svg;
    for (const text of ["Quelltabellen", "DWH-Tabellen", "Kennzahlen", "Berichte"])
      expect(svg).toContain(text);
    expect(svg).toContain("4 Kennzahlen noch nicht bis zur");
    expect(svg).toContain("ohne Schnittstelle");
    expect(svg).toContain('stroke-dasharray="6 6"');
  });

  test("expanded: one grey card per untraced KPI, each shown in the report", async () => {
    const { model, diagnostics } = await demoCompany();
    const graph = deriveView(model, lineage({ expandUntraced: true }), diagnostics);
    expect(graph.lineage?.collapsed).toBeUndefined();
    expect(graph.nodes.some((item) => item.id === LINEAGE_UNTRACED_ID)).toBe(false);
    const untraced = graph.lineage?.untraced ?? [];
    expect(lane(graph, "measure")).toEqual([
      "measure:auftragseingang",
      "measure:nettoumsatz",
      "measure:deckungsbeitrag",
      "measure:liefertreue",
      "measure:dso",
      "measure:offene_forderungen",
      "measure:ausschussquote",
      "measure:bestellvolumen",
      ...untraced,
    ]);
    for (const key of untraced) {
      expect(node(graph, key)).toMatchObject({
        emphasis: "context",
        details: { meta: { key: "views.lineage.untraced.kpi" } },
      });
      edge(graph, `edge:shownIn:${key}|report:monatsbericht`);
    }
  });
});

describe("the lineage diagram of the demo's Nettoumsatz (8c and 8d)", () => {
  test("the KPI in the middle of its tables, its report beside it", async () => {
    const { model, diagnostics } = await demoCompany();
    const request = lineage({ focus: "measure:nettoumsatz" });
    const graph = await layoutView(deriveView(model, request, diagnostics), {
      labelText: exportLabelText("de"),
    });
    expect(lane(graph, "source")).toEqual([RECHNUNGSKOPF, RECHNUNGSPOS, ACCOUNT, MATERIAL]);
    expect(lane(graph, "dwh")).toEqual([
      FACT_SALES,
      DIM_DATE,
      DIM_CUSTOMER,
      DIM_MATERIAL,
      DIM_COMPANY,
    ]);
    expect(lane(graph, "measure")).toEqual(["measure:nettoumsatz"]);
    expect(lane(graph, "report")).toEqual(["report:monatsbericht"]);
    expect(graph.lineage).toMatchObject({ focus: "measure:nettoumsatz", untraced: [] });
    expect(graph.lineage?.collapsed).toBeUndefined();
    expect(node(graph, "measure:nettoumsatz").emphasis).toBe("focus");
    expect(node(graph, "report:monatsbericht").emphasis).toBeUndefined();
    // Only Nettoumsatz's own columns: no COST_AMOUNT.
    expect(edge(graph, `edge:basisFor:${FACT_SALES}|measure:nettoumsatz`).label).toEqual({
      text: "NET_AMOUNT",
    });
    expectLanes(graph);
    expectOrthogonalRoutes(graph);
    expectRoutesBetweenEndpoints(graph);
    expectLabelsClearOfCards(graph);
    const tables = lane(graph, "dwh").map((id) => node(graph, id).layout);
    const kpi = node(graph, "measure:nettoumsatz").layout;
    expect(middle(kpi)).toBe((middle(tables[0]) + middle(tables[tables.length - 1])) / 2);
    expect(middle(node(graph, "report:monatsbericht").layout)).toBe(middle(kpi));
  });

  test("an untraced KPI and its taller report stand on one straight line (#448)", async () => {
    const { model, diagnostics } = await demoCompany();
    const graph = await layoutView(
      deriveView(model, lineage({ focus: "measure:bestandswert", colorBy: "system" }), diagnostics),
      { labelText: exportLabelText("en") },
    );
    expect(lane(graph, "measure")).toEqual(["measure:bestandswert"]);
    expect(lane(graph, "report")).toEqual(["report:monatsbericht"]);
    const kpi = node(graph, "measure:bestandswert").layout;
    const report = node(graph, "report:monatsbericht").layout;
    // The report card is the taller one: it stands at the top, the KPI at its middle.
    expect(report?.height).toBeGreaterThan(kpi?.height ?? 0);
    expect(middle(kpi)).toBe(middle(report));
    const points = edge(graph, "edge:shownIn:measure:bestandswert|report:monatsbericht").layout
      ?.points;
    expect(new Set(points?.map((point) => point.y))).toEqual(new Set([middle(kpi)]));
    expectLanes(graph);
    expectOrthogonalRoutes(graph);
    expectRoutesBetweenEndpoints(graph);
  });

  test("a breakdown by the dimension itself reads its dimension table through the join", async () => {
    // Nettoumsatz by the material and the invoice's recipient themselves, not by an attribute.
    // (The first match of each is Nettoumsatz's.)
    const { model, diagnostics } = await demoCompanyWith(KPIS, (text) =>
      text
        .replace(
          "by rechnungsposition.rechnung -> rechnungsempfaenger -> kundengruppe",
          "by rechnung.rechnungsempfaenger",
        )
        .replace("by rechnungsposition.material -> sparte", "by rechnungsposition.material"),
    );
    for (const [audience, customer, material] of [
      ["expert", "CUSTOMER_KEY", "MATERIAL_NO"],
      ["management", "Rechnungsempfänger", "Material"],
    ] as const) {
      const graph = deriveView(
        model,
        lineage({ focus: "measure:nettoumsatz", audience }),
        diagnostics,
      );
      expect(lane(graph, "dwh"), audience).toEqual([
        FACT_SALES,
        DIM_DATE,
        DIM_CUSTOMER,
        DIM_MATERIAL,
        DIM_COMPANY,
      ]);
      // The dimension table's join column: the reference (DIM_CUSTOMER), the business key
      // (DIM_MATERIAL).
      expect(
        edge(graph, `edge:basisFor:${DIM_CUSTOMER}|measure:nettoumsatz`),
        audience,
      ).toMatchObject({
        label: { text: customer },
        elements: expect.arrayContaining([`${DIM_CUSTOMER}.kunde_key`]),
      });
      expect(
        edge(graph, `edge:basisFor:${DIM_MATERIAL}|measure:nettoumsatz`),
        audience,
      ).toMatchObject({
        label: { text: material },
        elements: expect.arrayContaining([`${DIM_MATERIAL}.nummer`]),
      });
      // Their loads are drawn too.
      expect(lane(graph, "source"), audience).toEqual(expect.arrayContaining([ACCOUNT, MATERIAL]));
    }
  });

  test("a breakdown by the dimension itself reads the join columns of every fact table", async () => {
    // A second fact table of the invoice lines joins the customers by their business key
    // (CUSTOMER_NO); FACT_SALES joins them through the surrogate key (CUSTOMER_KEY).
    const files = await demoCompanyFiles([
      [KPIS, byRecipient],
      [
        BI,
        (text) =>
          text.replace(
            "  // The other facts,",
            [
              '  table fakt_umsatz_archiv "FACT_SALES_ARCHIVE" {',
              "    holds rechnungsposition",
              "    loadsFrom erp_dbo.rechnungsposition, erp_dbo.rechnungskopf",
              '    column rechnung "INVOICE_NO" { key  datatype "NVARCHAR(10)"  maps rechnung.nummer }',
              '    column position "LINE_NO" { key  datatype "INT"  maps rechnungsposition.position }',
              '    column kunde "CUSTOMER_NO" { datatype "NVARCHAR(10)"  maps rechnung.rechnungsempfaenger }',
              '    column datum "INVOICE_DATE" { datatype "DATE"  maps rechnung.rechnungsdatum }',
              '    column nettowert "NET_AMOUNT" { datatype "DECIMAL(15,2)"  maps rechnungsposition.nettowert }',
              "  }",
              "",
              "  // The other facts,",
            ].join("\n"),
          ),
      ],
    ]);
    const { model, diagnostics } = await files;
    const graph = deriveView(model, lineage({ focus: "measure:nettoumsatz" }), diagnostics);
    expect(lane(graph, "dwh")).toEqual(
      expect.arrayContaining([FACT_SALES, "schema:bi_mart.fakt_umsatz_archiv", DIM_CUSTOMER]),
    );
    expect(edge(graph, `edge:basisFor:${DIM_CUSTOMER}|measure:nettoumsatz`)).toMatchObject({
      label: { text: "CUSTOMER_KEY, CUSTOMER_NO" },
      elements: expect.arrayContaining([`${DIM_CUSTOMER}.kunde_key`, `${DIM_CUSTOMER}.nummer`]),
    });
  });

  test("a customer breakdown reads the customer join's column, not a held org unit's code", async () => {
    // DIM_CUSTOMER also holds the plants (its only key column would be their code column), and
    // FACT_SALES joins it by the customer's business key (CUSTOMER_NO), not the surrogate.
    const { model, diagnostics } = await demoCompanyFiles([
      [KPIS, byRecipient],
      [
        BI,
        (text) =>
          text
            .replace("      references bi_mart.dim_kunde.kunde_key\n", "")
            .replace("    holds kunde\n", "    holds kunde\n    holds site\n"),
      ],
    ]);
    const dimension = model.elements[DIM_CUSTOMER];
    expect(dimension?.kind === "table" ? dimension.holdsOrg : undefined).toEqual(["site"]);
    const graph = deriveView(model, lineage({ focus: "measure:nettoumsatz" }), diagnostics);
    const line = edge(graph, `edge:basisFor:${DIM_CUSTOMER}|measure:nettoumsatz`);
    expect(line.label).toEqual({ text: "CUSTOMER_NO" });
    expect(line.elements).toContain(`${DIM_CUSTOMER}.nummer`);
    expect(line.elements).not.toContain(`${DIM_CUSTOMER}.kunde_key`);
  });

  test("a customer breakdown on a table of customers and plants reads the customer join, not PLANT_CODE", async () => {
    // As above, with a plant code column of its own and the surrogate join kept: the compiled
    // join is FACT_SALES.CUSTOMER_KEY = DIM_CUSTOMER.CUSTOMER_KEY, whatever the org code column.
    const { model, diagnostics } = await demoCompanyFiles([
      [KPIS, byRecipient],
      [
        BI,
        (text) =>
          text.replace(
            "    holds kunde\n",
            '    holds kunde\n    holds site\n    column werk "PLANT_CODE" { key  datatype "NCHAR(4)" }\n',
          ),
      ],
    ]);
    const graph = deriveView(model, lineage({ focus: "measure:nettoumsatz" }), diagnostics);
    const line = edge(graph, `edge:basisFor:${DIM_CUSTOMER}|measure:nettoumsatz`);
    expect(line.label).toEqual({ text: "CUSTOMER_KEY" });
    expect(line.elements).toContain(`${DIM_CUSTOMER}.kunde_key`);
    expect(line.elements).not.toContain(`${DIM_CUSTOMER}.werk`);
  });

  test("colours the tables and the report by system with the data model's property", async () => {
    const { model, diagnostics } = await demoCompany();
    const graph = deriveView(
      model,
      lineage({ focus: "measure:nettoumsatz", colorBy: "system", audience: "management" }),
      diagnostics,
    );
    expect(graph.propertyColoring).toMatchObject({
      property: DATA_MODEL_COLOR_PROPERTY,
      label: { key: "views.lineage.colorBy.system" },
    });
    // In the order the diagram draws the systems, as the designs legend.
    expect(graph.propertyColoring?.buckets.map((bucket) => bucket.value)).toEqual([
      "element:erp",
      "element:crm",
      "element:bi",
    ]);
    // With the system's level as the landscape draws it, by which Standard colours it.
    expect(node(graph, ACCOUNT).propertyFacet).toEqual({
      value: "element:crm",
      label: { text: "CRM" },
      category: "isa4",
    });
    expect(graph.propertyColoring?.buckets.map((bucket) => bucket.category)).toEqual([
      "isa4",
      "isa4",
      "isa4",
    ]);
    expect(node(graph, "report:monatsbericht").propertyFacet?.value).toBe("element:bi");
    expect(node(graph, "measure:nettoumsatz").propertyFacet).toBeUndefined();
  });

  test("is the same graph for the same model, whatever the order of its elements", async () => {
    const { model, diagnostics } = await demoCompany();
    const request = lineage({ focus: "measure:nettoumsatz" });
    expect(deriveView(reversed(model), request, diagnostics)).toEqual(
      deriveView(model, request, diagnostics),
    );
  });
});

describe("the lineage diagram of the golden example", () => {
  test("draws the Monatsbericht's traced KPI and the one not yet traced", () => {
    const graph = deriveView(
      exampleModel(),
      lineage({ audience: "keyUser" }),
      exampleDiagnostics(),
    );
    expect(lane(graph, "measure")).toEqual(["measure:nettoumsatz", LINEAGE_UNTRACED_ID]);
    expect(node(graph, LINEAGE_UNTRACED_ID).title).toEqual({
      key: "views.lineage.untraced.title",
      params: { count: 1 },
    });
    expect(lane(graph, "dwh").length).toBeGreaterThan(0);
    expect(lane(graph, "source").length).toBeGreaterThan(0);
  });

  test("an untraced KPI is its own card, with no table", () => {
    const graph = deriveView(
      exampleModel(),
      lineage({ focus: "measure:umsatz" }),
      exampleDiagnostics(),
    );
    expect(node(graph, "measure:umsatz")).toMatchObject({
      emphasis: "focus",
      details: { meta: { key: "views.lineage.untraced.kpi" } },
    });
    expect(graph.lineage?.untraced).toEqual(["measure:umsatz"]);
    expect(lane(graph, "dwh")).toEqual([]);
    expect(lane(graph, "source")).toEqual([]);
  });

  test("refuses a missing focus, one not in the model and one that is no KPI or report", () => {
    const codeOf = (request: LineageRequest) => {
      try {
        deriveView(exampleModel(), request, []);
      } catch (error) {
        expect(error).toBeInstanceOf(ViewRequestError);
        return (error as ViewRequestError).code;
      }
      return undefined;
    };
    const { focus: _, ...withoutFocus } = lineage();
    expect(codeOf(withoutFocus)).toBe("focusRequired");
    expect(codeOf(lineage({ focus: "measure:gibtsnicht" }))).toBe("focusNotFound");
    expect(codeOf(lineage({ focus: "data:kunde" }))).toBe("focusKind");
  });
});
