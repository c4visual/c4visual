/**
 * The physical chunks of the context pack ("Exports and AI" → Context pack; ADR-0013
 * update 2026-11-29): one chunk per fact and system, so an AI writes correct SQL
 * against the documented source tables and the data warehouse. Per table that holds the fact in
 * that system: the qualified, dialect-quoted FROM, one LEFT JOIN line per role (the model's join
 * paths, `joinPaths`, with one alias per joined table), the columns with their business meaning,
 * the date columns per time role and per KPI over the fact its aggregate expression and WHERE
 * fragment, or "not derivable" in the dbt export's skip cases. Without a dialect (C4V-SRC-020)
 * the structured column pairs only, never SQL text.
 *
 * Plain, locale-independent data (`markdown` renders it), built from `packages/model`'s derived
 * model, every list in a stable order, bounded by the caps below. Never a record
 * (ADR-0040 §9): physical names, keys, declared codes and SQL text built from them.
 */

import {
  type Additivity,
  type CompanyModel,
  canonicalMapping,
  compareElementKeys,
  currencyOf,
  type DataKey,
  type DataPath,
  type FieldKey,
  type FieldType,
  type FilterOperator,
  fiscalYearStartOf,
  type HeaderJoin,
  type HistoryRole,
  isDateDatatype,
  type JoinBlock,
  type JoinPath,
  type JoinStep,
  type JoinStepKind,
  type JoinTarget,
  joinPaths,
  type LandscapeKey,
  type MeasureAggregation,
  type MeasureKey,
  type OverTimeAggregation,
  type PhysicalColumn,
  type PhysicalSchema,
  type PhysicalTable,
  quoteIdentifier,
  type SchemaKey,
  type SemanticFact,
  type SemanticModel,
  type SqlDialect,
  schemaDialect,
  type TableLineage,
  type TableRole,
  tableColumns,
  trueLiteral,
} from "@c4visual/model";
import type { ChunkContent } from "./data";
import { type ContextPackNames, namesOf } from "./names";
import { sqlStringLiteral } from "./sql";

// ---------------------------------------------------------------------------------------------
// Caps per chunk: a hostile workspace cannot make one chunk unbounded

/** The most tables of one fact in one system a chunk describes: DWH tables first, then by key. */
export const MAX_PHYSICAL_TABLES = 8;

/** The most JOIN lines (header joins and role paths) per table, in the join paths' order. */
export const MAX_PHYSICAL_JOINS = 32;

/** The most columns listed per table of a FROM, by key. */
export const MAX_PHYSICAL_COLUMNS = 64;

/** The most KPIs per table, by key. */
export const MAX_PHYSICAL_MEASURES = 32;

/** The prefix of a physical chunk's id: `physical:<fact key>@<system key>`. */
export const PHYSICAL_CHUNK_PREFIX = "physical:";

// ---------------------------------------------------------------------------------------------
// Types

/** A physical chunk: where one fact is stored in one system, and how to query it. */
export interface PhysicalData {
  readonly fact: DataKey;
  /** The tables' system (`tableSystem`: a container counts as its system). */
  readonly system: LandscapeKey;
  readonly grain?: string;
  readonly keyFields: readonly FieldKey[];
  /** `currency` of `c4visual.json`, as in the header. */
  readonly currency: string;
  /** The month the fiscal year starts in, 1 to 12, as in the header. */
  readonly fiscalYearStart: number;
  /** The fact's own caveats (`caveat`), in source order. */
  readonly caveats?: readonly string[];
  /** The fact's DWH tables in every system, by key: prefer them for analytics. */
  readonly dwh?: readonly SchemaKey[];
  /** The tables that hold the fact in the system: DWH tables first, then by key. */
  readonly tables: readonly PhysicalTableData[];
  /** More tables than `MAX_PHYSICAL_TABLES` hold the fact in the system. */
  readonly truncated?: true;
  readonly names: ContextPackNames;
}

/** One table that holds the fact, with its FROM, its joins, its columns and its KPIs. */
export interface PhysicalTableData {
  readonly table: SchemaKey;
  /** `fact` (a DWH table) or `source` (`tableRole`). */
  readonly role: TableRole;
  /** The dialect of its schema (`schemaDialect`); absent: no SQL text (C4V-SRC-020). */
  readonly dialect?: SqlDialect;
  /** Its dbt model (`dbt`). */
  readonly dbt?: string;
  /** The tables it loads from directly, by key. */
  readonly loadsFrom?: readonly SchemaKey[];
  /** The caveats of its schema, then its own, in source order. */
  readonly caveats?: readonly string[];
  /** The tables of the FROM: the table itself (`f`), then each joined table by its alias. */
  readonly from: readonly PhysicalAliasData[];
  /** The JOIN lines: the header joins, then one per role path, in the join paths' order. */
  readonly joins: readonly PhysicalJoinData[];
  /** Per date field of the fact and its headers (`timeRoles`): the column that holds it. */
  readonly timeColumns?: readonly PhysicalTimeData[];
  /** The KPIs over the fact, by key. */
  readonly measures?: readonly PhysicalMeasureData[];
  /** More joins, columns or KPIs than the caps allow were left out. */
  readonly truncated?: true;
}

/** A table of a FROM and its alias. */
export interface PhysicalAliasData {
  readonly alias: string;
  readonly table: SchemaKey;
  /** The physical names from the database to the table, as written (`["ERPDB","dbo","X"]`). */
  readonly physicalName: readonly string[];
  /** The qualified name in its schema's dialect (`quoteIdentifier` per part); absent without one. */
  readonly sql?: string;
  /** Its columns, by key: the first `MAX_PHYSICAL_COLUMNS` and those a join or KPI reads. */
  readonly columns: readonly PhysicalColumnData[];
  readonly truncated?: true;
}

/** A column with its business meaning. */
export interface PhysicalColumnData {
  readonly column: SchemaKey;
  /** The physical name as written. */
  readonly name: string;
  /** The name in the dialect (quoted only when needed); absent without a dialect. */
  readonly sql?: string;
  readonly datatype?: string;
  readonly key?: true;
  readonly surrogate?: true;
  readonly history?: HistoryRole;
  /** The key column it points to (`references`). */
  readonly references?: SchemaKey;
  /** On a `references` column: the role its key stands for (canonical `maps`). */
  readonly role?: DataPath;
  /** On any other column: the field path it stores (canonical `maps`). */
  readonly maps?: DataPath;
  /** The stored field's type, unit and code list (the end of `maps`). */
  readonly type?: FieldType;
  readonly unit?: string;
  readonly unitField?: FieldKey;
  readonly values?: readonly { readonly code: string; readonly label?: string }[];
  readonly description?: string;
  readonly caveats?: readonly string[];
}

/** One JOIN line: a header join or one role path. */
export interface PhysicalJoinData {
  readonly kind: "header" | "role";
  /** The header a header join reaches. */
  readonly header?: DataKey;
  /** The role path (`DimensionRole.path`; the date field for the date dimension). */
  readonly role?: DataPath;
  /** What a role path reaches: master data, an org dimension or `date`. */
  readonly target?: JoinTarget;
  /** The table the line ends at, when one is reached. */
  readonly table?: SchemaKey;
  /** The alias of `table` (derivable lines). */
  readonly alias?: string;
  /** A second or later path of the same role (another table holds the dimension too). */
  readonly alternative?: true;
  readonly derivable?: true;
  /** Why the line is not derivable (the join path's `blocked`). */
  readonly blocked?: JoinBlock;
  /** The key fields without a column pair, by key. */
  readonly missing?: readonly FieldKey[];
  /** The joins this line adds (a header step another line added is not repeated). */
  readonly steps?: readonly PhysicalStepData[];
}

/** One join of a line, with this FROM's aliases. */
export interface PhysicalStepData {
  readonly kind: JoinStepKind;
  readonly fromAlias: string;
  readonly to: SchemaKey;
  readonly alias: string;
  readonly pairs: readonly { readonly from: SchemaKey; readonly to: SchemaKey }[];
  readonly history?: {
    readonly kind: "validity" | "current";
    readonly factDate?: SchemaKey;
    readonly factAlias?: string;
    readonly from?: SchemaKey;
    readonly to?: SchemaKey;
    readonly current?: SchemaKey;
  };
  /** The `ON …` text: the join path's fragment with this FROM's aliases; absent without SQL text. */
  readonly on?: string;
}

/** A date field of the fact or a header and the column that holds it. */
export interface PhysicalTimeData {
  readonly role: DataPath;
  /** The date-typed, non-`references` column; absent: not derivable. */
  readonly column?: SchemaKey;
  readonly alias?: string;
}

/** Why a KPI's SQL is not derivable (the dbt export's skip cases and what precedes them). */
export type PhysicalMeasureBlock = "aggregation" | "field" | "time" | "where";

/** A KPI over the fact on one table. */
export interface PhysicalMeasureData {
  readonly measure: MeasureKey;
  readonly aggregation?: MeasureAggregation;
  readonly overTime?: OverTimeAggregation;
  readonly additivity?: Additivity;
  /** The column of the aggregated field (absent for a record count). */
  readonly column?: SchemaKey;
  readonly alias?: string;
  /** The aggregate expression (`SUM(f.NETTO)`); absent without SQL text or when not derivable. */
  readonly expression?: string;
  /** The measure's `time` and the date column that holds it. */
  readonly time?: {
    readonly path: DataPath;
    readonly column?: SchemaKey;
    readonly alias?: string;
  };
  readonly where?: readonly PhysicalFilterData[];
  readonly derivable?: true;
  readonly blocked?: PhysicalMeasureBlock;
}

/** A `where` filter of a KPI and the column it reads. */
export interface PhysicalFilterData {
  readonly path: DataPath;
  readonly operator: FilterOperator;
  readonly values: readonly string[];
  readonly column?: SchemaKey;
  readonly alias?: string;
  /** The WHERE fragment (NULL-safe for `not in`); absent without SQL text or a column. */
  readonly sql?: string;
}

// ---------------------------------------------------------------------------------------------
// The chunks

/** What the chunks are built from, once per pack. */
interface Context {
  readonly model: CompanyModel;
  readonly semantic: SemanticModel;
  readonly paths: ReadonlyMap<string, JoinPath[]>;
  readonly headers: ReadonlyMap<string, HeaderJoin[]>;
}

/** The id of the physical chunk of `fact` in `system`. */
export function physicalChunkId(fact: DataKey, system: LandscapeKey): string {
  return `${PHYSICAL_CHUNK_PREFIX}${fact}@${system}`;
}

/**
 * The physical chunks of `model`: per fact of the derived model (by key) and per system whose
 * tables hold it (by key). A table whose schema names no system that resolves is left out.
 */
export function physicalContents(model: CompanyModel, semantic: SemanticModel): ChunkContent[] {
  const holders = new Map<DataKey, TableLineage[]>();
  for (const read of semantic.physical.tables) {
    const table = model.elements[read.table];
    if (table?.kind !== "table" || read.system === undefined) continue;
    for (const key of new Set(table.holds)) {
      if (model.elements[key]?.kind === "transactionData") push(holders, key, read);
    }
  }
  if (holders.size === 0) return [];
  const joins = joinPaths(model);
  const paths = new Map<string, JoinPath[]>();
  for (const path of joins.joins) push(paths, `${path.fact} ${path.factTable}`, path);
  const headers = new Map<string, HeaderJoin[]>();
  for (const join of joins.headerJoins) push(headers, `${join.fact} ${join.factTable}`, join);
  const context: Context = { model, semantic, paths, headers };
  const chunks: ChunkContent[] = [];
  for (const fact of [...semantic.facts].sort((a, b) => compareElementKeys(a.fact, b.fact))) {
    const tables = holders.get(fact.fact);
    if (tables === undefined) continue;
    const dwh = tables
      .filter((read) => read.role !== "source")
      .map((read) => read.table)
      .sort(compareElementKeys);
    const systems = [...new Set(tables.map((read) => read.system as LandscapeKey))].sort(
      compareElementKeys,
    );
    for (const system of systems) {
      const data = physicalData(
        context,
        fact,
        system,
        tables.filter((read) => read.system === system),
        dwh,
      );
      const factName = model.elements[fact.fact]?.name ?? fact.fact;
      const systemName = model.elements[system]?.name ?? system;
      chunks.push({
        id: physicalChunkId(fact.fact, system),
        kind: "physical",
        title: `${factName} · ${systemName}`,
        data,
      });
    }
  }
  return chunks;
}

function physicalData(
  context: Context,
  fact: SemanticFact,
  system: LandscapeKey,
  reads: readonly TableLineage[],
  dwh: readonly SchemaKey[],
): PhysicalData {
  const { model } = context;
  const element = model.elements[fact.fact];
  const caveats = element?.kind === "transactionData" ? element.caveats : [];
  // DWH tables first (prefer them for analytics), then by key.
  const ordered = [...reads].sort(
    (a, b) =>
      Number(a.role === "source") - Number(b.role === "source") ||
      compareElementKeys(a.table, b.table),
  );
  const tables = ordered
    .slice(0, MAX_PHYSICAL_TABLES)
    .map((read) => tableData(context, fact, read));
  const body = {
    fact: fact.fact,
    system,
    ...(fact.grain === undefined ? {} : { grain: fact.grain }),
    keyFields: fact.keyFields,
    currency: currencyOf(model),
    fiscalYearStart: fiscalYearStartOf(model),
    ...(caveats.length === 0 ? {} : { caveats }),
    ...(dwh.length === 0 ? {} : { dwh }),
    tables,
    ...(ordered.length > MAX_PHYSICAL_TABLES ? { truncated: true as const } : {}),
  };
  return { ...body, names: namesOf(model, body) };
}

// ---------------------------------------------------------------------------------------------
// One table

/** The FROM being built: its tables by alias and the header joins already added. */
interface From {
  readonly dialect?: SqlDialect;
  readonly aliases: PhysicalAliasData[];
  /** A header step's signature → its alias. */
  readonly headerAliases: Map<string, string>;
  /** The header steps a line added already. */
  readonly emitted: Set<string>;
  dimensions: number;
}

function tableData(context: Context, fact: SemanticFact, read: TableLineage): PhysicalTableData {
  const { model } = context;
  const table = model.elements[read.table] as PhysicalTable;
  const schema = model.elements[table.parent];
  const dialect = schema?.kind === "schema" ? schemaDialect(model, schema) : undefined;
  const key = `${fact.fact} ${read.table}`;
  const headerJoins = context.headers.get(key) ?? [];
  const rolePaths = context.paths.get(key) ?? [];
  const from: From = {
    ...(dialect === undefined ? {} : { dialect }),
    aliases: [aliasData(model, "f", table)],
    headerAliases: headerAliasesOf(headerJoins, rolePaths),
    emitted: new Set(),
    dimensions: 0,
  };
  const joins: PhysicalJoinData[] = [];
  let truncated = false;
  for (const join of headerJoins) {
    if (joins.length === MAX_PHYSICAL_JOINS) {
      truncated = true;
      break;
    }
    joins.push(headerLine(model, from, join));
  }
  let previous: string | undefined;
  for (const path of rolePaths) {
    if (joins.length === MAX_PHYSICAL_JOINS) {
      truncated = true;
      break;
    }
    const role = path.role.join(" ");
    joins.push(roleLine(model, from, path, previous === role));
    previous = role;
  }
  const columns = new Map(from.aliases.map((entry) => [entry.alias, entry]));
  const headerAliasList = from.aliases.filter((entry) => entry.alias.startsWith("h"));
  const lookup: Lookup = {
    model,
    dialect,
    fact: from.aliases[0] as PhysicalAliasData,
    headers: headerAliasList,
  };
  const timeColumns = fact.timeRoles.map((role): PhysicalTimeData => {
    const found = findColumn(lookup, role, true);
    return {
      role,
      ...(found === undefined ? {} : { column: found.column.column, alias: found.alias }),
    };
  });
  const measureKeys = [...fact.measures].sort(compareElementKeys);
  if (measureKeys.length > MAX_PHYSICAL_MEASURES) truncated = true;
  const measures = measureKeys
    .slice(0, MAX_PHYSICAL_MEASURES)
    .map((measure) => measureData(context, lookup, joins, columns, measure));
  const capped = capColumns(from.aliases, joins, timeColumns, measures);
  if (capped.truncated) truncated = true;
  const caveats = [...(schema?.kind === "schema" ? schema.caveats : []), ...table.caveats];
  const loadsFrom = read.loadsFrom;
  return {
    table: read.table,
    role: read.role,
    ...(dialect === undefined ? {} : { dialect }),
    ...(table.dbt === undefined ? {} : { dbt: table.dbt }),
    ...(loadsFrom.length === 0 ? {} : { loadsFrom }),
    ...(caveats.length === 0 ? {} : { caveats }),
    from: capped.aliases,
    joins,
    ...(timeColumns.length === 0 ? {} : { timeColumns }),
    ...(measures.length === 0 ? {} : { measures }),
    ...(truncated ? { truncated: true as const } : {}),
  };
}

/** The signature of a header step: from where, to which table, on which pairs. */
function headerSignature(step: JoinStep): string {
  return `${step.from}>${step.to}:${step.pairs.map((pair) => `${pair.from}=${pair.to}`).join(",")}`;
}

/**
 * One alias per header table reached: `h` when there is one, else `h1`, `h2` … in the order the
 * header joins, then the role paths, reach them.
 */
function headerAliasesOf(
  headerJoins: readonly HeaderJoin[],
  rolePaths: readonly JoinPath[],
): Map<string, string> {
  const signatures: string[] = [];
  const add = (step: JoinStep) => {
    const signature = headerSignature(step);
    if (!signatures.includes(signature)) signatures.push(signature);
  };
  for (const join of headerJoins) if (join.derivable) add(join.step);
  for (const path of rolePaths) {
    if (!path.derivable) continue;
    for (const step of path.steps) if (step.kind === "header") add(step);
  }
  return new Map(
    signatures.map((signature, at) => [signature, signatures.length === 1 ? "h" : `h${at + 1}`]),
  );
}

function headerLine(model: CompanyModel, from: From, join: HeaderJoin): PhysicalJoinData {
  if (!join.derivable) {
    return {
      kind: "header",
      header: join.header,
      table: join.headerTable,
      ...(join.blocked === undefined ? {} : { blocked: join.blocked }),
      ...(join.missing.length === 0 ? {} : { missing: join.missing }),
    };
  }
  const rename = new Map([["f", "f"]]);
  const step = addStep(model, from, join.step, rename);
  return {
    kind: "header",
    header: join.header,
    table: join.headerTable,
    alias: rename.get(join.step.alias) as string,
    derivable: true,
    steps: step === undefined ? [] : [step],
  };
}

function roleLine(
  model: CompanyModel,
  from: From,
  path: JoinPath,
  alternative: boolean,
): PhysicalJoinData {
  const base = {
    kind: "role" as const,
    role: path.role,
    target: path.target,
    ...(path.table === undefined ? {} : { table: path.table }),
  };
  if (!path.derivable) {
    return {
      ...base,
      ...(alternative ? { alternative: true as const } : {}),
      ...(path.blocked === undefined ? {} : { blocked: path.blocked }),
      ...(path.missing.length === 0 ? {} : { missing: path.missing }),
    };
  }
  const rename = new Map([["f", "f"]]);
  const steps: PhysicalStepData[] = [];
  for (const step of path.steps) {
    const added = addStep(model, from, step, rename);
    if (added !== undefined) steps.push(added);
  }
  const last = path.steps.at(-1);
  return {
    ...base,
    ...(last === undefined ? {} : { alias: rename.get(last.alias) as string }),
    ...(alternative ? { alternative: true as const } : {}),
    derivable: true,
    steps,
  };
}

/**
 * A step of a derivable path with this FROM's aliases (`rename`: the path's aliases → this
 * FROM's): a header step another line added already only renames; any other step gets the next
 * dimension alias (`d1`, `d2` …) and its table joins the FROM.
 */
function addStep(
  model: CompanyModel,
  from: From,
  step: JoinStep,
  rename: Map<string, string>,
): PhysicalStepData | undefined {
  let alias: string;
  if (step.kind === "header") {
    const signature = headerSignature(step);
    alias = from.headerAliases.get(signature) ?? "h";
    rename.set(step.alias, alias);
    if (from.emitted.has(signature)) return undefined;
    from.emitted.add(signature);
  } else {
    from.dimensions++;
    alias = `d${from.dimensions}`;
    rename.set(step.alias, alias);
  }
  const target = model.elements[step.to];
  if (target?.kind === "table") from.aliases.push(aliasData(model, alias, target));
  const fromAlias = rename.get(step.fromAlias) ?? step.fromAlias;
  const history = step.history;
  const factAlias =
    history?.factAlias === undefined
      ? undefined
      : (rename.get(history.factAlias) ?? history.factAlias);
  const data: PhysicalStepData = {
    kind: step.kind,
    fromAlias,
    to: step.to,
    alias,
    pairs: step.pairs.map((pair) => ({ from: pair.from, to: pair.to })),
    ...(history === undefined
      ? {}
      : {
          history: {
            kind: history.kind,
            ...(history.factDate === undefined ? {} : { factDate: history.factDate }),
            ...(factAlias === undefined ? {} : { factAlias }),
            ...(history.from === undefined ? {} : { from: history.from }),
            ...(history.to === undefined ? {} : { to: history.to }),
            ...(history.current === undefined ? {} : { current: history.current }),
          },
        }),
  };
  // `joinPaths` writes a fragment only for a derivable path whose tables share a dialect.
  if (step.fragment === undefined || from.dialect === undefined) return data;
  return { ...data, on: onClause(model, data, from.dialect) };
}

/**
 * The `ON …` text of a step, as `joinPaths` writes its fragment, with this FROM's
 * aliases: the column pairs, then the validity condition (half-open, NULL-safe open end) or the
 * current flag against the dialect's true literal.
 */
function onClause(model: CompanyModel, step: PhysicalStepData, dialect: SqlDialect): string {
  const name = (key: SchemaKey | undefined) => {
    const column = key === undefined ? undefined : model.elements[key];
    return quoteIdentifier(column?.name ?? "", dialect) as string;
  };
  const parts = step.pairs.map(
    (pair) => `${step.fromAlias}.${name(pair.from)} = ${step.alias}.${name(pair.to)}`,
  );
  const history = step.history;
  if (history?.kind === "validity" && history.factDate !== undefined) {
    const date = `${history.factAlias}.${name(history.factDate)}`;
    const validFrom = `${step.alias}.${name(history.from)}`;
    const validTo = `${step.alias}.${name(history.to)}`;
    parts.push(`${date} >= ${validFrom}`, `(${validTo} IS NULL OR ${date} < ${validTo})`);
  } else if (history?.kind === "current") {
    parts.push(`${step.alias}.${name(history.current)} = ${trueLiteral(dialect)}`);
  }
  return `ON ${parts.join(" AND ")}`;
}

// ---------------------------------------------------------------------------------------------
// Tables and columns

function aliasData(model: CompanyModel, alias: string, table: PhysicalTable): PhysicalAliasData {
  const schema = model.elements[table.parent];
  const dialect = schema?.kind === "schema" ? schemaDialect(model, schema) : undefined;
  const physicalName = schema?.kind === "schema" ? namePath(schema, table) : [table.name];
  const all = tableColumns(model, table);
  return {
    alias,
    table: table.key,
    physicalName,
    ...(dialect === undefined
      ? {}
      : { sql: physicalName.map((part) => quoteIdentifier(part, dialect) as string).join(".") }),
    // All columns: the lookups of a KPI, a time role and a join read them; `capColumns` cuts the
    // list once they are done.
    columns: all.map((column) => columnData(model, column, dialect)),
  };
}

/**
 * The columns a chunk lists: the first `MAX_PHYSICAL_COLUMNS` by key and every column that a join,
 * a time role or a KPI reads, so no line names a column the chunk does not list. A cut is marked.
 */
function capColumns(
  aliases: readonly PhysicalAliasData[],
  joins: readonly PhysicalJoinData[],
  timeColumns: readonly PhysicalTimeData[],
  measures: readonly PhysicalMeasureData[],
): { aliases: PhysicalAliasData[]; truncated: boolean } {
  const used = new Set<string>();
  const use = (alias: string | undefined, column: string | undefined) => {
    if (alias !== undefined && column !== undefined) used.add(`${alias} ${column}`);
  };
  for (const line of joins) {
    for (const step of line.steps ?? []) {
      for (const pair of step.pairs) {
        use(step.fromAlias, pair.from);
        use(step.alias, pair.to);
      }
      const history = step.history;
      if (history === undefined) continue;
      use(history.factAlias ?? "f", history.factDate);
      use(step.alias, history.from);
      use(step.alias, history.to);
      use(step.alias, history.current);
    }
  }
  for (const time of timeColumns) use(time.alias, time.column);
  for (const measure of measures) {
    use(measure.alias ?? "f", measure.column);
    use(measure.time?.alias, measure.time?.column);
    for (const filter of measure.where ?? []) use(filter.alias, filter.column);
  }
  let truncated = false;
  const capped = aliases.map((entry) => {
    const columns = entry.columns.filter(
      (column, at) => at < MAX_PHYSICAL_COLUMNS || used.has(`${entry.alias} ${column.column}`),
    );
    if (columns.length === entry.columns.length) return entry;
    truncated = true;
    return { ...entry, columns, truncated: true as const };
  });
  return { aliases: capped, truncated };
}

/** The database (when written), the schema and the table, as written. */
function namePath(schema: PhysicalSchema, table: PhysicalTable): string[] {
  return [...(schema.database === undefined ? [] : [schema.database]), schema.name, table.name];
}

function columnData(
  model: CompanyModel,
  column: PhysicalColumn,
  dialect: SqlDialect | undefined,
): PhysicalColumnData {
  const maps = column.maps === undefined ? undefined : canonicalMapping(model, column.maps);
  const end = maps === undefined ? undefined : model.elements[maps[maps.length - 1] as FieldKey];
  const field = column.references === undefined && end?.kind === "field" ? end : undefined;
  return {
    column: column.key,
    name: column.name,
    ...(dialect === undefined ? {} : { sql: quoteIdentifier(column.name, dialect) as string }),
    ...(column.datatype === undefined ? {} : { datatype: column.datatype }),
    ...(column.keyColumn ? { key: true as const } : {}),
    ...(column.surrogate ? { surrogate: true as const } : {}),
    ...(column.history === undefined ? {} : { history: column.history }),
    ...(column.references === undefined ? {} : { references: column.references }),
    ...(maps === undefined ? {} : column.references === undefined ? { maps } : { role: maps }),
    ...(field?.type === undefined ? {} : { type: field.type }),
    ...(field?.unit === undefined ? {} : { unit: field.unit }),
    ...(field?.unitField === undefined ? {} : { unitField: field.unitField }),
    ...(field === undefined || field.values.length === 0
      ? {}
      : {
          values: field.values.map((value) => ({
            code: value.code,
            ...(value.label === undefined ? {} : { label: value.label }),
          })),
        }),
    ...(column.description === undefined ? {} : { description: column.description }),
    ...(column.caveats.length === 0 ? {} : { caveats: column.caveats }),
  };
}

// ---------------------------------------------------------------------------------------------
// Date columns and KPIs

/** Where columns are looked up: the fact table, then its header tables in the FROM. */
interface Lookup {
  readonly model: CompanyModel;
  readonly dialect?: SqlDialect;
  readonly fact: PhysicalAliasData;
  readonly headers: readonly PhysicalAliasData[];
}

interface Found {
  readonly alias: string;
  readonly column: PhysicalColumnData;
  /** The column's table has the FROM's dialect: its SQL name may be used. */
  readonly sql: boolean;
}

/**
 * The first non-`references` column that stores `path` (canonical `maps`), in the fact table,
 * then in its header tables; with `dated`, only a date-typed one (a date `datatype`, or none and a
 * `date` or `datetime` field).
 */
function findColumn(lookup: Lookup, path: DataPath, dated: boolean): Found | undefined {
  const text = canonicalMapping(lookup.model, path).join(" ");
  for (const entry of [lookup.fact, ...lookup.headers]) {
    const column = entry.columns.find(
      (candidate) =>
        candidate.maps !== undefined &&
        candidate.maps.join(" ") === text &&
        (!dated || isDated(candidate)),
    );
    if (column !== undefined) return found(lookup, entry, column);
  }
  return undefined;
}

function found(lookup: Lookup, entry: PhysicalAliasData, column: PhysicalColumnData): Found {
  const table = lookup.model.elements[entry.table];
  const schema = table?.kind === "table" ? lookup.model.elements[table.parent] : undefined;
  const dialect = schema?.kind === "schema" ? schemaDialect(lookup.model, schema) : undefined;
  return {
    alias: entry.alias,
    column,
    sql: lookup.dialect !== undefined && dialect === lookup.dialect,
  };
}

function isDated(column: PhysicalColumnData): boolean {
  if (column.datatype !== undefined) return isDateDatatype(column.datatype);
  return column.type === "date" || column.type === "datetime";
}

/** The SQL text of a column: `alias.NAME`, the name quoted in the dialect when needed. */
function sqlOf(found: Found): string {
  return `${found.alias}.${found.column.sql}`;
}

function measureData(
  context: Context,
  lookup: Lookup,
  joins: readonly PhysicalJoinData[],
  aliases: ReadonlyMap<string, PhysicalAliasData>,
  key: MeasureKey,
): PhysicalMeasureData {
  const { model } = context;
  const measure = model.elements[key];
  if (measure?.kind !== "measure") throw new Error(`no measure ${key}`);
  const semantic = context.semantic.measures.find((entry) => entry.measure === key);
  const aggregation = measure.aggregation;
  let blocked: PhysicalMeasureBlock | undefined =
    aggregation === undefined ? "aggregation" : undefined;
  // The aggregated column: a field's; a record count needs none.
  const fieldKey = measure.from?.startsWith("field:") ? (measure.from as FieldKey) : undefined;
  const value = fieldKey === undefined ? undefined : findColumn(lookup, [fieldKey], false);
  const counts = aggregation === "count" || aggregation === "distinct";
  if (blocked === undefined && value === undefined && (fieldKey !== undefined || !counts)) {
    blocked = "field";
  }
  const timePath = measure.time;
  const time = timePath === undefined ? undefined : findColumn(lookup, timePath, true);
  if (blocked === undefined && timePath !== undefined && time === undefined) blocked = "time";
  const where = measure.where.map((filter) => {
    const column =
      findColumn(lookup, filter.path, false) ??
      dimensionColumn(lookup, joins, aliases, filter.path);
    const sql =
      column?.sql === true
        ? filterSql(
            sqlOf(column),
            filter.operator,
            filter.values,
            column.column,
            lookup.dialect as SqlDialect,
          )
        : undefined;
    return {
      path: filter.path,
      operator: filter.operator,
      values: filter.values,
      ...(column === undefined ? {} : { column: column.column.column, alias: column.alias }),
      ...(sql === undefined ? {} : { sql }),
    };
  });
  if (blocked === undefined && where.some((filter) => filter.column === undefined))
    blocked = "where";
  const expression =
    blocked === undefined && lookup.dialect !== undefined && (value === undefined || value.sql)
      ? aggregateSql(aggregation as MeasureAggregation, value)
      : undefined;
  return {
    measure: key,
    ...(aggregation === undefined ? {} : { aggregation }),
    ...(measure.overTime === undefined ? {} : { overTime: measure.overTime }),
    ...(semantic?.additivity === undefined ? {} : { additivity: semantic.additivity }),
    ...(value === undefined ? {} : { column: value.column.column, alias: value.alias }),
    ...(expression === undefined ? {} : { expression }),
    ...(timePath === undefined
      ? {}
      : {
          time: {
            path: timePath,
            ...(time === undefined ? {} : { column: time.column.column, alias: time.alias }),
          },
        }),
    ...(where.length === 0 ? {} : { where }),
    ...(blocked === undefined ? { derivable: true as const } : { blocked }),
  };
}

/**
 * The column of a filter path that leaves the fact through a role: the path without its last
 * field is a derivable role line's path, and that line's dimension table stores the last field.
 */
function dimensionColumn(
  lookup: Lookup,
  joins: readonly PhysicalJoinData[],
  aliases: ReadonlyMap<string, PhysicalAliasData>,
  path: DataPath,
): Found | undefined {
  if (path.length < 2) return undefined;
  const prefix = path.slice(0, -1).join(" ");
  const last = canonicalMapping(lookup.model, path.slice(-1)).join(" ");
  for (const line of joins) {
    if (line.kind !== "role" || line.derivable !== true || line.alias === undefined) continue;
    if (line.role?.join(" ") !== prefix) continue;
    const entry = aliases.get(line.alias);
    const column = entry?.columns.find(
      (candidate) => candidate.maps !== undefined && candidate.maps.join(" ") === last,
    );
    if (entry !== undefined && column !== undefined) return found(lookup, entry, column);
  }
  return undefined;
}

/** `SUM(f.NETTO)`, `COUNT(*)` for a record count, `COUNT(DISTINCT …)` for distinct values. */
function aggregateSql(aggregation: MeasureAggregation, value: Found | undefined): string {
  const column = value === undefined ? undefined : sqlOf(value);
  switch (aggregation) {
    case "sum":
      return `SUM(${column})`;
    case "average":
      return `AVG(${column})`;
    case "min":
      return `MIN(${column})`;
    case "max":
      return `MAX(${column})`;
    case "count":
      return column === undefined ? "COUNT(*)" : `COUNT(${column})`;
    case "distinct":
      return column === undefined ? "COUNT(*)" : `COUNT(DISTINCT ${column})`;
  }
}

/**
 * A filter as SQL: `col IN (…)`; `not in` keeps the records without a value
 * (`(col IS NULL OR col NOT IN (…))`), as the filter drops only the codes it names. Codes are
 * the dialect's string literals (`sqlStringLiteral`); `true` and `false` on a `boolean` field the
 * dialect's flag literals.
 */
function filterSql(
  column: string,
  operator: FilterOperator,
  values: readonly string[],
  data: PhysicalColumnData,
  dialect: SqlDialect,
): string {
  const literal = (value: string) => {
    if (data.type === "boolean" && (value === "true" || value === "false")) {
      return value === "true" ? (trueLiteral(dialect) as string) : falseLiteral(dialect);
    }
    return sqlStringLiteral(value, dialect);
  };
  const list = values.map(literal).join(", ");
  return operator === "in"
    ? `${column} IN (${list})`
    : `(${column} IS NULL OR ${column} NOT IN (${list}))`;
}

/** The dialect's false literal, beside `trueLiteral`: `0` where flags are numbers. */
function falseLiteral(dialect: SqlDialect): string {
  return trueLiteral(dialect) === "1" ? "0" : "FALSE";
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}
