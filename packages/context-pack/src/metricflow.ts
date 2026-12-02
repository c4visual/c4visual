/**
 * The MetricFlow part of the dbt export ("Exports and AI" → MetricFlow; ADR-0042 §12,
 * ADR-0040 §8 and its update of 2026-11-29): the `semantic_models:` of the target
 * system's dbt models and the `metrics:` of the company's measures, read from the model's one
 * projection (`metricFlowShape`). A measure that cannot be exported right is skipped with its
 * reason, which the file's header lists; it is never exported wrong.
 *
 * - **A fact model** per fact table with a dbt name (`<prefix><dbt>`): the fact's entity from the
 *   grain (one key column: a `primary` entity; a composite grain: `primary_entity` at model
 *   level), one `foreign` entity per role whose join reaches an emitted dimension model in one
 *   step on one column, time dimensions from the date columns, categorical dimensions from the
 *   code columns, the measures placed on it.
 * - **A dimension model** per dimension table with a dbt name × role a fact reaches
 *   (`<prefix><dbt>_<role>`: MetricFlow refuses `__` in a name; its entity the role): through a surrogate (`references`) or on a
 *   business key without history `primary`; a business key with `history from`/`to` `natural`
 *   with the validity dimensions; a business key with only `history current` none (MetricFlow has
 *   no form for it).
 * - Names: an entity is the role's field id (the fact's own the fact id), a dimension the column
 *   id, a measure and its metric the measure id after `metricPrefix`. A name MetricFlow refuses
 *   (not `[a-z][a-z0-9_]*[a-z0-9]`, or with `__`) or one used with another meaning is left out.
 *
 * Pure: the same model, target and prefixes give the same entries (invariant 2).
 */

import {
  ancestorsOf,
  type CompanyModel,
  canonicalMapping,
  compareElementKeys,
  type DataKey,
  type DataPath,
  type FieldKey,
  formulaText,
  isDateDatatype,
  type JoinPath,
  joinPaths,
  type LandscapeKey,
  type Measure,
  type MeasureFilter,
  type MeasureKey,
  type MetricFlowMetric,
  type MetricFlowPlacement,
  metricFlowShape,
  type PhysicalColumn,
  type PhysicalTable,
  quoteIdentifier,
  type SchemaKey,
  type SemanticFact,
  type SqlDialect,
  schemaDialect,
  semanticModel,
  tableColumns,
  tableRole,
  trueLiteral,
} from "@c4visual/model";
import {
  sqlLiteral,
  templateName,
  type YamlEntry,
  type YamlMapping,
  type YamlTemplate,
  type YamlValue,
  yamlMap,
  yamlPlain,
  yamlTemplate,
  yamlTemplateConcat,
} from "./yaml";

/** Why a measure has no metric in the export (the header's skip list, ADR-0042 §12). */
export type MetricFlowSkipReason =
  /** Not linked to data, `from` without `aggregation`, or a window without a time field. */
  | "noForm"
  /** `overTime average`: MetricFlow has no form for it (ADR-0040 §8, update 2026-11-29). */
  | "overTimeAverage"
  /** No fact table of the target with a dbt name holds its data. */
  | "noFactTable"
  /** The fact table has no column for the aggregated field. */
  | "field"
  /** A `distinct` over master data the fact reaches through several roles, and no `by` names one. */
  | "distinctRoles"
  /** The count of an ancestor whose key column is missing or whose key is composite. */
  | "ancestorKey"
  /** No `time`: MetricFlow needs a time dimension for every measure. */
  | "noTime"
  /** A `time` path without a date-typed column on the fact table. */
  | "time"
  /** A `where` path without a column on the fact or an emitted dimension model. */
  | "where"
  /** A formula with `where`: its derived metric would lose the filter. */
  | "formulaWhere"
  /** Its id is no MetricFlow name (`[a-z][a-z0-9_]*[a-z0-9]`, no `__`). */
  | "name"
  /** A `formula` operand without a metric in the export. */
  | "operand";

/** A measure the export skips, with its reason. */
export interface MetricFlowSkip {
  readonly measure: MeasureKey;
  readonly reason: MetricFlowSkipReason;
}

/** The MetricFlow entries of one export. */
export interface MetricFlowEntries {
  readonly semanticModels: readonly YamlMapping[];
  readonly metrics: readonly YamlMapping[];
  /** By measure key. */
  readonly skipped: readonly MetricFlowSkip[];
  /** The dbt name of the target's date dimension (`kind date`), the time spine's candidate. */
  readonly timeSpine?: string;
}

/** What the entries are built from. */
export interface MetricFlowInput {
  readonly model: CompanyModel;
  readonly target: LandscapeKey;
  /** The prefix of semantic model names (`prefix`, default `c4v_`). */
  readonly prefix: string;
  /** The prefix of metric and measure names (`metricPrefix`, default empty). */
  readonly metricPrefix: string;
  /** The target's dbt models: table key → dbt name. */
  readonly models: ReadonlyMap<SchemaKey, string>;
  /** A table's description, as the export writes it for a source table. */
  readonly describe: (table: PhysicalTable) => string | undefined;
}

/** A name MetricFlow accepts for a semantic model, an entity, a dimension, a measure, a metric. */
const METRICFLOW_NAME = /^[a-z][a-z0-9_]*[a-z0-9]$/;

/** The dimension names MetricFlow reserves. */
const RESERVED = new Set(["metric_time"]);

function validName(name: string): boolean {
  return METRICFLOW_NAME.test(name) && !name.includes("__") && !RESERVED.has(name);
}

/** What a name stands for across the file: the same name never means two things. */
type Meaning = string;

/** A column of a semantic model and the name it has there. */
interface Element {
  readonly name: string;
  readonly column: PhysicalColumn;
}

/** A role of a fact table that has a foreign entity and a dimension model. */
interface RoleEntity {
  readonly name: string;
  readonly role: DataPath;
  /** The fact table's column the entity reads. */
  readonly column: PhysicalColumn;
  readonly model: DimensionModel;
}

/** A dimension model: one dimension table × role. */
interface DimensionModel {
  readonly name: string;
  readonly table: PhysicalTable;
  readonly dbt: string;
  readonly entity: string;
  readonly entityType: "primary" | "natural";
  readonly key: PhysicalColumn;
  readonly dialect: SqlDialect | undefined;
  readonly categorical: readonly Element[];
  readonly times: readonly Element[];
  /** A natural entity's validity columns. */
  readonly validity?: { readonly from: Element; readonly to: Element };
}

/** A fact model. */
interface FactModel {
  readonly name: string;
  readonly table: PhysicalTable;
  readonly dbt: string;
  readonly fact: SemanticFact;
  readonly entity: string;
  /** The one key column, or none for a composite grain (`primary_entity`). */
  readonly key?: PhysicalColumn;
  readonly dialect: SqlDialect | undefined;
  readonly roles: readonly RoleEntity[];
  readonly categorical: readonly Element[];
  readonly times: readonly Element[];
  readonly measures: PlacedMeasure[];
}

/** A simple metric's measure on a fact model. */
interface PlacedMeasure {
  readonly measure: Measure;
  readonly name: string;
  readonly shape: MetricFlowMetric;
  /** `1`, or the aggregated column's SQL text. */
  readonly expr: number | string;
  readonly time: string;
  readonly filters: readonly YamlTemplate[];
}

/** The names already given, each with what it means (`entity <dimension>`, `time`, …). */
class Names {
  private readonly meanings = new Map<string, Meaning>();

  /**
   * Gives `name` the meaning; `false` when it is no MetricFlow name or means something else.
   */
  claim(name: string, meaning: Meaning): boolean {
    if (!validName(name)) return false;
    const taken = this.meanings.get(name);
    if (taken !== undefined && taken !== meaning) return false;
    this.meanings.set(name, meaning);
    return true;
  }
}

/** The MetricFlow entries of the target system's dbt models (ADR-0042 §12). */
export function metricFlowEntries(input: MetricFlowInput): MetricFlowEntries {
  const { model } = input;
  const semantic = semanticModel(model);
  const names = new Names();
  const measures = [...Object.values(model.elements)]
    .filter((element): element is Measure => element.kind === "measure")
    .sort((a, b) => compareElementKeys(a.key, b.key));
  // Measure names first: a dimension or an entity never takes one.
  for (const measure of measures) names.claim(metricName(input, measure), "measure");
  const tables = [...input.models.keys()]
    .map((key) => model.elements[key])
    .filter((table): table is PhysicalTable => table?.kind === "table")
    .sort((a, b) => compareElementKeys(a.key, b.key));
  const factTables = tables.filter((table) => tableRole(model, table) === "fact");
  const dimensionTables = new Set(
    tables
      .filter((table) => tableRole(model, table) === "dimension" && table.tableKind !== "date")
      .map((table) => table.key),
  );
  const joins = new Map<string, JoinPath[]>();
  for (const path of joinPaths(model, { system: input.target }).joins) {
    if (path.layer !== "dwh") continue;
    const key = `${path.fact} ${path.factTable}`;
    const list = joins.get(key);
    if (list === undefined) joins.set(key, [path]);
    else list.push(path);
  }
  const dimensionModels = new Map<string, DimensionModel>();
  const facts: FactModel[] = [];
  for (const table of factTables) {
    const fact = factOf(model, semantic.facts, table);
    const dbt = input.models.get(table.key) as string;
    const name = `${input.prefix}${dbt}`;
    if (fact === undefined || !names.claim(name, `model ${table.key}`)) continue;
    const entity = idOf(fact.fact);
    // One model per fact: a second table of the same fact would make its dimensions ambiguous.
    if (!names.claim(entity, `entity ${fact.fact} ${table.key}`)) continue;
    const columns = sortedColumns(model, table);
    const keys = columns.filter((column) => column.keyColumn);
    const dialect = dialectOf(model, table);
    const roles: RoleEntity[] = [];
    const used = new Set<SchemaKey>();
    for (const path of joins.get(`${fact.fact} ${table.key}`) ?? []) {
      const role = roleEntity(input, names, dimensionModels, dimensionTables, path);
      if (role === undefined || roles.some((other) => other.name === role.name)) continue;
      roles.push(role);
      used.add(role.column.key);
    }
    const plain = columns.filter((column) => !used.has(column.key));
    facts.push({
      name,
      table,
      dbt,
      fact,
      entity,
      ...(keys.length === 1 ? { key: keys[0] as PhysicalColumn } : {}),
      dialect,
      roles,
      categorical: elements(model, names, plain, "categorical"),
      times: elements(model, names, plain, "time"),
      measures: [],
    });
  }
  const skipped = new Map<MeasureKey, MetricFlowSkipReason>();
  const exported = new Set<MeasureKey>();
  const formulas: Measure[] = [];
  for (const measure of measures) {
    const shape = metricFlowShape(measure);
    if (shape === undefined) {
      skipped.set(
        measure.key,
        measure.overTime === "average" && measure.formula === undefined
          ? "overTimeAverage"
          : "noForm",
      );
    } else if (!validName(metricName(input, measure))) {
      skipped.set(measure.key, "name");
    } else if (shape.type === "derived") {
      // A derived metric takes no filter of its own here: one with `where` would lose it.
      if (measure.where.length > 0) skipped.set(measure.key, "formulaWhere");
      else formulas.push(measure);
    } else {
      const placed = place(input, semantic.facts, facts, measure);
      if (typeof placed === "string") skipped.set(measure.key, placed);
      else exported.add(measure.key);
    }
  }
  // A formula needs a metric for every operand; one over another formula waits for it.
  for (let changed = true; changed; ) {
    changed = false;
    for (const measure of formulas) {
      if (exported.has(measure.key) || skipped.has(measure.key)) continue;
      const operands = metricFlowShape(measure)?.type_params?.metrics ?? [];
      const keys = operands.map((id) => `measure:${id}` as MeasureKey);
      if (keys.every((key) => exported.has(key))) {
        exported.add(measure.key);
        changed = true;
      } else if (keys.some((key) => skipped.has(key) || model.elements[key] === undefined)) {
        skipped.set(measure.key, "operand");
        changed = true;
      }
    }
  }
  for (const measure of formulas) {
    if (!exported.has(measure.key) && !skipped.has(measure.key)) {
      skipped.set(measure.key, "operand"); // an operand cycle (C4V-KPI-005)
    }
  }
  // MetricFlow wants every label once: a second KPI of the same name carries its id.
  const labels = new Set<string>();
  const metrics: YamlMapping[] = [];
  for (const measure of measures) {
    if (!exported.has(measure.key)) continue;
    const placed = facts.flatMap((fact) => fact.measures).find((p) => p.measure === measure);
    const label = labels.has(measure.name) ? `${measure.name} (${measure.id})` : measure.name;
    labels.add(label);
    metrics.push(metricEntry(input, measure, label, placed));
  }
  const used = [...dimensionModels.values()].filter((dimension) =>
    facts.some((fact) => fact.roles.some((role) => role.model === dimension)),
  );
  const semanticModels = [
    ...facts.map((fact) => factModelEntry(input, fact)),
    ...used
      .sort((a, b) => compareCodeUnits(a.name, b.name))
      .map((dimension) => dimensionModelEntry(input, dimension)),
  ];
  const spine = tables.find((table) => table.tableKind === "date");
  return {
    semanticModels,
    metrics,
    skipped: [...skipped]
      .map(([measure, reason]) => ({ measure, reason }))
      .sort((a, b) => compareElementKeys(a.measure, b.measure)),
    ...(spine === undefined || metrics.length === 0
      ? {}
      : { timeSpine: input.models.get(spine.key) as string }),
  };
}

// ---------------------------------------------------------------------------------------------
// Semantic models

/** The fact a fact table holds: its first held transaction data that is a fact, by key. */
function factOf(
  model: CompanyModel,
  facts: readonly SemanticFact[],
  table: PhysicalTable,
): SemanticFact | undefined {
  const held = [...table.holds].sort(compareElementKeys);
  for (const key of held) {
    if (model.elements[key]?.kind !== "transactionData") continue;
    const fact = facts.find((entry) => entry.fact === key);
    if (fact !== undefined) return fact;
  }
  return undefined;
}

/**
 * The foreign entity of a role path: a derivable join of one step on one column from the fact
 * table to a dimension table with a dbt name, the role one field long; its dimension model
 * (shared by every fact with the same role on the same table and key). `undefined` otherwise.
 */
function roleEntity(
  input: MetricFlowInput,
  names: Names,
  models: Map<string, DimensionModel>,
  dimensionTables: ReadonlySet<SchemaKey>,
  path: JoinPath,
): RoleEntity | undefined {
  const { model } = input;
  if (!path.derivable || path.target === "date" || path.role.length !== 1) return undefined;
  const [step, ...more] = path.steps;
  if (step === undefined || more.length > 0 || step.kind === "header") return undefined;
  const [pair, ...pairs] = step.pairs;
  if (pair === undefined || pairs.length > 0 || !dimensionTables.has(step.to)) return undefined;
  const column = model.elements[pair.from];
  const key = model.elements[pair.to];
  const table = model.elements[step.to];
  if (column?.kind !== "column" || key?.kind !== "column" || table?.kind !== "table") {
    return undefined;
  }
  const role = path.role[0] as FieldKey;
  const name = role.slice(role.lastIndexOf(".") + 1);
  const dimensionName = `${input.prefix}${input.models.get(table.key)}_${name}`;
  let dimension = models.get(dimensionName);
  if (dimension === undefined) {
    if (step.history?.kind === "current" && step.history.from === undefined) return undefined;
    const meaning = `entity ${path.target} ${table.key} ${key.key}`;
    if (!names.claim(name, meaning)) return undefined;
    if (!names.claim(dimensionName, `model ${table.key} ${name}`)) return undefined;
    const built = dimensionModel(input, names, table, dimensionName, name, key, step.history);
    if (built === undefined) return undefined;
    dimension = built;
    models.set(dimensionName, dimension);
  } else if (dimension.key.key !== key.key) {
    return undefined;
  }
  return { name, role: path.role, column, model: dimension };
}

function dimensionModel(
  input: MetricFlowInput,
  names: Names,
  table: PhysicalTable,
  name: string,
  entity: string,
  key: PhysicalColumn,
  history: JoinPath["steps"][number]["history"],
): DimensionModel | undefined {
  const { model } = input;
  const columns = sortedColumns(model, table).filter((column) => column.key !== key.key);
  const dialect = dialectOf(model, table);
  const base = {
    name,
    table,
    dbt: input.models.get(table.key) as string,
    entity,
    key,
    dialect,
    categorical: elements(model, names, columns, "categorical"),
    times: elements(model, names, columns, "time"),
  };
  if (history === undefined) return { ...base, entityType: "primary" };
  // A business key with a validity interval: a natural key and its validity dimensions.
  const from = columns.find((column) => column.key === history.from);
  const to = columns.find((column) => column.key === history.to);
  if (from === undefined || to === undefined) return undefined;
  if (!names.claim(from.id, "time") || !names.claim(to.id, "time")) return undefined;
  return {
    ...base,
    entityType: "natural",
    validity: { from: { name: from.id, column: from }, to: { name: to.id, column: to } },
  };
}

/**
 * The dimensions of `columns` (not `references`, no `history`, mapping a field): `time` for a
 * date-typed column of a date field, `categorical` for a code, flag, text or untyped field that
 * references nothing (the role columns are entities). Named by the column id.
 */
function elements(
  model: CompanyModel,
  names: Names,
  columns: readonly PhysicalColumn[],
  type: "time" | "categorical",
): Element[] {
  const found: Element[] = [];
  for (const column of columns) {
    if (column.references !== undefined || column.history !== undefined) continue;
    const field = mappedField(model, column);
    if (field === undefined) continue;
    const kind = dimensionType(column, field);
    if (kind !== type || !names.claim(column.id, type)) continue;
    found.push({ name: column.id, column });
  }
  return found;
}

/** The field a column stores (the end of its canonical `maps`), when it resolves. */
function mappedField(model: CompanyModel, column: PhysicalColumn) {
  if (column.maps === undefined) return undefined;
  const path = canonicalMapping(model, column.maps);
  const end = model.elements[path[path.length - 1] as FieldKey];
  return end?.kind === "field" ? end : undefined;
}

function dimensionType(
  column: PhysicalColumn,
  field: NonNullable<ReturnType<typeof mappedField>>,
): "time" | "categorical" | undefined {
  if (field.type === "date" || field.type === "datetime") {
    return isDated(column, field.type) ? "time" : undefined;
  }
  if (field.references !== undefined) return undefined;
  const type = field.type;
  return type === undefined || type === "code" || type === "boolean" || type === "text"
    ? "categorical"
    : undefined;
}

function isDated(column: PhysicalColumn, type: string | undefined): boolean {
  if (column.datatype !== undefined) return isDateDatatype(column.datatype);
  return type === "date" || type === "datetime";
}

function factModelEntry(input: MetricFlowInput, fact: FactModel): YamlMapping {
  const entities: YamlMapping[] = [];
  if (fact.key !== undefined) {
    entities.push(entityEntry(fact.entity, "primary", fact.key, fact.dialect));
  }
  for (const role of fact.roles) {
    entities.push(entityEntry(role.name, "foreign", role.column, fact.dialect));
  }
  const dimensions = [
    ...fact.times.map((element) => timeEntry(element, fact.dialect)),
    ...fact.categorical.map((element) => categoricalEntry(element, fact.dialect)),
  ];
  return yamlMap([
    ["name", fact.name],
    ["description", input.describe(fact.table)],
    ["model", `ref('${fact.dbt}')`],
    ["primary_entity", fact.key === undefined ? yamlPlain(fact.entity) : undefined],
    ["entities", entities.length === 0 ? undefined : entities],
    ["dimensions", dimensions.length === 0 ? undefined : dimensions],
    [
      "measures",
      fact.measures.length === 0 ? undefined : fact.measures.map((placed) => measureEntry(placed)),
    ],
    ["config", yamlMap([["meta", yamlMap([["c4v_key", fact.table.key]])]])],
  ]);
}

function dimensionModelEntry(input: MetricFlowInput, dimension: DimensionModel): YamlMapping {
  const dimensions: YamlMapping[] = [
    ...dimension.times.map((element) => timeEntry(element, dimension.dialect)),
    ...(dimension.validity === undefined
      ? []
      : [
          timeEntry(dimension.validity.from, dimension.dialect, "is_start"),
          timeEntry(dimension.validity.to, dimension.dialect, "is_end"),
        ]),
    ...dimension.categorical.map((element) => categoricalEntry(element, dimension.dialect)),
  ];
  return yamlMap([
    ["name", dimension.name],
    ["description", input.describe(dimension.table)],
    ["model", `ref('${dimension.dbt}')`],
    // MetricFlow asks a natural key's model for its primary entity at model level.
    [
      "primary_entity",
      dimension.entityType === "natural" ? yamlPlain(dimension.entity) : undefined,
    ],
    [
      "entities",
      [entityEntry(dimension.entity, dimension.entityType, dimension.key, dimension.dialect)],
    ],
    ["dimensions", dimensions.length === 0 ? undefined : dimensions],
    ["config", yamlMap([["meta", yamlMap([["c4v_key", dimension.table.key]])]])],
  ]);
}

function entityEntry(
  name: string,
  type: "primary" | "natural" | "foreign",
  column: PhysicalColumn,
  dialect: SqlDialect | undefined,
): YamlMapping {
  return yamlMap([
    ["name", yamlPlain(name)],
    ["type", yamlPlain(type)],
    ["expr", sqlName(column.name, dialect)],
  ]);
}

function timeEntry(
  element: Element,
  dialect: SqlDialect | undefined,
  validity?: "is_start" | "is_end",
): YamlMapping {
  return yamlMap([
    ["name", yamlPlain(element.name)],
    ["type", yamlPlain("time")],
    ["expr", sqlName(element.column.name, dialect)],
    [
      "type_params",
      yamlMap([
        ["time_granularity", yamlPlain("day")],
        ["validity_params", validity === undefined ? undefined : yamlMap([[validity, true]])],
      ]),
    ],
  ]);
}

function categoricalEntry(element: Element, dialect: SqlDialect | undefined): YamlMapping {
  return yamlMap([
    ["name", yamlPlain(element.name)],
    ["type", yamlPlain("categorical")],
    ["expr", sqlName(element.column.name, dialect)],
  ]);
}

function measureEntry(placed: PlacedMeasure): YamlMapping {
  const window = placed.shape.measure?.non_additive_dimension;
  return yamlMap([
    ["name", yamlPlain(placed.name)],
    ["agg", yamlPlain(placed.shape.measure?.agg as string)],
    ["expr", placed.expr],
    ["agg_time_dimension", yamlPlain(placed.time)],
    [
      "non_additive_dimension",
      window === undefined
        ? undefined
        : yamlMap([
            ["name", yamlPlain(placed.time)],
            ["window_choice", yamlPlain(window.window_choice)],
          ]),
    ],
  ]);
}

// ---------------------------------------------------------------------------------------------
// Measures

/** A candidate fact table of a simple measure, with the placement its projection takes. */
interface Candidate {
  readonly fact: FactModel;
  readonly placement: MetricFlowPlacement;
}

/**
 * Places a simple measure on the first fact model where its aggregated column, its time and its
 * filters resolve (by table key; the fact's own data first, then for a count the tables of its
 * lines), or says why it cannot be placed: the first candidate's reason.
 */
function place(
  input: MetricFlowInput,
  semantic: readonly SemanticFact[],
  facts: readonly FactModel[],
  measure: Measure,
): PlacedMeasure | MetricFlowSkipReason {
  const candidates = candidatesOf(input, semantic, facts, measure);
  if (typeof candidates === "string") return candidates;
  let first: MetricFlowSkipReason | undefined;
  for (const candidate of candidates) {
    const placed = resolve(input, candidate, measure);
    if (typeof placed !== "string") {
      candidate.fact.measures.push(placed);
      return placed;
    }
    first ??= placed;
  }
  return first ?? "noFactTable";
}

function candidatesOf(
  input: MetricFlowInput,
  semantic: readonly SemanticFact[],
  facts: readonly FactModel[],
  measure: Measure,
): Candidate[] | MetricFlowSkipReason {
  const { model } = input;
  const from = measure.from as string;
  const at = (fact: FactModel, role?: DataPath): Candidate => ({
    fact,
    placement: { model, fact: fact.fact.fact, ...(role === undefined ? {} : { role }) },
  });
  if (from.startsWith("field:")) {
    const parent = model.elements[from as FieldKey];
    const data = parent?.kind === "field" ? parent.parent : undefined;
    return facts.filter((fact) => fact.fact.fact === data).map((fact) => at(fact));
  }
  const data = from as DataKey;
  const element = model.elements[data];
  if (element?.kind === "transactionData") {
    const own = facts.filter((fact) => fact.fact.fact === data);
    const lines = facts.filter(
      (fact) => fact.fact.fact !== data && ancestorsOf(model, fact.fact.fact).includes(data),
    );
    return [...own, ...lines].map((fact) => at(fact));
  }
  if (element?.kind !== "masterData" || measure.aggregation !== "distinct") return [];
  // Distinct master data: the roles of the facts that reach it, narrowed by `by`.
  const by = new Set(measure.by.map((path) => path.join(" ")));
  const reaching: Candidate[] = [];
  const roles = new Set<string>();
  for (const fact of facts) {
    const entry = semantic.find((candidate) => candidate.fact === fact.fact.fact);
    for (const role of entry?.roles ?? []) {
      if (role.dimension !== data) continue;
      if (by.size > 0 && !by.has(role.path.join(" "))) continue;
      roles.add(role.path.join(" "));
      reaching.push(at(fact, role.path));
    }
  }
  if (roles.size > 1) return "distinctRoles";
  return reaching;
}

function resolve(
  input: MetricFlowInput,
  candidate: Candidate,
  measure: Measure,
): PlacedMeasure | MetricFlowSkipReason {
  const { model } = input;
  const { fact } = candidate;
  const shape = metricFlowShape(measure, candidate.placement);
  const counted =
    measure.aggregation === "count" || measure.aggregation === "distinct"
      ? !(measure.from as string).startsWith("field:")
      : false;
  if (shape?.measure === undefined) return counted ? "ancestorKey" : "noForm";
  const projected = shape.measure;
  let expr: number | string;
  if (projected.expr === "1") {
    expr = 1;
  } else {
    const path = pathOf(model, projected, candidate.placement, measure);
    const column = path === undefined ? undefined : plainColumn(model, fact.table, path);
    if (column === undefined) {
      return counted && candidate.placement.role === undefined ? "ancestorKey" : "field";
    }
    expr = sqlName(column.name, fact.dialect);
  }
  if (measure.time === undefined) return "noTime";
  const time = fact.times.find((element) => sameMapping(model, element.column, measure.time));
  if (time === undefined) return "time";
  const filters: YamlTemplate[] = [];
  for (const filter of measure.where) {
    const template = filterTemplate(model, fact, filter);
    if (template === undefined) return "where";
    filters.push(template);
  }
  return { measure, name: metricName(input, measure), shape, expr, time: time.name, filters };
}

/** The field path the projection aggregates (`expr`), as a `DataPath`. */
function pathOf(
  model: CompanyModel,
  projected: NonNullable<MetricFlowMetric["measure"]>,
  placement: MetricFlowPlacement,
  measure: Measure,
): DataPath | undefined {
  if (projected.expr === undefined) return undefined;
  if ((measure.from as string).startsWith("field:")) return [measure.from as FieldKey];
  if (placement.role !== undefined) return placement.role;
  // The key field of the counted records: `<object>.<field>`, the projection's text.
  const key = `field:${projected.expr}` as FieldKey;
  return model.elements[key]?.kind === "field" ? [key] : undefined;
}

/** The first non-`references` column of `table` that stores `path` (canonical `maps`). */
function plainColumn(
  model: CompanyModel,
  table: PhysicalTable,
  path: DataPath,
): PhysicalColumn | undefined {
  return sortedColumns(model, table).find(
    (column) => column.references === undefined && sameMapping(model, column, path),
  );
}

function sameMapping(
  model: CompanyModel,
  column: PhysicalColumn,
  path: DataPath | undefined,
): boolean {
  if (column.maps === undefined || path === undefined) return false;
  return canonicalMapping(model, column.maps).join(" ") === canonicalMapping(model, path).join(" ");
}

/**
 * A `where` filter as a MetricFlow filter: its path is a categorical dimension of the fact model
 * (`<fact>__<dimension>`) or of the dimension model its role reaches (`<role>__<dimension>`);
 * `in` an `IN` list, `not in` keeps the records without a value. `undefined` when it resolves to
 * no emitted dimension.
 */
function filterTemplate(
  model: CompanyModel,
  fact: FactModel,
  filter: MeasureFilter,
): YamlTemplate | undefined {
  let entity: string | undefined;
  let element: Element | undefined;
  let dialect: SqlDialect | undefined;
  element = fact.categorical.find((candidate) => sameMapping(model, candidate.column, filter.path));
  if (element !== undefined) {
    entity = fact.entity;
    dialect = fact.dialect;
  } else if (filter.path.length >= 2) {
    const prefix = filter.path.slice(0, -1).join(" ");
    const last = filter.path.slice(-1);
    for (const role of fact.roles) {
      if (role.role.join(" ") !== prefix) continue;
      element = role.model.categorical.find((candidate) =>
        sameMapping(model, candidate.column, last),
      );
      if (element !== undefined) {
        entity = role.name;
        dialect = role.model.dialect;
        break;
      }
    }
  }
  if (entity === undefined || element === undefined) return undefined;
  const field = mappedField(model, element.column);
  const dimension = templateName(`${entity}__${element.name}`);
  const list = literalList(filter.values, field?.type === "boolean", dialect);
  return filter.operator === "in"
    ? join([yamlTemplate`{{ Dimension('${dimension}') }} IN (`, list, yamlTemplate`)`])
    : join([
        yamlTemplate`({{ Dimension('${dimension}') }} IS NULL OR {{ Dimension('${dimension}') }} NOT IN (`,
        list,
        yamlTemplate`))`,
      ]);
}

/** The codes as the dialect's SQL literals; on a flag `true` and `false` its flag literals. */
function literalList(
  values: readonly string[],
  flag: boolean,
  dialect: SqlDialect | undefined,
): YamlTemplate {
  const numeric = trueLiteral(dialect ?? "tsql") === "1";
  const literals = values.map((value) => {
    if (flag && value === "true") return numeric ? yamlTemplate`1` : yamlTemplate`TRUE`;
    if (flag && value === "false") return numeric ? yamlTemplate`0` : yamlTemplate`FALSE`;
    return yamlTemplate`${sqlLiteral(value, dialect)}`;
  });
  const parts: YamlTemplate[] = [];
  literals.forEach((literal, index) => {
    if (index > 0) parts.push(yamlTemplate`, `);
    parts.push(literal);
  });
  return join(parts);
}

function join(parts: readonly YamlTemplate[]): YamlTemplate {
  return yamlTemplateConcat(parts);
}

// ---------------------------------------------------------------------------------------------
// Metrics

function metricEntry(
  input: MetricFlowInput,
  measure: Measure,
  label: string,
  placed: PlacedMeasure | undefined,
): YamlMapping {
  const shape = metricFlowShape(measure) as MetricFlowMetric;
  const name = metricName(input, measure);
  const typeParams: YamlEntry[] =
    shape.type === "derived" && measure.formula !== undefined
      ? [
          ["expr", formulaText(measure.formula, (key) => metricNameOf(input, key))],
          [
            "metrics",
            (shape.type_params?.metrics ?? []).map((id) =>
              yamlMap([["name", yamlPlain(`${input.metricPrefix}${id}`)]]),
            ),
          ],
        ]
      : [["measure", yamlPlain(name)]];
  const filters = placed?.filters ?? [];
  return yamlMap([
    ["name", yamlPlain(name)],
    ["label", label],
    ["description", measure.description],
    ["type", yamlPlain(shape.type)],
    ["type_params", yamlMap(typeParams)],
    ["filter", filters.length === 0 ? undefined : filters],
    ["config", yamlMap([["meta", metaOf(measure, shape)]])],
  ]);
}

/** The metric's `meta`: its key, then the projection's `meta` in its order. */
function metaOf(measure: Measure, shape: MetricFlowMetric): YamlMapping {
  const entries: YamlEntry[] = [["c4v_key", measure.key]];
  for (const [key, value] of Object.entries(shape.meta)) {
    entries.push([key, value as YamlValue]);
  }
  return yamlMap(entries);
}

function metricName(input: MetricFlowInput, measure: Measure): string {
  return `${input.metricPrefix}${measure.id}`;
}

function metricNameOf(input: MetricFlowInput, key: MeasureKey): string {
  return `${input.metricPrefix}${idOf(key)}`;
}

// ---------------------------------------------------------------------------------------------
// Helpers

function sortedColumns(model: CompanyModel, table: PhysicalTable): PhysicalColumn[] {
  return [...tableColumns(model, table)].sort((a, b) => compareElementKeys(a.key, b.key));
}

function dialectOf(model: CompanyModel, table: PhysicalTable): SqlDialect | undefined {
  const schema = model.elements[table.parent];
  return schema?.kind === "schema" ? schemaDialect(model, schema) : undefined;
}

/** `name` as SQL text in `dialect`: quoted when it needs it, an unknown dialect like SQL Server. */
function sqlName(name: string, dialect: SqlDialect | undefined): string {
  return quoteIdentifier(name, dialect ?? "tsql") ?? name;
}

function idOf(key: string): string {
  return key.slice(key.indexOf(":") + 1);
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
