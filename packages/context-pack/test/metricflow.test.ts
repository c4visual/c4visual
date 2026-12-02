import { exportDbt } from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import {
  type CompanyModel,
  canonicalMapping,
  type DataKey,
  type DataPath,
  type FieldKey,
  fieldPathText,
  formulaText,
  type Measure,
  type MeasureKey,
  metricFlowShape,
  type PhysicalTable,
  quoteIdentifier,
  schemaDialect,
  tableColumns,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { parseDocument } from "yaml";
import { compiledExample, readDemoCompany } from "./helpers";

// The MetricFlow part of the dbt export (ADR-0042 §12, ADR-0040 §8 and its update of
// 2026-11-29): the semantic models of the target's dbt
// models and the metrics of the KPIs, every skipped KPI in the header with its reason. Beside the
// golden bytes, two checks `dbt parse` does not make: the resolution test (every `Dimension('…')`
// of a filter, every time dimension resolves to an emitted entity path) and the parity test (every
// exported metric is the model's projection, `metricFlowShape`). `mf validate-configs` is not
// allowed: MetricFlow is BSL-licensed (ADR-0014).

// ---------------------------------------------------------------------------------------------
// The YAML as MetricFlow reads it

interface Entity {
  readonly name: string;
  readonly type: string;
  readonly expr: string;
}
interface Dimension {
  readonly name: string;
  readonly type: string;
  readonly expr: string;
  readonly type_params?: {
    readonly time_granularity: string;
    readonly validity_params?: Record<string, boolean>;
  };
}
interface SemanticMeasure {
  readonly name: string;
  readonly agg: string;
  readonly expr: string | number;
  readonly agg_time_dimension: string;
  readonly non_additive_dimension?: { readonly name: string; readonly window_choice: string };
}
interface SemanticModelEntry {
  readonly name: string;
  readonly model: string;
  readonly primary_entity?: string;
  readonly entities?: readonly Entity[];
  readonly dimensions?: readonly Dimension[];
  readonly measures?: readonly SemanticMeasure[];
}
interface MetricEntry {
  readonly name: string;
  readonly label: string;
  readonly description?: string;
  readonly type: "simple" | "derived";
  readonly type_params: {
    readonly measure?: string;
    readonly expr?: string;
    readonly metrics?: readonly { readonly name: string }[];
  };
  readonly filter?: readonly string[];
  readonly config: { readonly meta: Record<string, unknown> };
}
interface Exported {
  readonly semantic_models?: readonly SemanticModelEntry[];
  readonly metrics?: readonly MetricEntry[];
}

/** YAML 1.1 reading, failing on any error or warning. */
function read(text: string): Exported {
  const document = parseDocument(text, { version: "1.1" });
  expect(document.errors, text).toEqual([]);
  expect(document.warnings, text).toEqual([]);
  return document.toJS() as Exported;
}

/** The header's skip list: `[measure key, reason line]`. */
function skipList(text: string): [string, string][] {
  return text
    .split("\n")
    .filter((line) => line.startsWith("# - measure:"))
    .map((line) => {
      const rest = line.slice(4);
      const key = rest.slice(0, rest.indexOf(" ("));
      // The name may hold parentheses itself (`Forderungslaufzeit (DSO)`), a reason none.
      return [key, rest.slice(rest.lastIndexOf("): ") + 3)];
    });
}

/**
 * The entity paths of a semantic model's dimensions (MetricFlow's `<entity>__<dimension>`): its
 * own dimensions under its primary entity, and those of every model whose primary or natural
 * entity is one of its foreign entities.
 */
function entityPaths(
  models: readonly SemanticModelEntry[],
  model: SemanticModelEntry,
): Map<string, Dimension> {
  const paths = new Map<string, Dimension>();
  const primary =
    model.primary_entity ?? model.entities?.find((entity) => entity.type === "primary")?.name;
  if (primary !== undefined) {
    for (const dimension of model.dimensions ?? []) {
      paths.set(`${primary}__${dimension.name}`, dimension);
    }
  }
  for (const entity of model.entities ?? []) {
    if (entity.type !== "foreign") continue;
    for (const other of models) {
      const own = other.entities?.find(
        (candidate) =>
          candidate.name === entity.name &&
          (candidate.type === "primary" || candidate.type === "natural"),
      );
      if (own === undefined) continue;
      for (const dimension of other.dimensions ?? []) {
        paths.set(`${entity.name}__${dimension.name}`, dimension);
      }
    }
  }
  return paths;
}

/**
 * The resolution test (ADR-0042 §12): every measure's `agg_time_dimension` and non-additive
 * dimension is a time dimension of its own model, every `Dimension('…')` of a metric's filter an
 * entity path of its measure's model (a derived metric has no filter here). Returns what does not
 * resolve; `[]` when everything does.
 */
function unresolved(exported: Exported): string[] {
  const models = exported.semantic_models ?? [];
  const problems: string[] = [];
  const owner = new Map<string, SemanticModelEntry>();
  for (const model of models) {
    const times = new Set(
      (model.dimensions ?? []).filter((d) => d.type === "time").map((d) => d.name),
    );
    for (const measure of model.measures ?? []) {
      owner.set(measure.name, model);
      if (!times.has(measure.agg_time_dimension)) {
        problems.push(`${measure.name}: time ${measure.agg_time_dimension}`);
      }
      const window = measure.non_additive_dimension?.name;
      if (window !== undefined && !times.has(window)) problems.push(`${measure.name}: ${window}`);
    }
  }
  for (const metric of exported.metrics ?? []) {
    const filters = metric.filter ?? [];
    if (metric.type === "derived") {
      if (filters.length > 0) problems.push(`${metric.name}: a filter on a derived metric`);
      continue;
    }
    const model = owner.get(metric.type_params.measure ?? "");
    if (model === undefined) {
      problems.push(`${metric.name}: measure ${metric.type_params.measure}`);
      continue;
    }
    const paths = entityPaths(models, model);
    for (const filter of filters) {
      for (const [, path] of filter.matchAll(/\{\{ Dimension\('([^']*)'\) \}\}/g)) {
        if (paths.get(path ?? "")?.type !== "categorical") {
          problems.push(`${metric.name}: Dimension('${path}')`);
        }
      }
    }
  }
  return problems;
}

/** The SQL texts a column may stand as in an `expr`: its name, quoted when its dialect needs it. */
function sqlNames(model: CompanyModel, table: PhysicalTable): Map<string, DataPath | undefined> {
  const schema = model.elements[table.parent];
  const dialect = schema?.kind === "schema" ? schemaDialect(model, schema) : undefined;
  const names = new Map<string, DataPath | undefined>();
  for (const column of tableColumns(model, table)) {
    if (column.references !== undefined) continue;
    const maps = column.maps === undefined ? undefined : canonicalMapping(model, column.maps);
    names.set(quoteIdentifier(column.name, dialect ?? "tsql") ?? column.name, maps);
  }
  return names;
}

/** `rechnung.nummer` → `[field:rechnung.nummer]`: a projection's one-field path, canonical. */
function pathOfText(model: CompanyModel, text: string): string {
  return canonicalMapping(model, [`field:${text}` as FieldKey]).join(" ");
}

/**
 * The parity test (ADR-0040 §8 update): every exported metric equals the model's projection of
 * its measure (`metricFlowShape`), on the fact table it stands on: name (after the metric prefix),
 * label, description, type, the filters (count, operator, codes, the column's field), `meta`; a simple metric's `agg`, its `expr` (1, or
 * a column storing the projected field), its time dimension's column storing `time`, its window;
 * a derived metric's expression and inputs. Returns the differences; `[]` when there are none.
 */
function parityProblems(model: CompanyModel, exported: Exported, metricPrefix = ""): string[] {
  const problems: string[] = [];
  const models = exported.semantic_models ?? [];
  const tables = Object.values(model.elements).filter(
    (element): element is PhysicalTable => element.kind === "table",
  );
  const differ = (metric: string, what: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      problems.push(`${metric} ${what}: ${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`);
    }
  };
  for (const metric of exported.metrics ?? []) {
    const key = metric.config.meta.c4v_key as MeasureKey;
    const measure = model.elements[key] as Measure;
    const logical = metricFlowShape(measure);
    if (logical === undefined) {
      problems.push(`${metric.name}: no projection`);
      continue;
    }
    differ(metric.name, "name", metric.name, `${metricPrefix}${logical.name}`);
    differ(metric.name, "label", metric.label.startsWith(logical.label), true);
    differ(metric.name, "description", metric.description, logical.description);
    differ(metric.name, "type", metric.type, logical.type);
    differ(metric.name, "filters", (metric.filter ?? []).length, (logical.filter ?? []).length);
    const { c4v_key: _, ...meta } = metric.config.meta;
    differ(metric.name, "meta", meta, logical.meta);
    if (logical.type === "derived" && measure.formula !== undefined) {
      differ(
        metric.name,
        "expr",
        metric.type_params.expr,
        formulaText(measure.formula, (operand) => `${metricPrefix}${operand.split(":")[1]}`),
      );
      differ(
        metric.name,
        "metrics",
        metric.type_params.metrics?.map((input) => input.name),
        logical.type_params?.metrics.map((id) => `${metricPrefix}${id}`),
      );
      continue;
    }
    const home = models.find((entry) =>
      entry.measures?.some((candidate) => candidate.name === metric.type_params.measure),
    );
    const placed = home?.measures?.find((entry) => entry.name === metric.type_params.measure);
    const dbt = /^ref\('(.*)'\)$/.exec(home?.model ?? "")?.[1];
    const table = tables.find((candidate) => candidate.dbt === dbt);
    if (home === undefined || placed === undefined || table === undefined) {
      problems.push(`${metric.name}: no measure in a semantic model`);
      continue;
    }
    const columns = sqlNames(model, table);
    const fact = [...table.holds]
      .sort()
      .find((held) => model.elements[held]?.kind === "transactionData") as DataKey;
    const counted = columns.get(String(placed.expr));
    const role =
      measure.aggregation === "distinct" &&
      model.elements[measure.from as DataKey]?.kind === "masterData"
        ? counted
        : undefined;
    const shape = metricFlowShape(measure, {
      model,
      fact,
      ...(role === undefined ? {} : { role }),
    });
    differ(metric.name, "agg", placed.agg, shape?.measure?.agg);
    if (shape?.measure?.expr === "1") differ(metric.name, "expr", placed.expr, 1);
    else {
      differ(
        metric.name,
        "expr",
        counted?.join(" "),
        pathOfText(model, shape?.measure?.expr ?? ""),
      );
    }
    const time = home.dimensions?.find((d) => d.name === placed.agg_time_dimension);
    differ(
      metric.name,
      "time",
      columns.get(time?.expr ?? "")?.join(" "),
      measure.time === undefined ? undefined : canonicalMapping(model, measure.time).join(" "),
    );
    differ(
      metric.name,
      "time path",
      shape?.measure?.agg_time_dimension,
      measure.time && fieldPathText(measure.time),
    );
    differ(
      metric.name,
      "window",
      placed.non_additive_dimension?.window_choice,
      shape?.measure?.non_additive_dimension?.window_choice,
    );
    // Each filter: operator, codes and the column its dimension stands for.
    measure.where.forEach((expected, index) => {
      const parsed = parseFilter(metric.filter?.[index] ?? "");
      const owner = parsed && filterOwner(models, home, parsed.dimension);
      const ownerTable = owner && tableOf(owner.model);
      const dimension = owner?.dimension;
      const column =
        ownerTable && dimension
          ? sqlNames(model, ownerTable).get(String(dimension.expr))
          : undefined;
      differ(metric.name, `filter ${index} operator`, parsed?.operator, expected.operator);
      differ(metric.name, `filter ${index} values`, parsed?.values, expected.values);
      differ(
        metric.name,
        `filter ${index} column`,
        column?.join(" "),
        canonicalMapping(model, expected.path.slice(-1)).join(" "),
      );
    });
  }
  return problems;

  function tableOf(entry: SemanticModelEntry): PhysicalTable | undefined {
    const dbt = /^ref\('(.*)'\)$/.exec(entry.model)?.[1];
    return tables.find((candidate) => candidate.dbt === dbt);
  }
}

/** The semantic model and dimension an entity path of a metric's model names. */
function filterOwner(
  models: readonly SemanticModelEntry[],
  home: SemanticModelEntry,
  path: string,
): { model: SemanticModelEntry; dimension: Dimension } | undefined {
  const dimension = entityPaths(models, home).get(path);
  const owner = models.find((entry) => entry.dimensions?.includes(dimension as Dimension));
  return dimension === undefined || owner === undefined ? undefined : { model: owner, dimension };
}

/**
 * An exported filter read back: `IN` or the NULL-safe `NOT IN`, its codes (quotes undoubled, the
 * Jinja escapes undone; an unquoted `TRUE`/`1`, `FALSE`/`0` a flag) and its entity path.
 */
function parseFilter(
  text: string,
): { operator: "in" | "notIn"; values: string[]; dimension: string } | undefined {
  const plain = text.replace(/\{\{ '(\{\{|\{%|\{#)' \}\}/g, "$1");
  const dimension = /^\(?\{\{ Dimension\('([^']*)'\) \}\}/.exec(plain)?.[1];
  const operator = /^\(.* IS NULL OR .* NOT IN \(/.test(plain)
    ? "notIn"
    : /^\{\{ Dimension\('[^']*'\) \}\} IN \(/.test(plain)
      ? "in"
      : undefined;
  const list = / IN \((.*)\)\)?$/.exec(plain)?.[1];
  if (dimension === undefined || operator === undefined || list === undefined) return undefined;
  const values = [...list.matchAll(/'((?:[^']|'')*)'|(TRUE|1)|(FALSE|0)/g)].map((match) =>
    match[1] !== undefined
      ? match[1].replaceAll("''", "'")
      : match[2] !== undefined
        ? "true"
        : "false",
  );
  return { operator, values, dimension };
}

// ---------------------------------------------------------------------------------------------
// A small workspace with one case per rule

// A PostgreSQL DWH `dwh`: order lines with a customer through a surrogate and a goods recipient
// through the historized business key (two dimension models of one table), a material by its
// business key, a stock snapshot, delivery lines whose header has a composite key and whose date
// column is no date; KPIs for each export rule and each skip reason.
const FIXTURE = new Map([
  ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }\n'],
  [
    "catalog/systems.c4v",
    `system dwh "Data Warehouse" {
  container db "DWH-Datenbank" { technology "PostgreSQL 16" }
}
system erp "ERP" {}
`,
  ],
  [
    "catalog/masterdata.c4v",
    `masterData kunde "Kunde" {
  owner vertrieb
  leading erp
  field nummer "Kundennummer" { key }
  field branche "Branche" {
    type code
    value "MB"
    value "X'Y{{"
  }
  field land "Land" { type code }
}
masterData material "Material" {
  leading erp
  field nummer "Materialnummer" { key }
  field sparte "Sparte" { type code }
}
transactionData auftrag "Auftrag" {
  origin erp
  field nummer "Auftragsnummer" { key }
  field datum "Auftragsdatum" { type date }
  field kunde "Auftraggeber" { references kunde }
  field warenempfaenger "Warenempfänger" { references kunde }
  field art "Auftragsart" {
    type code
    value "A"
    value "B"
  }
  field eilig "Eilauftrag" { type boolean }
}
transactionData auftragsposition "Auftragsposition" {
  partOf auftrag
  field position "Position" { key }
  field material "Material" { references material }
  field menge "Menge" { type quantity }
  field wert "Wert" { type amount }
}
transactionData bestand "Bestand" {
  origin erp
  snapshot periodic
  field stichtag "Stichtag" {
    key
    type date
  }
  field material "Material" {
    key
    references material
  }
  field menge "Menge" { type quantity }
}
transactionData lieferung "Lieferung" {
  origin erp
  field werk "Werk" { key }
  field nummer "Lieferungsnummer" { key }
  field datum "Lieferdatum" { type date }
}
transactionData lieferposition "Lieferposition" {
  partOf lieferung
  field position "Position" { key }
  field menge "Menge" { type quantity }
}
`,
  ],
  [
    "departments/controlling/controlling.c4v",
    `department controlling "Controlling" {
  measure umsatz "Umsatz" {
    description "Auftragswert."
    unit "EUR"
    from auftragsposition.wert
    aggregation sum
    time auftrag.datum
    where auftrag.art in "A"
    where auftrag.eilig in true
    where auftrag.kunde -> branche not in "X'Y{{"
  }
  measure auftraege "Aufträge" {
    from auftrag
    aggregation count
    time auftrag.datum
  }
  measure positionen "Positionen" {
    from auftragsposition
    aggregation count
    time auftrag.datum
  }
  measure positionen_eilig "Positionen" {
    from auftragsposition
    aggregation count
    time auftrag.datum
    where auftrag.eilig in true
  }
  measure kunden "Kunden" {
    from kunde
    aggregation distinct
    time auftrag.datum
  }
  measure empfaenger "Warenempfänger" {
    from kunde
    aggregation distinct
    time auftrag.datum
    by auftrag.warenempfaenger
  }
  measure bestandsmenge "Bestandsmenge" {
    from bestand.menge
    aggregation sum
    overTime last
    time bestand.stichtag
  }
  measure bestandsmittel "Mittlerer Bestand" {
    from bestand.menge
    aggregation sum
    overTime average
    time bestand.stichtag
  }
  measure materialien "Materialien" {
    from material
    aggregation count
  }
  measure lieferungen "Lieferungen" {
    from lieferung
    aggregation count
    time lieferung.datum
  }
  measure liefermenge "Liefermenge" {
    from lieferposition.menge
    aggregation sum
    time lieferung.datum
  }
  measure ohne_zeit "Ohne Zeit" {
    from auftragsposition.wert
    aggregation sum
  }
  measure nach_land "Nach Land" {
    from auftragsposition.wert
    aggregation sum
    time auftrag.datum
    where auftrag.kunde -> land in "DE"
  }
  measure menge "Menge" {
    from auftragsposition.menge
    aggregation sum
    time auftrag.datum
  }
  measure wert_je_position "Wert je Position" {
    formula umsatz / positionen
  }
  measure wert_je_position_a "Wert je Position der Art A" {
    formula umsatz / positionen
    where auftrag.art in "A"
  }
  measure bestand_je_auftrag "Bestand je Auftrag" {
    formula bestandsmittel / auftraege
  }
  measure ohne_daten "Ohne Daten" {}
  measure Gross "Groß" {
    from auftragsposition.wert
    aggregation sum
    time auftrag.datum
  }
}
`,
  ],
  [
    "catalog/schemas/schemas.c4v",
    `schema erp_app "app" {
  system erp
  landing "DWH" "raw_erp"
  table auftrag "AUFTRAG" {
    holds auftrag
    column nummer "NR" { key  maps auftrag.nummer }
  }
}

schema mart "mart" {
  system dwh.db
  table fakt_position "FACT_POSITION" {
    dbt "fct_position"
    holds auftragsposition
    loadsFrom erp_app.auftrag
    column auftrag "ORDER_NO" { key  maps auftrag.nummer }
    column position "LINE_NO" { key  maps auftragsposition.position }
    column datum "ORDER_DATE" { datatype "DATE"  maps auftrag.datum }
    column kunde_key "CUSTOMER_KEY" { references mart.dim_kunde.kunde_key  maps auftrag.kunde }
    column empfaenger "RECIPIENT_NO" { maps auftrag.warenempfaenger }
    column material "MATERIAL_NO" { maps auftragsposition.material }
    column art "ORDER_TYPE" { maps auftrag.art }
    column eilig "RUSH" { datatype "BOOLEAN"  maps auftrag.eilig }
    column wert "AMOUNT" { datatype "NUMERIC(15,2)"  maps auftragsposition.wert }
  }
  table fakt_position_archiv "FACT_POSITION_ARCHIVE" {
    dbt "fct_position_archiv"
    holds auftragsposition
    column auftrag "ORDER_NO" { key  maps auftrag.nummer }
    column position "LINE_NO" { key  maps auftragsposition.position }
    column datum "ORDER_DATE" { datatype "DATE"  maps auftrag.datum }
    column wert "AMOUNT" { datatype "NUMERIC(15,2)"  maps auftragsposition.wert }
  }
  table dim_kunde "dim_customer" {
    dbt "dim_kunde"
    holds kunde
    loadsFrom erp_app.auftrag
    column kunde_key "customer_key" { key  surrogate }
    column nummer "customer_no" { maps kunde.nummer }
    column branche "industry" { maps kunde.branche }
    column gueltig_ab "valid_from" { datatype "DATE"  history from }
    column gueltig_bis "valid_to" { datatype "DATE"  history to }
  }
  table dim_material "dim_material" {
    dbt "dim_material"
    holds material
    column nummer "material_no" { key  maps material.nummer }
    column sparte "division" { maps material.sparte }
  }
  table fakt_bestand "fact_stock" {
    dbt "fct_bestand"
    holds bestand
    column stichtag "stock_date" { key  datatype "DATE"  maps bestand.stichtag }
    column material "material_no" { key  maps bestand.material }
    column menge "quantity" { maps bestand.menge }
  }
  table fakt_lieferposition "fact_delivery_line" {
    dbt "fct_lieferposition"
    holds lieferposition
    column werk "plant" { key  maps lieferung.werk }
    column nummer "delivery_no" { key  maps lieferung.nummer }
    column position "line_no" { key  maps lieferposition.position }
    column datum "delivery_date" { datatype "INT"  maps lieferung.datum }
    column menge "quantity" { maps lieferposition.menge }
  }
}
`,
  ],
]);

let fixture: CompanyModel;
let golden: CompanyModel;
let demo: CompanyModel;

beforeAll(async () => {
  fixture = (await compile(FIXTURE)).model;
  golden = (await compiledExample()).model;
  demo = (await compile(readDemoCompany())).model;
});

const metricsOf = (exported: Exported) =>
  new Map((exported.metrics ?? []).map((metric) => [metric.name, metric]));

describe("MetricFlow: the demo company's reporting platform", () => {
  test("Nettoumsatz exports with its INVOICE_TYPE filter and INVOICE_DATE time dimension", () => {
    const exported = read(exportDbt(demo, { system: "element:bi", locale: "de" }));
    const sales = exported.semantic_models?.find((model) => model.name === "c4v_fct_sales");
    expect(sales?.model).toBe("ref('fct_sales')");
    expect(sales?.primary_entity).toBe("rechnungsposition");
    const nettoumsatz = metricsOf(exported).get("nettoumsatz");
    expect(nettoumsatz).toMatchObject({
      label: "Nettoumsatz",
      type: "simple",
      type_params: { measure: "nettoumsatz" },
      filter: [
        "({{ Dimension('rechnungsposition__art') }} IS NULL OR {{ Dimension('rechnungsposition__art') }} NOT IN ('IC'))",
      ],
    });
    const measure = sales?.measures?.find((entry) => entry.name === "nettoumsatz");
    expect(measure).toEqual({
      name: "nettoumsatz",
      agg: "sum",
      expr: "NET_AMOUNT",
      agg_time_dimension: "datum",
    });
    const dimension = (name: string) => sales?.dimensions?.find((entry) => entry.name === name);
    expect(dimension("datum")).toEqual({
      name: "datum",
      type: "time",
      expr: "INVOICE_DATE",
      type_params: { time_granularity: "day" },
    });
    expect(dimension("art")).toEqual({ name: "art", type: "categorical", expr: "INVOICE_TYPE" });
    // The customer through its surrogate, the material by its historized business key, the
    // legal entity by its code: one dimension model per dimension table × role.
    expect(sales?.entities).toEqual([
      { name: "rechnungsempfaenger", type: "foreign", expr: "CUSTOMER_KEY" },
      { name: "material", type: "foreign", expr: "MATERIAL_NO" },
      { name: "gesellschaft", type: "foreign", expr: "COMPANY_CODE" },
    ]);
    expect(
      exported.semantic_models?.map((model) => [
        model.name,
        model.primary_entity ?? null,
        model.entities?.find((entity) => entity.type !== "foreign")?.type ?? null,
      ]),
    ).toEqual([
      ["c4v_fct_orders", "kundenauftragsposition", null],
      ["c4v_fct_stock", "lagerbestand", null],
      ["c4v_fct_purchase_orders", "bestellposition", null],
      ["c4v_fct_deliveries", "lieferscheinposition", null],
      ["c4v_fct_open_items", "offene_posten", null],
      // A single key column: the confirmation number is the fact's primary entity.
      ["c4v_fct_confirmations", null, "primary"],
      ["c4v_fct_sales", "rechnungsposition", null],
      ["c4v_dim_company_gesellschaft", null, "primary"],
      ["c4v_dim_customer_auftraggeber", null, "primary"],
      ["c4v_dim_customer_kunde", null, "primary"],
      ["c4v_dim_customer_rechnungsempfaenger", null, "primary"],
      ["c4v_dim_material_material", "material", "natural"],
      ["c4v_dim_plant_werk", null, "primary"],
      ["c4v_dim_supplier_lieferant", null, "primary"],
    ]);
    const material = exported.semantic_models?.find(
      (model) => model.name === "c4v_dim_material_material",
    );
    expect(
      material?.dimensions
        ?.filter((entry) => entry.type_params?.validity_params !== undefined)
        .map((entry) => [entry.expr, entry.type_params?.validity_params]),
    ).toEqual([
      ["VALID_FROM", { is_start: true }],
      ["VALID_TO", { is_end: true }],
    ]);
  });

  test("the skip list names each skipped KPI with its reason; the rest are metrics", () => {
    const text = exportDbt(demo, { system: "element:bi", locale: "en" });
    const noTable = "no fact table of the target system with a dbt name holds its data";
    // A distinct count over the purchase order header has no fact table of its own, Lieferverzug's
    // goods receipts stay in the ERP, and Kundenzufriedenheit has no data.
    expect(skipList(text)).toEqual([
      ["measure:aktive_lieferanten", noTable],
      [
        "measure:kundenzufriedenheit",
        "not linked to data, without aggregation, or a window without a time field",
      ],
      ["measure:lieferverzug", noTable],
    ]);
    const exported = read(text);
    expect([...metricsOf(exported).keys()]).toEqual([
      "auftragseingang",
      "ausschussmenge",
      "ausschussquote",
      "bestandsreichweite",
      "bestandswert",
      "bestellvolumen",
      "deckungsbeitrag",
      "dso",
      "gutmenge",
      "herstellkosten",
      "lieferpositionen",
      "liefertreue",
      "nettoumsatz",
      "offene_forderungen",
      "termingerechte_positionen",
      "umsatz",
    ]);
    // Every KPI is either a metric or in the skip list, never both.
    const keys = Object.values(demo.elements).filter((element) => element.kind === "measure");
    expect(skipList(text).length + metricsOf(exported).size).toBe(keys.length);
    expect(text).toContain(
      "# Time spine: MetricFlow needs one; the date dimension's dbt model dim_date is its candidate.",
    );
  });

  test("the resolution and parity tests pass on the demo company and the golden example", () => {
    for (const [model, system] of [
      [demo, "element:bi"],
      [golden, "element:erp"],
    ] as const) {
      const exported = read(exportDbt(model, { system, locale: "de" }));
      expect(exported.metrics?.length).toBeGreaterThan(0);
      expect(unresolved(exported)).toEqual([]);
      expect(parityProblems(model, exported)).toEqual([]);
    }
  });

  test("the golden example: Nettoumsatz filtered through the customer dimension", () => {
    const exported = read(exportDbt(golden, { system: "element:erp", locale: "en" }));
    expect(metricsOf(exported).get("nettoumsatz")?.filter).toEqual([
      "({{ Dimension('kunde__branche') }} IS NULL OR {{ Dimension('kunde__branche') }} NOT IN ('SO'))",
    ]);
    expect(exported.semantic_models?.map((model) => model.name)).toEqual([
      "c4v_fct_umsatz",
      "c4v_dim_kunde_kunde",
    ]);
  });
});

describe("MetricFlow: one case per rule", () => {
  let text: string;
  let exported: Exported;

  beforeAll(() => {
    text = exportDbt(fixture, { system: "element:dwh", locale: "en" });
    exported = read(text);
  });

  const model = (name: string) =>
    exported.semantic_models?.find((entry) => entry.name === name) as SemanticModelEntry;
  const measure = (name: string) =>
    exported.semantic_models
      ?.flatMap((entry) => entry.measures ?? [])
      .find((entry) => entry.name === name);

  test("every skipped KPI is listed with its reason, never exported", () => {
    expect(skipList(text)).toEqual([
      ["measure:Gross", "its id is no MetricFlow name"],
      ["measure:bestand_je_auftrag", "an operand of its formula has no metric"],
      ["measure:bestandsmittel", "overTime average has no MetricFlow form"],
      [
        "measure:kunden",
        "distinct over master data the fact reaches through several roles, and no by names one",
      ],
      ["measure:liefermenge", "its time field has no date-typed column in the fact table"],
      [
        "measure:lieferungen",
        "the counted records' key column is missing or their key is composite",
      ],
      ["measure:materialien", "no fact table of the target system with a dbt name holds its data"],
      ["measure:menge", "the fact table has no column for the aggregated field"],
      [
        "measure:nach_land",
        "a where path has no column in the fact table or an exported dimension model",
      ],
      [
        "measure:ohne_daten",
        "not linked to data, without aggregation, or a window without a time field",
      ],
      ["measure:ohne_zeit", "no time field: MetricFlow needs a time dimension for every measure"],
      [
        "measure:wert_je_position_a",
        "a formula with where: its derived metric would lose the filter",
      ],
    ]);
    const skipped = new Set(skipList(text).map(([key]) => key.slice("measure:".length)));
    for (const name of metricsOf(exported).keys()) expect(skipped.has(name)).toBe(false);
    expect(unresolved(exported)).toEqual([]);
    expect(parityProblems(fixture, exported)).toEqual([]);
  });

  test("the resolution and parity tests catch what does not resolve or differs", () => {
    const umsatz = metricsOf(exported).get("umsatz") as MetricEntry;
    const broken: Exported = {
      semantic_models: exported.semantic_models?.map((entry) => ({
        ...entry,
        measures: entry.measures?.map((m) =>
          m.name === "positionen" ? { ...m, agg: "count", agg_time_dimension: "stichtag" } : m,
        ),
      })),
      metrics: (exported.metrics ?? []).map((metric) =>
        metric === umsatz
          ? { ...metric, filter: ["{{ Dimension('kunde__land') }} IN ('DE')"] }
          : metric,
      ),
    };
    expect(unresolved(broken)).toEqual([
      "positionen: time stichtag",
      "umsatz: Dimension('kunde__land')",
    ]);
    expect(parityProblems(fixture, broken)).toEqual(
      expect.arrayContaining(["umsatz filters: 1 ≠ 3", 'positionen agg: "count" ≠ "sum"']),
    );
    // A filter of the right count but another code, operator or column is no parity either.
    const filters = umsatz.filter ?? [];
    for (const [change, expected] of [
      [(f: string) => f.replace("('A')", "('B')").replace("('RE', 'IC')", "('RE')"), "values"],
      [(f: string) => f.replace(" IN (", " NOT IN ("), "operator"],
      [(f: string) => f.replace("__art", "__branche"), "column"],
    ] as const) {
      const changed = filters.map((f, i) => (i === 0 ? change(f) : f));
      const copy: Exported = {
        ...exported,
        metrics: (exported.metrics ?? []).map((metric) =>
          metric === umsatz ? { ...metric, filter: changed } : metric,
        ),
      };
      expect(
        parityProblems(fixture, copy).some((problem) => problem.includes(`filter 0 ${expected}`)),
        `${expected}: ${filters[0]}`,
      ).toBe(true);
    }
  });

  test("a second dbt table of a fact gets no semantic model; its KPIs stand on the first", () => {
    const names = (exported.semantic_models ?? []).map((entry) => entry.model);
    expect(names).toContain("ref('fct_position')");
    expect(names).not.toContain("ref('fct_position_archiv')");
    expect(text).not.toContain("fct_position_archiv");
    expect(measure("positionen")).toBeDefined();
    expect(model("c4v_fct_position")?.measures?.map((entry) => entry.name)).toContain("positionen");
  });

  test("record counts sum 1, an ancestor's count counts its key, a role's key for master data", () => {
    expect(measure("positionen")).toEqual({
      name: "positionen",
      agg: "sum",
      expr: 1,
      agg_time_dimension: "datum",
    });
    expect(measure("auftraege")).toMatchObject({ agg: "count_distinct", expr: '"ORDER_NO"' });
    expect(measure("empfaenger")).toMatchObject({ agg: "count_distinct", expr: '"RECIPIENT_NO"' });
    // A snapshot keeps its value at the period's end.
    expect(measure("bestandsmenge")).toEqual({
      name: "bestandsmenge",
      agg: "sum",
      expr: "quantity",
      agg_time_dimension: "stichtag",
      non_additive_dimension: { name: "stichtag", window_choice: "max" },
    });
  });

  test("filters: SQL-quoted codes with escaped Jinja, the dialect's flags, NULL-safe `not in`", () => {
    expect(metricsOf(exported).get("umsatz")?.filter).toEqual([
      "{{ Dimension('auftragsposition__art') }} IN ('A')",
      "{{ Dimension('auftragsposition__eilig') }} IN (TRUE)",
      "({{ Dimension('kunde__branche') }} IS NULL OR {{ Dimension('kunde__branche') }} NOT IN ('X''Y{{ '{{' }}'))",
    ]);
    // dbt renders the literal back to the code: `{{` is written as an expression of itself.
    expect(text).toContain("NOT IN ('X''Y{{ '{{' }}'))");
  });

  test("a surrogate and a historized business key of one table: two dimension models", () => {
    expect(model("c4v_fct_position").entities).toEqual([
      { name: "kunde", type: "foreign", expr: '"CUSTOMER_KEY"' },
      { name: "warenempfaenger", type: "foreign", expr: '"RECIPIENT_NO"' },
      { name: "material", type: "foreign", expr: '"MATERIAL_NO"' },
    ]);
    expect(model("c4v_dim_kunde_kunde").entities).toEqual([
      { name: "kunde", type: "primary", expr: "customer_key" },
    ]);
    expect(model("c4v_dim_kunde_kunde").dimensions?.map((d) => d.name)).toEqual([
      "branche",
      "nummer",
    ]);
    expect(model("c4v_dim_kunde_warenempfaenger")).toMatchObject({
      primary_entity: "warenempfaenger",
      entities: [{ name: "warenempfaenger", type: "natural", expr: "customer_no" }],
    });
    expect(
      model("c4v_dim_kunde_warenempfaenger").dimensions?.map((d) => [
        d.name,
        d.type,
        d.type_params?.validity_params ?? null,
      ]),
    ).toEqual([
      ["gueltig_ab", "time", { is_start: true }],
      ["gueltig_bis", "time", { is_end: true }],
      ["branche", "categorical", null],
    ]);
    expect(model("c4v_dim_material_material").entities).toEqual([
      { name: "material", type: "primary", expr: "material_no" },
    ]);
    // A composite grain: the fact's entity at model level.
    expect(model("c4v_fct_position").primary_entity).toBe("auftragsposition");
  });

  test("derived metrics, unique labels, the metric prefix", () => {
    expect(metricsOf(exported).get("wert_je_position")).toMatchObject({
      type: "derived",
      type_params: {
        expr: "umsatz / positionen",
        metrics: [{ name: "umsatz" }, { name: "positionen" }],
      },
    });
    expect(metricsOf(exported).get("positionen_eilig")?.label).toBe(
      "Positionen (positionen_eilig)",
    );
    const prefixed = read(
      exportDbt(fixture, { system: "element:dwh", locale: "en", metricPrefix: "c4v_" }),
    );
    expect(metricsOf(prefixed).get("c4v_wert_je_position")?.type_params).toEqual({
      expr: "c4v_umsatz / c4v_positionen",
      metrics: [{ name: "c4v_umsatz" }, { name: "c4v_positionen" }],
    });
    expect(metricsOf(prefixed).get("c4v_umsatz")?.type_params).toEqual({ measure: "c4v_umsatz" });
    expect(parityProblems(fixture, prefixed, "c4v_")).toEqual([]);
    expect(() =>
      exportDbt(fixture, { system: "element:dwh", locale: "en", metricPrefix: "1x" }),
    ).toThrow(RangeError);
  });

  test("the same model gives the same bytes; de and en differ in comments and descriptions", () => {
    expect(exportDbt(fixture, { system: "element:dwh", locale: "en" })).toBe(text);
    const de = exportDbt(fixture, { system: "element:dwh", locale: "de" });
    const body = (value: string) =>
      value
        .slice(value.indexOf("\nversion: 2\n"))
        .split("\n")
        .filter((line) => !line.trimStart().startsWith("description: "))
        .join("\n");
    expect(body(de)).toBe(body(text));
  });
});
