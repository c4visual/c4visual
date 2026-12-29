import { getResources, type Locale, locales } from "@c4visual/i18n";
import {
  type CompanyModel,
  type CoverageStatus,
  elementsOfKind,
  FIELD_TYPES,
  KIND_NAMESPACE,
  type ModelElement,
  SEVERITIES,
  TABLE_ROLES,
} from "@c4visual/model";
import {
  AUDIENCES,
  busMatrixLabels,
  columnLoadsFromLabel,
  DATA_MODEL_COLOR_BY,
  DATA_SOURCE_SIDES,
  dataCoverageLine,
  dataSourcesLabels,
  dataSourcesLine,
  deriveBusMatrix,
  deriveColumnList,
  deriveDataCoverage,
  deriveDataSources,
  deriveMeasureCatalog,
  deriveMeasureCoverage,
  deriveProcessCommentOverview,
  deriveReportInventory,
  deriveView,
  EDGE_KINDS,
  EMPHASES,
  elementFacts,
  GROUP_COUNT_KINDS,
  HEATMAP_COLOR_BY,
  HEATMAP_LOCAL_SHARES,
  LANDSCAPE_GROUPINGS,
  LANDSCAPE_LEVELS,
  type LandscapeRequest,
  LINEAGE_COLOR_BY,
  LINEAGE_STAGES,
  MATRIX_CELL_KINDS,
  MATRIX_COLUMN_ORDERS,
  measureCatalogLabels,
  measureCoverageLabels,
  measureCoverageLine,
  NODE_CATEGORIES,
  processCommentLabels,
  reportInventoryLabels,
  VIEW_CHANGES,
  VIEW_STATUSES,
  type ViewBadge,
  type ViewGraph,
  type ViewLabel,
  type ViewNode,
  type ViewRequest,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import {
  badgeTextWidth,
  bucketTextWidth,
  CARD_CHROME,
  CARD_MAX_WIDTH,
  cardWidth,
  countLineWidth,
  idLineWidth,
  LANE_LABEL_LENGTHS,
  labelWidth,
  laneTextWidth,
  META_LABEL_LENGTHS,
  metaLineWidth,
  monoWidth,
  nominalLaneWidth,
  summaryTitleLength,
  textWidth,
  tileLineWidth,
  titleLineWidth,
} from "../src/layout/sizes";
import { department, model as modelOf, process, system } from "./builders";
import { scenarioChanges, scenarioHead } from "./changes-fixture";
import { exampleDiagnostics, exampleElements, exampleModel, exampleStepSequences } from "./example";
import { heatmap, journey, landscape, masterDataMap } from "./request";

// Every ui key a derivation can put into a graph must exist in packages/i18n (German is the
// reference; the i18n tests keep English in step). Keys with a `count` param are i18next plurals
// (`<key>_one`, `<key>_other`).

interface EmittedKey {
  readonly key: string;
  readonly plural: boolean;
}

const COVERAGE: readonly CoverageStatus[] = ["gap", "single", "overlap"];

/** Keys built from the vocabulary: legend entries for every value, generated group labels, … */
function vocabularyKeys(): EmittedKey[] {
  const keys = (prefix: string, values: readonly string[]) =>
    values.map((value) => ({ key: `${prefix}.${value}`, plural: false }));
  return [
    ...keys("views.legend.kind", Object.keys(KIND_NAMESPACE)),
    ...keys("views.legend.category", NODE_CATEGORIES),
    ...keys("views.legend.status", VIEW_STATUSES),
    ...keys("views.legend.emphasis", EMPHASES),
    ...keys("views.legend.edge", EDGE_KINDS),
    { key: "views.legend.step.number", plural: false },
    ...keys("views.legend.severity", SEVERITIES),
    ...keys("views.legend.change", VIEW_CHANGES),
    ...keys("views.landscape.group", ["companyWide", "unowned", "external"]),
    ...keys("views.landscape.group.level", ["isa4", "isa3", "ot"]),
    // the data model's records that no process writes
    { key: "views.dataModel.group.noProcess", plural: false },
    ...keys("views.heatmap.colorBy", HEATMAP_COLOR_BY),
    ...keys("views.heatmap.coverage", COVERAGE),
    ...keys("views.heatmap.local", HEATMAP_LOCAL_SHARES),
    { key: "views.heatmap.property.mixed", plural: false },
    { key: "views.heatmap.property.unset", plural: false },
    // a collapsed group's value line (`propertyFacetParts`): drawn, not in the graph
    { key: "views.landscape.property.unranked", plural: true },
    // the lines under a tile's name (`tileText`): drawn, not in the graph
    { key: "views.heatmap.tile.gap", plural: false },
    { key: "views.heatmap.tile.processes", plural: true },
    { key: "views.heatmap.tile.systems", plural: true },
    ...MATRIX_CELL_KINDS.flatMap((kind) => keys(`views.matrix.cell.${kind}`, ["label", "symbol"])),
    ...keys("views.matrix.column", ["data", "maintainedBy", "system"]),
    // the matrices' row switch and the swapped matrix's row line: drawn by the web app
    { key: "views.matrix.maintainedByLine", plural: false },
    ...keys("views.matrix.rows", ["data", "label", "lead", "systems"]),
    // the objects' chevrons, „Alle aufklappen / Alle zuklappen“ and an expanded object's own
    // column: drawn by the web app around `foldMasterDataMatrix`
    ...keys("views.matrix.fold", ["collapse", "collapseAll", "expand", "expandAll"]),
    { key: "views.matrix.wholeObject", plural: false },
    { key: "views.matrix.title", plural: false },
    // the matrix without Stammdaten: drawn by the web app instead of the empty table
    { key: "views.matrix.empty", plural: false },
    // the matrix's filters: drawn by the web app around `filterMasterDataMatrix`
    ...keys("views.matrix.filter", ["empty", "leadingOnly", "search"]),
    ...keys("views.matrix.filter.order", ["label", ...MATRIX_COLUMN_ORDERS]),
    ...["views.landscape.edge.interfaces", "views.badge.finding", "views.badge.findings"].map(
      (key) => ({ key, plural: true }),
    ),
    { key: "views.badge.collapsed.asset", plural: true },
    // collapsed groups: the count line's parts and the changes badge
    ...GROUP_COUNT_KINDS.map((kind) => ({ key: `views.landscape.holds.${kind}`, plural: true })),
    { key: "views.badge.changes", plural: true },
    // the KPI catalogue's Daten column: no example measure is linked to data yet
    ...keys("views.table.measures.data", ["linked", "missing"]),
    // the report inventory's Rhythmus without a schedule
    ...keys("enums:trigger", ["event", "manual", "ondemand"]),
    // the bus matrix's org columns: the example reaches a site, no legal entity
    ...keys("views.table.busMatrix.column", ["legalEntity", "site", "time"]),
    // the field lists, a table's columns and the bus matrix export's two counts: drawn by the web
    ...keys("views.table.fields.column", [
      "field",
      "key",
      "meaning",
      "references",
      "storedIn",
      "type",
      "values",
    ]),
    { key: "views.table.fields.keyField", plural: false },
    ...keys("views.table.columns.column", [
      "caveats",
      "column",
      "datatype",
      "key",
      "loadsFrom",
      "maps",
      "references",
    ]),
    ...keys("views.table.coverage.column", ["described", "fields"]),
    // a field's type in words: every type, the example declares some
    ...FIELD_TYPES.map((type) => ({ key: `enums:fieldType.${type}`, plural: false })),
    // the Datenquellen lists' Rolle and Bildet ab: every role, every org dimension
    ...keys("views.table.sources.role", [...TABLE_ROLES, "date"]),
    ...keys("views.table.sources.holds", ["date", "legalEntity", "site", "siteAndLegalEntity"]),
    // the DWH list's count line: the example's DWH tables are the ERP's own
    { key: "views.table.sources.line.dwh", plural: true },
    // the lineage diagram: its lanes, colouring, meta lines, business names, grain lines,
    // load labels and the collapsed card, every variant (the example shows some)
    ...keys("views.lineage.group", LINEAGE_STAGES),
    { key: "views.lineage.colorBy.system", plural: false },
    ...keys("views.lineage.meta", ["source", "fact", "dimension", "date", "dwh", "report"]),
    ...["source", "dwh"].flatMap((side) =>
      keys(`views.lineage.title.${side}`, ["data", "date", "legalEntity", "site"]),
    ),
    ...keys("views.lineage.grain", ["data", "dataHistory", "date", "legalEntity", "site"]),
    ...keys("views.lineage.load", ["noInterface", "loaded", "scheduled"]),
    { key: "views.lineage.traced", plural: false },
    { key: "views.lineage.untraced.kpi", plural: false },
    { key: "views.lineage.untraced.title", plural: true },
    // the process map: its bands and row, „Nicht zugeordnet“'s and an empty band's lines and
    // a card's hint count (drawn by the export and the canvas, not in the graph)
    ...keys("views.processMap.group", ["managementBand", "supportBand", "unplaced"]),
    { key: "views.processMap.unplacedMeta", plural: false },
    { key: "views.processMap.emptyBand", plural: false },
    { key: "views.processMap.hintCount", plural: true },
    // a stage head's tooltip with its target (spec 1.4; diagram-ui's `stageTargetTitle`)
    ...keys("views.processMap.stageTarget", ["avoids", "expects"]),
    ...keys("views.processMap.colour", ["noStatus", "department"]),
    // the coverage report's reason of a KPI that reads records: the example shows none
    { key: "views.table.measureCoverage.reason.records", plural: false },
  ];
}

/** A comment of the overview's labels (ADR-0044). */
function comment(process: string, kind: string, state: string, changedSince: boolean) {
  return {
    id: "1",
    process,
    kind,
    state,
    body: "Text",
    author: { id: "u", displayName: "Anna" },
    createdAt: "2026-12-12T10:00:00.000Z",
    changedSince,
    replies: [],
  };
}

/**
 * The labels of the KPI and report tables and of the data tables over the example: the download
 * rows with the Expert columns, the coverage lines and the „Lädt aus“ cells of every column.
 */
function exampleTableLabels(): unknown[] {
  const measures = deriveMeasureCatalog(exampleModel(), exampleDiagnostics());
  const reports = deriveReportInventory(exampleModel());
  const measureCoverage = deriveMeasureCoverage(exampleModel());
  const busMatrix = deriveBusMatrix(exampleModel());
  const coverage = deriveDataCoverage(exampleModel());
  const sources = deriveDataSources(exampleModel(), exampleDiagnostics());
  const tables = elementsOfKind(exampleModel(), "table").flatMap((table) => {
    const list = deriveColumnList(exampleModel(), table.key, exampleDiagnostics());
    return list === undefined ? [] : list.rows.map((row) => columnLoadsFromLabel(list, row));
  });
  return [
    ...DATA_SOURCE_SIDES.flatMap((side) => [
      dataSourcesLabels(sources, side, undefined, true),
      dataSourcesLine(sources.rows, side),
    ]),
    ...tables,
    measureCatalogLabels(measures, measures.rows, true),
    measureCoverageLabels(measureCoverage, measureCoverage.rows, true),
    measureCoverageLine(measureCoverage.rows),
    reportInventoryLabels(reports, reports.rows, true),
    processCommentLabels(
      deriveProcessCommentOverview(exampleModel(), [
        ...["change_request", "question", "note", "problem"].flatMap((kind) =>
          ["open", "done", "rejected"].map((state) => comment("process:o2c", kind, state, true)),
        ),
        comment("process:auftrag_fax", "note", "open", false),
        comment("process:entfernt", "note", "open", false),
      ]),
    ),
    busMatrixLabels(busMatrix, busMatrix.rows, true),
    dataCoverageLine(coverage),
  ];
}

/**
 * The labels of the element facts of every example element: `explore.element.fact.<name>`
 * (a `property` fact is named by its key) and the `enums` key of every enum value.
 */
function exampleFactKeys(): EmittedKey[] {
  return factKeys(exampleModel(), exampleElements());
}

/** The labels of the facts of documents and of what they describe: the hand-built example has none. */
function documentFactKeys(): EmittedKey[] {
  const base = { tags: [], properties: {}, provenance: system("x").provenance };
  const elements: ModelElement[] = [
    department("einkauf"),
    system("erp"),
    process("p2p", { department: "einkauf", steps: [] }),
    {
      ...base,
      kind: "document",
      key: "document:einkauf.bestellen",
      id: "bestellen",
      name: "Bestellen",
      department: "org:einkauf",
      documentKind: "work_instruction",
      file: "departments/einkauf/bestellen.md",
      describes: [{ target: "process:p2p" }],
    },
    {
      ...base,
      kind: "document",
      key: "document:hilfe",
      id: "hilfe",
      name: "Hilfe",
      documentKind: "system_guide",
      url: "https://dms.example/1",
      describes: [{ target: "element:erp" }],
    },
  ];
  return factKeys(modelOf(...elements), elements);
}

function factKeys(model: CompanyModel, elements: readonly ModelElement[]): EmittedKey[] {
  const found: EmittedKey[] = [];
  for (const element of elements) {
    const facts = elementFacts(model, exampleDiagnostics(), element.key, {});
    for (const fact of [...(facts?.details ?? []), ...(facts?.usage ?? [])]) {
      if (fact.name !== "property") {
        found.push({ key: `explore.element.fact.${fact.name}`, plural: false });
      }
      for (const value of fact.values) {
        if (value.kind === "enum") {
          found.push({ key: `enums:${value.set}.${value.value}`, plural: false });
        }
      }
    }
  }
  return found;
}

/** Every request type, level, grouping and audience over the example. */
function exampleGraphs(): ViewGraph[] {
  const requests: ViewRequest[] = [];
  for (const audience of AUDIENCES) {
    for (const grouping of LANDSCAPE_GROUPINGS) {
      for (const level of LANDSCAPE_LEVELS) {
        const focus: LandscapeRequest["focus"] =
          level === "L0" ? undefined : level === "L1" ? "org:vertrieb" : "element:erp";
        requests.push(landscape({ level, grouping, audience, focus }));
      }
      requests.push(landscape({ level: "L1", grouping, audience, focus: "org:werk_b" }));
    }
    for (const process of ["process:o2c", "process:p2p", "process:plan_to_produce"] as const) {
      requests.push(journey(process, { audience }));
    }
    requests.push(masterDataMap({ audience }), masterDataMap({ audience, focus: "data:kunde" }));
    for (const colorBy of DATA_MODEL_COLOR_BY) {
      requests.push(
        { type: "dataModel", audience, filters: {}, ref: "main", colorBy },
        {
          type: "dataModel",
          audience,
          filters: {},
          ref: "main",
          colorBy,
          focus: "data:rechnungsposition",
        },
      );
    }
    // The lineage diagram: a report's (collapsed and expanded) and a KPI's.
    for (const colorBy of LINEAGE_COLOR_BY) {
      for (const focus of ["report:monatsbericht", "measure:nettoumsatz"] as const)
        requests.push({ type: "lineage", audience, filters: {}, ref: "main", colorBy, focus });
    }
    requests.push({
      type: "lineage",
      audience,
      filters: {},
      ref: "main",
      focus: "report:monatsbericht",
      expandUntraced: true,
    });
    requests.push(
      heatmap({ audience }),
      heatmap({ audience, colorBy: "local" }),
      heatmap({ audience, colorBy: "property", property: "criticality" }),
      heatmap({ audience, colorBy: "systemProperty", property: "lifecycle" }),
    );
  }
  return requests.map((request) =>
    deriveView(exampleModel(), request, exampleDiagnostics(), {
      stepSequences: exampleStepSequences(),
    }),
  );
}

/** The i18n keys of every `ViewLabel` in a graph, wherever it is. */
function labelKeys(value: unknown, found: EmittedKey[] = []): EmittedKey[] {
  if (Array.isArray(value)) {
    for (const item of value) labelKeys(item, found);
  } else if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    const isLabel =
      typeof record.key === "string" &&
      Object.keys(record).every((k) => ["key", "params"].includes(k));
    if (isLabel) {
      const params = (record.params ?? {}) as Record<string, unknown>;
      found.push({
        key: params.ns === "enums" ? `enums:${record.key}` : (record.key as string),
        plural: params.count !== undefined,
      });
    } else {
      for (const child of Object.values(record)) labelKeys(child, found);
    }
  }
  return found;
}

function lookup(tree: unknown, key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        typeof node === "object" && node !== null && Object.hasOwn(node, part)
          ? (node as Record<string, unknown>)[part]
          : undefined,
      tree,
    );
}

function resolvedKeys({ key, plural }: EmittedKey): string[] {
  return plural ? [`${key}_one`, `${key}_other`] : [key];
}

function leaves(tree: unknown, path = ""): string[] {
  if (typeof tree !== "object" || tree === null) return [path];
  return Object.entries(tree).flatMap(([key, child]) =>
    leaves(child, path === "" ? key : `${path}.${key}`),
  );
}

describe("i18n keys of the views", () => {
  const emitted = [
    ...vocabularyKeys(),
    ...labelKeys(exampleGraphs()),
    ...labelKeys(exampleTableLabels()),
    ...exampleFactKeys(),
    ...documentFactKeys(),
  ];

  test("the element facts of documents use their labels", () => {
    const keys = documentFactKeys().map((entry) => entry.key);
    for (const key of [
      "explore.element.fact.describes",
      "explore.element.fact.documentKind",
      "explore.element.fact.documents",
      "explore.element.fact.file",
      "enums:documentKind.work_instruction",
      "enums:documentKind.system_guide",
    ])
      expect(keys, key).toContain(key);
  });

  test("the example's graphs use generated labels of every view type", () => {
    const keys = new Set(labelKeys(exampleGraphs()).map((entry) => entry.key));
    for (const prefix of [
      "views.legend.",
      "views.landscape.",
      "views.badge.",
      "views.heatmap.",
      "views.dataModel.",
      "views.lineage.",
    ]) {
      expect(
        [...keys].some((key) => key.startsWith(prefix)),
        prefix,
      ).toBe(true);
    }
  });

  test("the example's KPI and report tables use their generated labels", () => {
    const keys = new Set(labelKeys(exampleTableLabels()).map((entry) => entry.key));
    for (const key of [
      "views.table.measures.column.measure",
      "views.table.measures.data.missing",
      "views.table.reports.column.rhythm",
      "views.table.reports.localTool",
      "views.table.column.path",
    ]) {
      expect(keys.has(key), key).toBe(true);
    }
  });

  test("the example's data tables use their generated labels", () => {
    const keys = new Set(labelKeys(exampleTableLabels()).map((entry) => entry.key));
    for (const key of [
      "views.table.busMatrix.column.fact",
      "views.table.busMatrix.column.site",
      "views.table.busMatrix.column.time",
      "views.table.coverage.line.measures",
    ]) {
      expect(keys.has(key), key).toBe(true);
    }
  });

  test("the example's Datenquellen tables use their generated labels", () => {
    const keys = new Set(labelKeys(exampleTableLabels()).map((entry) => entry.key));
    for (const key of [
      "views.table.sources.column.loadedInto",
      "views.table.sources.role.date",
      "views.table.sources.holds.site",
      "views.table.sources.line.systems",
      "views.table.columns.dwhKey",
      "views.table.sourceCoverage.line.sourced",
    ]) {
      expect(keys.has(key), key).toBe(true);
    }
  });

  test("the element facts of KPIs, reports and fields use their labels", () => {
    const keys = new Set(exampleFactKeys().map((entry) => entry.key));
    for (const name of [
      "unit",
      "direction",
      "targetValue",
      "from",
      "aggregation",
      "timeField",
      "overTime",
      "breakdowns",
      "formula",
      "tool",
      "measures",
      "recipients",
      "rhythm",
      "reports",
      "dataObject",
      "group",
      "fieldType",
      "keyField",
      "references",
      "codeList",
      "aliases",
    ]) {
      expect(keys.has(`explore.element.fact.${name}`), name).toBe(true);
    }
    for (const key of [
      "enums:measureAggregation.sum",
      "enums:measureDirection.up",
      "enums:overTimeAggregation.last",
      "enums:fieldType.amount",
      "enums:flag.yes",
    ]) {
      expect(keys.has(key), key).toBe(true);
    }
  });

  test("the element facts of schemas, tables and columns use their labels", () => {
    const keys = new Set(exampleFactKeys().map((entry) => entry.key));
    for (const name of [
      "physicalName",
      "database",
      "dialect",
      "landing",
      "tables",
      "schema",
      "tableRole",
      "tableKind",
      "holds",
      "loadsFrom",
      "loadsInto",
      "dbt",
      "columns",
      "table",
      "keyColumn",
      "surrogate",
      "datatype",
      "maps",
      "history",
      "caveats",
      "referencedBy",
    ]) {
      expect(keys.has(`explore.element.fact.${name}`), name).toBe(true);
    }
    for (const key of [
      "enums:dialect.tsql",
      "enums:tableRole.fact",
      "enums:tableKind.date",
      "enums:history.from",
      "enums:elementKind.site",
    ]) {
      expect(keys.has(key), key).toBe(true);
    }
  });

  test.each(locales)("every key a derivation can emit exists in %s", (locale) => {
    const ui = getResources(locale, "ui");
    const missing = emitted
      .flatMap(resolvedKeys)
      .filter(
        (key) =>
          typeof (key.startsWith("enums:")
            ? lookup(getResources(locale, "enums"), key.slice("enums:".length))
            : lookup(ui, key)) !== "string",
      );
    expect([...new Set(missing)]).toEqual([]);
  });

  test("every views key in the resources is one the views emit or document", () => {
    const known = new Set(emitted.flatMap(resolvedKeys));
    const views = leaves(getResources("de", "ui").views, "views");
    expect(views.filter((key) => !known.has(key))).toEqual([]);
  });
});

/** A label as the canvas shows it in `locale`: the name, or the key's text with its params. */
function translate(label: ViewLabel, locale: Locale): string {
  if ("text" in label) return label.text;
  const params = label.params ?? {};
  const count = params.count;
  const key = count === undefined ? label.key : `${label.key}_${count === 1 ? "one" : "other"}`;
  const template = lookup(getResources(locale, params.ns === "enums" ? "enums" : "ui"), key);
  expect(typeof template, key).toBe("string");
  return String(template).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name]));
}

// The layout sizes generated labels by a nominal length (they are translated in the browser);
// these lengths must cover every translation, or the canvas would truncate them.
describe("the layout's room for generated labels", () => {
  const graphs = exampleGraphs();
  const counts = [1, 2, 12, 99];
  const countBadges = counts.flatMap((count): ViewBadge[] => [
    {
      kind: "findings",
      id: `findings:${count}`,
      target: "edge",
      severity: "warning",
      codes: ["C4V-PR-003"],
      count,
      label: { key: "views.badge.findings", params: { count } },
    },
    {
      kind: "collapsed",
      id: `collapsed:${count}`,
      target: "node",
      elementKind: "asset",
      count,
      label: { key: "views.badge.collapsed.asset", params: { count } },
    },
  ]);
  const bucketKeys = [
    ...COVERAGE.map((value) => `views.heatmap.coverage.${value}`),
    ...HEATMAP_LOCAL_SHARES.map((value) => `views.heatmap.local.${value}`),
    "views.heatmap.property.unset",
  ];

  test.each(locales)("covers the %s texts of edge labels, badges and heatmap buckets", (locale) => {
    const fits = (label: ViewLabel, room: number) =>
      expect(textWidth(translate(label, locale), 12), translate(label, locale)).toBeLessThanOrEqual(
        room,
      );
    for (const graph of graphs) {
      for (const edge of graph.edges) {
        if (edge.label) fits(edge.label, labelWidth(edge.label, 12));
      }
      for (const badge of graph.badges) fits(badge.label, badgeTextWidth(badge));
      for (const bucket of graph.heatmap?.buckets ?? []) {
        fits(bucket.label, bucketTextWidth({ label: bucket.label }));
      }
    }
    for (const count of counts) {
      const label = { key: "views.landscape.edge.interfaces", params: { count } };
      fits(label, labelWidth(label, 12));
    }
    for (const badge of countBadges) fits(badge.label, badgeTextWidth(badge));
    for (const key of bucketKeys) fits({ key }, bucketTextWidth({ label: { key } }));
  });

  test.each(locales)("covers the %s texts of the tile lines' labels", (locale) => {
    const fits = (label: ViewLabel, size: number) =>
      expect(
        textWidth(translate(label, locale), size),
        translate(label, locale),
      ).toBeLessThanOrEqual(tileLineWidth({ kind: "bucket", label }, size));
    for (const size of [12, 13]) {
      for (const key of bucketKeys) fits({ key }, size);
      fits({ key: "views.heatmap.tile.gap" }, size);
      for (const count of counts) {
        fits({ key: "views.heatmap.tile.systems", params: { count } }, size);
        fits({ key: "views.heatmap.tile.processes", params: { count } }, size);
      }
    }
  });
});

// Collapsed groups: the card is as wide as its count line ("6 Systeme · 2 Anlagen") and
// its badges, which the layout sizes by nominal lengths per kind (`GROUP_COUNT_LENGTHS`) and for
// the changes badge; they must cover the German and English texts, singular and plural.
describe("the layout's room for a collapsed group's count line and badges", () => {
  const counts = [1, 2, 12, 120];

  test.each(locales)("the nominal lengths cover the %s texts", (locale) => {
    for (const kind of GROUP_COUNT_KINDS) {
      for (const count of counts) {
        const label = { key: `views.landscape.holds.${kind}`, params: { count } };
        const text = translate(label, locale);
        expect(textWidth(text, 12, "regular"), text).toBeLessThanOrEqual(
          countLineWidth([{ kind, count, label }]),
        );
      }
    }
    for (const count of counts) {
      const label = { key: "views.badge.changes", params: { count } };
      const badge: ViewBadge = { kind: "changes", id: "changes", target: "group", count, label };
      const text = translate(label, locale);
      expect(textWidth(text, 12), text).toBeLessThanOrEqual(badgeTextWidth(badge));
    }
  });

  test.each(locales)("a count line in %s is as wide as its text with `labelText`", (locale) => {
    const parts = (["system", "asset"] as const).map((kind, index) => {
      const count = index + 1;
      return { kind, count, label: { key: `views.landscape.holds.${kind}`, params: { count } } };
    });
    const text = parts.map((part) => translate(part.label, locale)).join(" · ");
    const measured = countLineWidth(parts, (label) => translate(label, locale));
    expect(measured).toBeCloseTo(textWidth(text, 12, "regular"), 5);
  });
});

// Group lanes: routes keep the label row free, which the layout sizes for a generated label
// by its nominal length in uppercase glyphs (`LANE_LABEL_LENGTHS`); they must cover the German
// and English texts the canvas shows in uppercase, with its letter spacing.
describe("the layout's room for the labels of group lanes", () => {
  test("every generated lane label has a nominal length", () => {
    const keys = vocabularyKeys()
      .map(({ key }) => key)
      .filter(
        (key) =>
          key.startsWith("views.landscape.group.") ||
          key.startsWith("views.lineage.group.") ||
          key.endsWith(".group.noProcess"),
      );
    expect(keys.length).toBeGreaterThan(0);
    const lengths = Object.keys(LANE_LABEL_LENGTHS).filter((key) => key !== "removed");
    expect(lengths.sort()).toEqual(keys.sort());
  });

  test.each(locales)("the nominal lengths cover the %s texts", (locale) => {
    for (const [key, length] of Object.entries(LANE_LABEL_LENGTHS)) {
      const text = translate({ key: key === "removed" ? "canvas.change.removed" : key }, locale);
      expect(laneTextWidth(text), `${key}: ${text}`).toBeLessThanOrEqual(nominalLaneWidth(length));
    }
  });
});

// Element cards: the meta line shows translated labels (`enums`), which the layout sizes
// by nominal lengths per value (`META_LABEL_LENGTHS`); these must cover the German and English
// texts, and every card's meta line as the canvas composes it must fit the layout's estimate.
describe("the layout's room for the meta line of element cards", () => {
  /** A label of `length` lowercase letters at 12px: the room the layout reserves. */
  const room = (length: number) => labelWidth({ key: "nominal" }, 12, length);
  /** diagram-ui `kindLabel`: an attribute group is `elementKind.group`. */
  const enumKind = (kind: string) => (kind === "attributeGroup" ? "group" : kind);
  type Facet = "systemCategory" | "assetKind" | "elementKind";
  const enumsOf = (locale: Locale) =>
    getResources(locale, "enums") as unknown as Record<Facet, Record<string, string>>;
  const facets: readonly Facet[] = ["systemCategory", "assetKind", "elementKind"];

  test("every translated category, asset kind and element kind has a nominal length", () => {
    for (const facet of facets) {
      const lengths = Object.keys(META_LABEL_LENGTHS[facet]).map(enumKind).sort();
      expect(lengths, facet).toEqual(Object.keys(enumsOf("de")[facet]).sort());
    }
  });

  test.each(locales)("the nominal lengths cover the %s texts", (locale) => {
    const enums = enumsOf(locale);
    for (const facet of facets) {
      for (const [value, length] of Object.entries(META_LABEL_LENGTHS[facet])) {
        const text = enums[facet][enumKind(value)] ?? "";
        expect(text, `${facet}.${value}`).not.toBe("");
        expect(textWidth(text, 12, "regular"), `${facet}.${value}: ${text}`).toBeLessThanOrEqual(
          room(length),
        );
      }
    }
    const canvas = getResources(locale, "ui").canvas;
    const local = canvas.status.local;
    expect(textWidth(local, 12, "regular"), local).toBeLessThanOrEqual(
      room(META_LABEL_LENGTHS.local),
    );
    const removed = canvas.change.removed;
    expect(textWidth(removed, 12, "regular"), removed).toBeLessThanOrEqual(
      room(META_LABEL_LENGTHS.removed),
    );
    for (const [change, length] of Object.entries(META_LABEL_LENGTHS.changeChip)) {
      const chip = canvas.change[change as keyof typeof META_LABEL_LENGTHS.changeChip];
      expect(textWidth(chip, 12, "regular"), chip).toBeLessThanOrEqual(room(length));
    }
    const matrix = getResources(locale, "ui").views.matrix.title;
    expect(textWidth(matrix, 12, "regular"), matrix).toBeLessThanOrEqual(
      room(META_LABEL_LENGTHS.summary),
    );
  });

  // A summary card: "Führt 5 Stammdaten-Objekte" at 14px semibold, room by the count's
  // digits; with one digit the card fits the 250 px cap.
  test.each(locales)("the summary card's title fits its %s texts", (locale) => {
    for (const count of [1, 2, 4, 9, 12, 44, 99, 999]) {
      const titleRoom = labelWidth({ key: "nominal" }, 14, summaryTitleLength(count));
      const label = { key: "views.landscape.summary.leadingData", params: { count } };
      const title = translate(label, locale);
      expect(textWidth(title, 14), title).toBeLessThanOrEqual(titleRoom);
      const summary = { kind: "leadingData", label, elements: [] } as const;
      expect(titleLineWidth({ label: "", summary })).toBe(titleRoom);
      if (count < 10) expect(titleRoom + CARD_CHROME, title).toBeLessThanOrEqual(CARD_MAX_WIDTH);
    }
  });

  /**
   * A card's meta line as diagram-ui `metaOf` composes it in `locale` (local marker, category or
   * kind, separators), and its Expert id, which diagram-ui sets in mono on a line of its own
   * (`IdLine`).
   */
  function metaLine(
    node: ViewNode,
    locale: Locale,
  ): { readonly sans: string; readonly id: string } {
    const enums = enumsOf(locale);
    const { details } = node;
    const canvas = getResources(locale, "ui").canvas;
    if (node.summary !== undefined) {
      return { sans: getResources(locale, "ui").views.matrix.title, id: "" };
    }
    // The lineage diagram's generated meta line.
    if (details.meta !== undefined)
      return { sans: translate(details.meta, locale), id: details.id ?? "" };
    const category = details.systemCategory
      ? (enums.systemCategory[details.systemCategory] ?? details.systemCategory)
      : details.assetKind
        ? (enums.assetKind[details.assetKind] ?? details.assetKind)
        : (details.technology ?? enums.elementKind[enumKind(node.kind)] ?? node.kind);
    const parts =
      node.change === "removed"
        ? [canvas.change.removed, details.declaredIn ?? category]
        : [...(node.status.includes("local") ? [canvas.status.local] : []), category];
    return { sans: parts.join(" · "), id: details.id ?? "" };
  }

  /** The meta line and the id line of `node` in `locale` fit their estimates. */
  function expectMetaAndIdFit(node: ViewNode, locale: Locale): void {
    const { sans, id } = metaLine(node, locale);
    expect(textWidth(sans, 12, "regular"), `${node.id}: ${sans}`).toBeLessThanOrEqual(
      metaLineWidth(node, (label) => translate(label, locale)) + 1e-9,
    );
    expect(monoWidth(id, 12), `${node.id}: ${id}`).toBeLessThanOrEqual(idLineWidth(node) + 1e-9);
  }

  test.each(locales)("every card of a comparison fits its %s meta line (ghosts too)", (locale) => {
    const graphs = AUDIENCES.flatMap((audience) =>
      LANDSCAPE_GROUPINGS.map((grouping) =>
        deriveView(scenarioHead(), landscape({ audience, grouping }), [], {
          changes: scenarioChanges(),
        }),
      ),
    );
    const nodes = graphs.flatMap((graph) => graph.nodes);
    expect(nodes.some((node) => node.change === "removed")).toBe(true);
    for (const node of nodes) expectMetaAndIdFit(node, locale);
  });

  test.each(locales)("every card of the example's views fits its %s meta line", (locale) => {
    let cards = 0;
    for (const graph of exampleGraphs()) {
      for (const node of graph.nodes) {
        if (node.kind === "capability") continue;
        cards++;
        expectMetaAndIdFit(node, locale);
      }
    }
    expect(cards).toBeGreaterThan(100);
  });

  // With the Expert id on a line of its own, CARD_MAX_WIDTH is just above the example's
  // widest card in every audience, and no card of any example view truncates its title, meta line
  // or id line, in German and English.
  test.each(locales)("no card of any example view truncates its text in %s", (locale) => {
    const canvas = getResources(locale, "ui").canvas;
    let widest = 0;
    let cards = 0;
    for (const graph of everyExampleGraph()) {
      for (const node of graph.nodes) {
        if (node.kind === "capability") continue;
        cards++;
        const { sans, id } = metaLine(node, locale);
        const chip =
          node.change === "added" || node.change === "changed"
            ? 6 + textWidth(canvas.change[node.change], 12, "regular") + 12
            : 0;
        const lines = [
          textWidth(node.label, 14) + chip,
          textWidth(sans, 12, "regular"),
          monoWidth(id, 12),
        ];
        const needed = Math.max(...lines) + CARD_CHROME;
        widest = Math.max(widest, needed);
        expect(needed, `${graph.type} ${node.id} "${node.label}"`).toBeLessThanOrEqual(
          cardWidth(node),
        );
      }
    }
    expect(cards).toBeGreaterThan(1000);
    expect(widest).toBeLessThanOrEqual(CARD_MAX_WIDTH);
    expect(widest).toBeGreaterThan(CARD_MAX_WIDTH - 20);
  });
});

/** Every example view of test/layout-budget.test.ts, derived only (no layout). */
function everyExampleGraph(): ViewGraph[] {
  const elements = exampleElements();
  const keys = (kind: string) =>
    elements.filter((element) => element.kind === kind).map((element) => element.key);
  const requests: ViewRequest[] = [];
  for (const audience of AUDIENCES) {
    for (const process of keys("process")) requests.push(journey(process, { audience }));
    requests.push(heatmap({ audience }), masterDataMap({ audience }));
    for (const focus of keys("masterData")) requests.push(masterDataMap({ audience, focus }));
    for (const grouping of LANDSCAPE_GROUPINGS) {
      requests.push(landscape({ level: "L0", grouping, audience }));
      for (const focus of [...keys("department"), ...keys("site")]) {
        requests.push(landscape({ level: "L1", grouping, audience, focus }));
      }
      for (const focus of keys("system")) {
        requests.push(landscape({ level: "L2", grouping, audience, focus }));
      }
      requests.push(landscape({ level: "L3", grouping, audience, focus: "element:erp" }));
    }
  }
  return requests.map((request) =>
    deriveView(exampleModel(), request, exampleDiagnostics(), {
      stepSequences: exampleStepSequences(),
    }),
  );
}
