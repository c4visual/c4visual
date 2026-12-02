/**
 * The physical join paths of the derived business model (spec 1.2, ADR-0042 §3–§6): for
 * every fact × role, per table that holds the fact, the join to each table that holds the role's
 * dimension in the same system and layer (source tables join source tables, DWH tables DWH tables),
 * so MCP, the context pack and the dbt export write correct joins. `joinPaths(model, query?)`,
 * computed once per model beside `semanticModel` (whose output it leaves as it is).
 *
 * - **An explicit `references` wins:** a column of the table whose `maps` names the role and
 *   that `references` a key column joins that column's table, without a validity condition (the
 *   surrogate already names one version).
 * - **Else business keys:** the pairs (the column mapping the role → Kᵢ, the dimension's column
 *   mapping O.Kᵢ) over every key field of O, so composite keys work. A missing pair is "not
 *   derivable" (`missingPair`, the key fields in `missing`), never guessed.
 * - **Line → header** on the header's key fields, when the line's table has no column for a role
 *   that starts at a header field (`headerJoins` lists every such join on its own).
 * - **Snowflake:** a role of several hops the table has no column for joins the previous hop's
 *   table, then from there.
 * - **Org dimensions:** (the column mapping the `type site` or `type legalEntity` field, the org
 *   table's code column, `orgCodeColumn`). **The date dimension:** by value from the column
 *   mapping a date field, when it holds days (never a `datetime` or `timestamp` column), to the
 *   `kind date` table's date column (`dateDimensionColumn`), or by `references` from a `DATE_KEY`.
 * - **History** only on joins derived from business keys (and org codes): half-open [from, to)
 *   with a NULL-safe open end, from the fact date (the date-typed, non-`references` column mapping
 *   the time of the fact's measures; without a measure, the table's only such column), or
 *   `history current` against the dialect's true literal.
 * - **SQL text** (`fragment`, `ON …`) only for a derivable path whose tables share a dialect,
 *   quoted in the dialect's folded case (`quoteIdentifier`); without a dialect the structured
 *   pairs only (C4V-SRC-020).
 *
 * Pure, plain JSON, every list sorted. Hostile files are capped: `MAX_JOIN_FACT_TABLES`
 * tables per fact, `MAX_JOIN_PATHS_PER_ROLE` paths per table and role (also the candidate tables of
 * one step), `MAX_JOIN_PATHS` paths in the model.
 */

import { quoteIdentifier, schemaDialect, trueLiteral } from "../dialect";
import { ancestorsOf, fieldPathReach } from "../field-paths";
import {
  compareElementKeys,
  compareStrings,
  type DataKey,
  type FieldKey,
  type LandscapeKey,
  type SchemaKey,
} from "../keys";
import { allElements, type CompanyModel } from "../model";
import {
  canonicalMapping,
  dateDimensionColumn,
  isDateDatatype,
  orgCodeColumn,
} from "../schema-mappings";
import type { DataField } from "../types/data";
import type { DataPath } from "../types/measure";
import type { PhysicalColumn, PhysicalTable } from "../types/schema";
import type { OrgDimension, SqlDialect } from "../types/values";
import { factChain, type SemanticFact, semanticModel } from "./semantic-model";
import { type PhysicalTableRead, physicalTables } from "./semantic-physical";
import { systemOf } from "./system-of";

// ---------------------------------------------------------------------------------------------
// Types

/** What a join reaches: a master-data dimension by key, an org dimension, or the date dimension. */
export type JoinTarget = DataKey | OrgDimension | "date";

/** The layer a table belongs to: source tables join source tables, DWH tables DWH tables. */
export type JoinLayer = "source" | "dwh";

/**
 * How a step joins: through an explicit `references`, by business keys, from a line to its
 * header, by an org code, or by date value.
 */
export type JoinStepKind = "references" | "businessKey" | "header" | "org" | "date";

/**
 * Why a path is not derivable: no table of the system and layer holds the dimension; a key field
 * has no column on one side (`missing`); the dimension has no key (master data without key
 * fields, an org table without a single code column, a date table without a date column); the
 * validity condition needs a fact date that cannot be derived; or the validity columns are
 * incomplete (`history from` without `to`, or a role twice).
 */
export type JoinBlock = "noDimensionTable" | "missingPair" | "noKey" | "factDate" | "history";

/** One column pair of a join: `from` of the step's left table equals `to` of its right table. */
export interface JoinPair {
  readonly from: SchemaKey;
  readonly to: SchemaKey;
  /** The key field the pair carries (business keys and header joins). */
  readonly field?: FieldKey;
}

/**
 * The validity condition of a step (ADR-0042 §4): `validity`, the fact date in [from, to) with a
 * NULL-safe open end; or `current`, the current flag against the dialect's true literal.
 */
export interface JoinHistory {
  readonly kind: "validity" | "current";
  /** The fact date column (validity): of the fact table or the header table it joined. */
  readonly factDate?: SchemaKey;
  /** The alias of the fact date column's table (`f` or `h`). */
  readonly factAlias?: string;
  /** The dimension's `history from` column. */
  readonly from?: SchemaKey;
  /** The dimension's `history to` column. */
  readonly to?: SchemaKey;
  /** The dimension's `history current` column (also beside a validity interval). */
  readonly current?: SchemaKey;
}

/** One join of a path, from a table already in the path to the next. */
export interface JoinStep {
  readonly kind: JoinStepKind;
  readonly from: SchemaKey;
  /** The alias of `from`: `f` for the fact table, `h` for a header table, `d…` for a dimension. */
  readonly fromAlias: string;
  readonly to: SchemaKey;
  /** The alias of `to`: `h` for a header, `d` for the last dimension, `d1`, `d2` … before it. */
  readonly alias: string;
  /** In key order (business keys), else in column key order. */
  readonly pairs: readonly JoinPair[];
  readonly history?: JoinHistory;
  /** The `ON …` text in the path's dialect; absent without a dialect or for a path not derivable. */
  readonly fragment?: string;
}

/** The join of one fact table to one dimension table for one role of the fact. */
export interface JoinPath {
  readonly fact: DataKey;
  readonly target: JoinTarget;
  /** The role path (`DimensionRole.path`); for the date dimension the date field. */
  readonly role: DataPath;
  /** The table that holds the fact. */
  readonly factTable: SchemaKey;
  /** The fact table's system (`tableSystem`); absent if none resolves. */
  readonly system?: LandscapeKey;
  readonly layer: JoinLayer;
  /** The dimension table the path ends at; absent when none is reached. */
  readonly table?: SchemaKey;
  /** The joins in order; for a path not derivable, those derived so far (with partial pairs). */
  readonly steps: readonly JoinStep[];
  readonly derivable: boolean;
  /** Why the path is not derivable. */
  readonly blocked?: JoinBlock;
  /** The key fields without a pair (`missingPair`), by key. */
  readonly missing: readonly FieldKey[];
  /** The dialect of the fragments: every table of the path has it. Absent: no SQL text. */
  readonly dialect?: SqlDialect;
}

/** The join of a line's table to a table of its header (ADR-0042 §3), on the header's key. */
export interface HeaderJoin {
  readonly fact: DataKey;
  /** The `partOf` ancestor the header table holds. */
  readonly header: DataKey;
  readonly factTable: SchemaKey;
  readonly headerTable: SchemaKey;
  readonly system?: LandscapeKey;
  readonly layer: JoinLayer;
  readonly step: JoinStep;
  readonly derivable: boolean;
  /** Why the join is not derivable: `missingPair`, or `noKey` for a header without key fields. */
  readonly blocked?: JoinBlock;
  /** The header's key fields without a pair, by key. */
  readonly missing: readonly FieldKey[];
  readonly dialect?: SqlDialect;
}

/** The join paths and header joins of a model (`joinPaths`). */
export interface SemanticJoins {
  /** By fact, fact table, target (master data, org, date), role, dimension table. */
  readonly joins: readonly JoinPath[];
  /** By fact, fact table, header, header table. */
  readonly headerJoins: readonly HeaderJoin[];
}

// ---------------------------------------------------------------------------------------------
// Caps against hostile files

/** The most tables of one fact the joins are derived for, the first by key. */
export const MAX_JOIN_FACT_TABLES = 64;

/** The most paths per fact table and role, and the most candidate tables of one step. */
export const MAX_JOIN_PATHS_PER_ROLE = 16;

/** The most join paths of a model: the analysis stops there. */
export const MAX_JOIN_PATHS = 10_000;

/** The most `partOf` headers a fact's header joins reach, and the most objects whose key fields one header join uses. */
export const MAX_HEADER_DEPTH = 6;

/** The most header joins of a model: the analysis stops there. */
export const MAX_HEADER_JOINS = 10_000;

// ---------------------------------------------------------------------------------------------
// The analysis

/** A table as the joins look it up. */
interface Table {
  readonly table: PhysicalTable;
  readonly system?: LandscapeKey;
  readonly layer: JoinLayer;
  /** Where its joins stay: system and layer (a schema without system counts as its own). */
  readonly unit: string;
  readonly dialect?: SqlDialect;
  readonly columns: readonly PhysicalColumn[];
  /** `references` columns whose target is a column of a table read, by canonical `maps`. */
  readonly refs: ReadonlyMap<string, readonly PhysicalColumn[]>;
  /** Non-`references` columns whose `maps` resolves, by canonical `maps`. */
  readonly plain: ReadonlyMap<string, readonly PhysicalColumn[]>;
}

/** The tables of one system and layer that hold a dimension or a header. */
interface Holders {
  readonly objects: Map<DataKey, Table[]>;
  readonly org: Map<OrgDimension, Table[]>;
  readonly date: Table[];
}

interface Context {
  readonly model: CompanyModel;
  readonly tables: ReadonlyMap<SchemaKey, Table>;
  readonly holders: ReadonlyMap<string, Holders>;
  readonly keyFields: ReadonlyMap<DataKey, readonly FieldKey[]>;
  /** The key fields of a header and its own headers (`MAX_HEADER_DEPTH`), once per header. */
  readonly headerKeys: Map<DataKey, readonly FieldKey[]>;
}

/** A step while the path is built: tables by their index in the path (0 is the fact table). */
interface RawStep {
  readonly kind: JoinStepKind;
  readonly from: number;
  readonly to: Table;
  readonly pairs: readonly RawPair[];
  readonly history?: RawHistory;
}

interface RawPair {
  readonly from: PhysicalColumn;
  readonly to: PhysicalColumn;
  readonly field?: FieldKey;
}

interface RawHistory {
  readonly kind: "validity" | "current";
  readonly factDate?: { readonly node: number; readonly column: PhysicalColumn };
  readonly from?: PhysicalColumn;
  readonly to?: PhysicalColumn;
  readonly current?: PhysicalColumn;
}

interface RawPath {
  /** The tables in the path: the fact table, then each step's `to`. */
  readonly nodes: readonly Table[];
  readonly steps: readonly RawStep[];
  readonly table?: Table;
  readonly blocked?: JoinBlock;
  readonly missing: readonly FieldKey[];
}

/** Where the fact date of a fact table comes from: the time paths of the fact's measures. */
interface FactDates {
  /** The canonical time paths of the fact's measures, each once (by text). */
  readonly times: readonly string[];
}

/** What `joinPaths` narrows its answer to; each given field must match. */
export interface JoinQuery {
  readonly fact?: DataKey;
  /** The dimension (master data, org) or `date`. */
  readonly target?: JoinTarget;
  /** The role path, exactly. */
  readonly role?: DataPath;
  /** The fact table's system; a container counts as its system (`systemOf`). */
  readonly system?: LandscapeKey;
}

const CACHE = new WeakMap<CompanyModel, SemanticJoins>();

/**
 * The physical join paths of a compiled model (`withMeasureTimes` applied; MCP's
 * `get_join_path`, the context pack and the dbt export): per fact of the derived business model
 * (`semanticModel`) × role, per table that holds the fact, and the header joins of the lines'
 * tables, narrowed to `query`. Computed once per model; sorted, plain JSON.
 */
export function joinPaths(model: CompanyModel, query: JoinQuery = {}): SemanticJoins {
  let all = CACHE.get(model);
  if (all === undefined) {
    all = computeJoins(model, physicalTables(model), semanticModel(model).facts);
    CACHE.set(model, all);
  }
  const system = query.system === undefined ? undefined : systemOf(model, query.system);
  if (query.fact === undefined && query.target === undefined && query.role === undefined) {
    if (system === undefined) return all;
  }
  const role = query.role === undefined ? undefined : pathText(query.role);
  return {
    joins: all.joins.filter(
      (join) =>
        (query.fact === undefined || join.fact === query.fact) &&
        (query.target === undefined || join.target === query.target) &&
        (role === undefined || pathText(join.role) === role) &&
        (system === undefined || join.system === system),
    ),
    headerJoins: all.headerJoins.filter(
      (join) =>
        (query.fact === undefined || join.fact === query.fact) &&
        (system === undefined || join.system === system),
    ),
  };
}

/** The join paths and header joins of the facts over the tables the physical analysis reads. */
function computeJoins(
  model: CompanyModel,
  inputs: readonly PhysicalTableRead[],
  facts: readonly SemanticFact[],
): SemanticJoins {
  const context = joinContext(model, inputs);
  const joins: JoinPath[] = [];
  const headerJoins: HeaderJoin[] = [];
  const factTables = new Map<DataKey, Table[]>();
  for (const table of context.tables.values()) {
    for (const key of new Set(table.table.holds)) {
      if (model.elements[key]?.kind === "transactionData") push(factTables, key, table);
    }
  }
  for (const fact of facts) {
    const tables = (factTables.get(fact.fact) ?? [])
      .sort((a, b) => compareElementKeys(a.table.key, b.table.key))
      .slice(0, MAX_JOIN_FACT_TABLES);
    const dates: FactDates = { times: factTimes(model, fact) };
    const roles: { readonly target: JoinTarget; readonly path: DataPath }[] = [
      ...fact.roles.map((role) => ({ target: role.dimension, path: role.path })),
      ...fact.timeRoles.map((path) => ({ target: "date" as const, path })),
    ];
    // Only a fact with tables walks its headers, and only as far as the header joins reach.
    const headers =
      tables.length === 0 ? [] : ancestorsOf(model, fact.fact, 1 + MAX_HEADER_DEPTH).slice(1);
    for (const table of tables) {
      for (const header of headers) {
        if (headerJoins.length >= MAX_HEADER_JOINS) break;
        for (const path of headerPaths(context, table, header)) {
          if (headerJoins.length >= MAX_HEADER_JOINS) break;
          headerJoins.push(headerJoin(fact.fact, header, path));
        }
      }
      const dated = (context.holders.get(table.unit)?.date.length ?? 0) > 0;
      for (const role of roles) {
        if (joins.length >= MAX_JOIN_PATHS) break;
        // The date dimension is joined only where its system and layer have a date table or the
        // fact table a `references` for the date: a fact's own date column needs no join.
        const canonical = pathText(canonicalMapping(model, role.path));
        if (role.target === "date" && !dated && !table.refs.has(canonical)) continue;
        const start: RawPath = { nodes: [table], steps: [], missing: [] };
        const paths = route(context, fact, dates, start, 0, role.path, role.target).slice(
          0,
          MAX_JOIN_PATHS_PER_ROLE,
        );
        for (const path of paths) {
          if (joins.length >= MAX_JOIN_PATHS) break;
          joins.push(joinPath(fact.fact, role.target, role.path, path));
        }
      }
    }
  }
  return {
    joins: joins.sort(compareJoinPaths),
    headerJoins: headerJoins.sort(
      (a, b) =>
        compareElementKeys(a.fact, b.fact) ||
        compareElementKeys(a.factTable, b.factTable) ||
        compareElementKeys(a.header, b.header) ||
        compareElementKeys(a.headerTable, b.headerTable),
    ),
  };
}

function joinContext(model: CompanyModel, inputs: readonly PhysicalTableRead[]): Context {
  const read = new Set(inputs.map((input) => input.table.key));
  const tables = new Map<SchemaKey, Table>();
  const holders = new Map<string, Holders>();
  for (const input of inputs) {
    const refs = new Map<string, PhysicalColumn[]>();
    const plain = new Map<string, PhysicalColumn[]>();
    for (const column of input.columns) {
      if (column.maps === undefined || fieldPathReach(model, column.maps) === undefined) continue;
      const text = pathText(canonicalMapping(model, column.maps));
      if (column.references === undefined) push(plain, text, column);
      else {
        const target = model.elements[column.references];
        if (target?.kind === "column" && read.has(target.parent)) push(refs, text, column);
      }
    }
    const schema = model.elements[input.table.parent];
    const dialect = schema?.kind === "schema" ? schemaDialect(model, schema) : undefined;
    const layer: JoinLayer = input.role === "source" ? "source" : "dwh";
    const unit = `${input.system ?? input.table.parent}|${layer}`;
    const table: Table = {
      table: input.table,
      ...(input.system === undefined ? {} : { system: input.system }),
      layer,
      unit,
      ...(dialect === undefined ? {} : { dialect }),
      columns: input.columns,
      refs,
      plain,
    };
    tables.set(input.table.key, table);
    let held = holders.get(unit);
    if (held === undefined) {
      held = { objects: new Map(), org: new Map(), date: [] };
      holders.set(unit, held);
    }
    const objects = new Set<DataKey>();
    for (const key of input.table.holds) {
      const element = model.elements[key];
      if (element?.kind === "attributeGroup") objects.add(element.parent);
      else if (element?.kind === "masterData" || element?.kind === "transactionData") {
        objects.add(element.key);
      }
    }
    for (const object of objects) push(held.objects, object, table);
    for (const org of new Set(input.table.holdsOrg)) push(held.org, org, table);
    if (input.table.tableKind === "date") held.date.push(table);
  }
  const byKey = (a: Table, b: Table) => compareElementKeys(a.table.key, b.table.key);
  for (const held of holders.values()) {
    for (const list of held.objects.values()) list.sort(byKey);
    for (const list of held.org.values()) list.sort(byKey);
    held.date.sort(byKey);
  }
  const keyFields = new Map<DataKey, FieldKey[]>();
  for (const element of allElements(model)) {
    if (element.kind === "field" && element.keyField) push(keyFields, element.parent, element.key);
  }
  for (const list of keyFields.values()) list.sort(compareElementKeys);
  return { model, tables, holders, keyFields, headerKeys: new Map() };
}

/** The canonical time paths of the measures over a fact, each once, sorted. */
function factTimes(model: CompanyModel, fact: SemanticFact): string[] {
  const times = new Set<string>();
  for (const key of fact.measures) {
    const measure = model.elements[key];
    if (measure?.kind !== "measure" || measure.time === undefined) continue;
    if (fieldPathReach(model, measure.time) === undefined) continue;
    times.add(pathText(canonicalMapping(model, measure.time)));
  }
  return [...times].sort(compareStrings);
}

// ---------------------------------------------------------------------------------------------
// Routing a role

/**
 * The paths from the table at `at` of `start` along the role `role` to `target`: an explicit
 * `references` first, then the table's own columns, then through the header (a role that starts
 * at a header field the line's table has no column for) or the previous hop (a snowflake), else
 * the direct join, which reports what is missing.
 */
function route(
  context: Context,
  fact: SemanticFact,
  dates: FactDates,
  start: RawPath,
  at: number,
  role: DataPath,
  target: JoinTarget,
): RawPath[] {
  const from = start.nodes[at] as Table;
  const canonical = pathText(canonicalMapping(context.model, role));
  const explicit = from.refs.get(canonical);
  if (explicit !== undefined) return referencesPaths(context, start, at, explicit);
  if (hasColumns(context, from, role, target)) {
    return directPaths(context, dates, start, at, role, target);
  }
  const owner = (context.model.elements[role[0] as FieldKey] as DataField | undefined)?.parent;
  const atHeader =
    at === 0 &&
    owner !== undefined &&
    owner !== fact.fact &&
    factChain(context.model, fact.fact).includes(owner);
  const prefixed = role.length >= 2 && hasPrefixColumns(context, from, role);
  if (
    atHeader &&
    !prefixed &&
    owner !== undefined &&
    candidatesOf(context, start, at, target).length > 0
  ) {
    const via = headerPaths(context, from, owner);
    if (via.length > 0) {
      return capped(
        via.flatMap((path) =>
          path.blocked !== undefined
            ? [{ ...path, table: undefined }]
            : route(context, fact, dates, path, 1, role, target),
        ),
      );
    }
  }
  if (role.length >= 2) return snowflakePaths(context, fact, dates, start, at, role, target);
  return directPaths(context, dates, start, at, role, target);
}

/** A join through explicit `references` columns: one path per referenced table. */
function referencesPaths(
  context: Context,
  start: RawPath,
  at: number,
  columns: readonly PhysicalColumn[],
): RawPath[] {
  const byTable = new Map<SchemaKey, RawPair[]>();
  for (const column of columns) {
    const target = context.model.elements[column.references as SchemaKey] as PhysicalColumn;
    push(byTable, target.parent, { from: column, to: target });
  }
  return capped(
    [...byTable.entries()]
      .sort(([a], [b]) => compareElementKeys(a, b))
      .map(([key, pairs]) => {
        const table = context.tables.get(key) as Table;
        const step: RawStep = { kind: "references", from: at, to: table, pairs };
        return {
          nodes: [...start.nodes, table],
          steps: [...start.steps, step],
          table,
          missing: [],
        };
      }),
  );
}

/** A role of several hops through the table its previous hop reaches (a snowflake). */
function snowflakePaths(
  context: Context,
  fact: SemanticFact,
  dates: FactDates,
  start: RawPath,
  at: number,
  role: DataPath,
  target: JoinTarget,
): RawPath[] {
  const prefix = role.slice(0, -1);
  const hop = role.slice(-1);
  const field = context.model.elements[prefix.at(-1) as FieldKey] as DataField;
  const via = field.references as DataKey;
  const result: RawPath[] = [];
  for (const path of route(context, fact, dates, start, at, prefix, via)) {
    if (result.length >= MAX_JOIN_PATHS_PER_ROLE) break;
    if (path.blocked !== undefined) {
      result.push({ ...path, table: undefined });
      continue;
    }
    result.push(...route(context, fact, dates, path, path.nodes.length - 1, hop, target));
  }
  return capped(result);
}

/**
 * The joins of the table at `at` to every table of its system and layer that holds `target`
 * (not the fact table): business-key pairs, the org code or the date column, with the validity
 * condition. One path per candidate; `noDimensionTable` when there is none.
 */
function directPaths(
  context: Context,
  dates: FactDates,
  start: RawPath,
  at: number,
  role: DataPath,
  target: JoinTarget,
): RawPath[] {
  const from = start.nodes[at] as Table;
  const candidates = candidatesOf(context, start, at, target);
  if (candidates.length === 0) {
    return [{ ...start, table: undefined, blocked: "noDimensionTable", missing: [] }];
  }
  return candidates.map((table): RawPath => {
    const nodes = [...start.nodes, table];
    const blocked = (
      blockedBy: JoinBlock,
      pairs: readonly RawPair[] = [],
      missing: readonly FieldKey[] = [],
    ): RawPath => ({
      nodes,
      steps: [...start.steps, { kind: kindOf(target), from: at, to: table, pairs }],
      table,
      blocked: blockedBy,
      missing,
    });
    const pairs: RawPair[] = [];
    const missing: FieldKey[] = [];
    if (target === "date" || isOrg(target)) {
      const to =
        target === "date"
          ? dateDimensionColumn(context.model, table.table)
          : orgCodeColumn(context.model, table.table);
      if (to === undefined) return blocked("noKey");
      const text = pathText(canonicalMapping(context.model, role));
      // The date dimension joins by value: only a date-typed column, never a DATE_KEY (that
      // joins through an explicit `references`, ADR-0042 section 6).
      const fromColumn = first(
        target === "date" ? dayColumns(context, from, text) : from.plain.get(text),
      );
      if (fromColumn === undefined) return blocked("missingPair", [], [role.at(-1) as FieldKey]);
      pairs.push({ from: fromColumn, to });
    } else {
      const keys = context.keyFields.get(target) ?? [];
      if (keys.length === 0) return blocked("noKey");
      for (const key of keys) {
        const fromColumn = first(
          from.plain.get(pathText(canonicalMapping(context.model, [...role, key]))),
        );
        const to = first(table.plain.get(pathText([key])));
        if (fromColumn === undefined || to === undefined) missing.push(key);
        else pairs.push({ from: fromColumn, to, field: key });
      }
      if (missing.length > 0) return blocked("missingPair", pairs, missing);
    }
    if (target === "date") {
      const step: RawStep = { kind: "date", from: at, to: table, pairs };
      return { nodes, steps: [...start.steps, step], table, missing: [] };
    }
    const history = historyColumns(table);
    if (history === "blocked") return blocked("history", pairs);
    let raw: RawHistory | undefined;
    if (history?.kind === "validity") {
      const factDate = factDateColumn(context, dates, nodes);
      if (factDate === undefined) return blocked("factDate", pairs);
      raw = { ...history, factDate };
    } else raw = history;
    const step: RawStep = {
      kind: kindOf(target),
      from: at,
      to: table,
      pairs,
      ...(raw === undefined ? {} : { history: raw }),
    };
    return { nodes, steps: [...start.steps, step], table, missing: [] };
  });
}

/**
 * The tables of the system and layer of the path's table at `at` that hold `target` (never the
 * fact table), by key, at most `MAX_JOIN_PATHS_PER_ROLE`.
 */
function candidatesOf(context: Context, start: RawPath, at: number, target: JoinTarget): Table[] {
  const held = context.holders.get((start.nodes[at] as Table).unit);
  const factTable = start.nodes[0] as Table;
  return (
    target === "date"
      ? (held?.date ?? [])
      : isOrg(target)
        ? (held?.org.get(target) ?? [])
        : (held?.objects.get(target) ?? [])
  )
    .filter((table) => table !== factTable)
    .slice(0, MAX_JOIN_PATHS_PER_ROLE);
}

/**
 * The joins of a line's table to the tables of its system and layer that hold `header` (a
 * `partOf` ancestor), on the header's key fields (its own and its headers'): one path per table.
 */
function headerPaths(context: Context, from: Table, header: DataKey): RawPath[] {
  const tables = (context.holders.get(from.unit)?.objects.get(header) ?? [])
    .filter((table) => table !== from)
    .slice(0, MAX_JOIN_PATHS_PER_ROLE);
  let keys = context.headerKeys.get(header);
  if (keys === undefined) {
    keys = ancestorsOf(context.model, header, MAX_HEADER_DEPTH).flatMap(
      (key) => context.keyFields.get(key) ?? [],
    );
    context.headerKeys.set(header, keys);
  }
  return tables.map((table): RawPath => {
    const pairs: RawPair[] = [];
    const missing: FieldKey[] = [];
    for (const key of keys) {
      const fromColumn = first(from.plain.get(pathText([key])));
      const to = first(table.plain.get(pathText([key])));
      if (fromColumn === undefined || to === undefined) missing.push(key);
      else pairs.push({ from: fromColumn, to, field: key });
    }
    const blocked = keys.length === 0 ? "noKey" : missing.length > 0 ? "missingPair" : undefined;
    return {
      nodes: [from, table],
      steps: [{ kind: "header", from: 0, to: table, pairs }],
      table,
      ...(blocked === undefined ? {} : { blocked }),
      missing: missing.sort(compareElementKeys),
    };
  });
}

/** `true` if the table has a column for the role: business-key, org-code or day column. */
function hasColumns(context: Context, from: Table, role: DataPath, target: JoinTarget): boolean {
  if (target === "date") {
    return dayColumns(context, from, pathText(canonicalMapping(context.model, role))).length > 0;
  }
  if (isOrg(target)) return from.plain.has(pathText(canonicalMapping(context.model, role)));
  return (context.keyFields.get(target) ?? []).some((key) =>
    from.plain.has(pathText(canonicalMapping(context.model, [...role, key]))),
  );
}

/** `true` if the table has a column for a shorter role on the way (a snowflake starts there). */
function hasPrefixColumns(context: Context, from: Table, role: DataPath): boolean {
  for (let length = 1; length < role.length; length++) {
    const prefix = role.slice(0, length);
    const field = context.model.elements[prefix.at(-1) as FieldKey];
    if (field?.kind !== "field" || field.references === undefined) continue;
    if (from.refs.has(pathText(canonicalMapping(context.model, prefix)))) return true;
    if (hasColumns(context, from, prefix, field.references)) return true;
  }
  return false;
}

/**
 * A dimension table's validity columns (ADR-0042 §4): `validity` with `history from` and `to`
 * (and `current`, if any), `current` with only `history current`, `blocked` when one of from and
 * to is missing or a role is written twice, `undefined` without history.
 */
function historyColumns(table: Table): RawHistory | "blocked" | undefined {
  const of = (role: "from" | "to" | "current") =>
    table.columns.filter((column) => column.history === role);
  const from = of("from");
  const to = of("to");
  const current = of("current");
  if (from.length > 1 || to.length > 1 || current.length > 1) return "blocked";
  const [validFrom] = from;
  const [validTo] = to;
  const [flag] = current;
  if (validFrom !== undefined && validTo !== undefined) {
    return { kind: "validity", from: validFrom, to: validTo, ...(flag ? { current: flag } : {}) };
  }
  if (validFrom !== undefined || validTo !== undefined) return "blocked";
  return flag === undefined ? undefined : { kind: "current", current: flag };
}

/**
 * The fact date of a path (ADR-0042 §4): the date-typed, non-`references` column mapping the
 * time of the fact's measures (all of them name one time field), else, without a measure with a
 * time, the only date-typed column mapping a field; in the fact table, else in the header table
 * the path joined. `undefined` when there is none, or the measures name different time fields.
 */
function factDateColumn(
  context: Context,
  dates: FactDates,
  nodes: readonly Table[],
): { readonly node: number; readonly column: PhysicalColumn } | undefined {
  if (dates.times.length > 1) return undefined;
  const header = nodes.findIndex(
    (table, at) => at > 0 && table.table.holds.some((key) => isTransaction(context, key)),
  );
  const order = header > 0 ? [0, header] : [0];
  const [time] = dates.times;
  for (const node of order) {
    const table = nodes[node] as Table;
    const dated = (time === undefined ? [...table.plain.values()].flat() : table.plain.get(time))
      ?.filter((column) => isDated(context, column))
      .sort((a, b) => compareElementKeys(a.key, b.key));
    if (dated === undefined || dated.length === 0) continue;
    if (time === undefined && dated.length > 1) return undefined;
    return { node, column: dated[0] as PhysicalColumn };
  }
  return undefined;
}

/**
 * The table's plain columns for a canonical path text whose values are days (`isDay`), in key
 * order: the columns a by-value join to the date dimension's date column compares with `=`.
 */
function dayColumns(context: Context, from: Table, text: string): readonly PhysicalColumn[] {
  return (from.plain.get(text) ?? []).filter((column) => isDay(context, from, column));
}

/** A column is date-typed: a date datatype, or no datatype and a date field mapped. */
function isDated(context: Context, column: PhysicalColumn): boolean {
  if (column.datatype !== undefined) return isDateDatatype(column.datatype);
  const type = mappedFieldType(context, column);
  return type === "date" || type === "datetime";
}

/**
 * A column holds days, never a time of day: its datatype's type name is `date` (on Oracle, whose
 * DATE carries a time, only when it maps a `date` field), or it has no datatype and maps a `date`
 * field. A `datetime` or `timestamp` column equals a day only at midnight, so it never joins the
 * date dimension by value (ADR-0042 §3: the join is reported as not derivable).
 */
function isDay(context: Context, table: Table, column: PhysicalColumn): boolean {
  const type = mappedFieldType(context, column);
  if (column.datatype === undefined) return type === "date";
  const name = column.datatype.trim().split(/[\s(]/, 1)[0]?.toLowerCase();
  if (name !== "date") return false;
  return table.dialect !== "oracle" || type === "date";
}

/** The type of the field a column's canonical `maps` ends at; `undefined` without one. */
function mappedFieldType(context: Context, column: PhysicalColumn): DataField["type"] | undefined {
  const end = canonicalMapping(context.model, column.maps ?? []).at(-1);
  const field = end === undefined ? undefined : context.model.elements[end];
  return field?.kind === "field" ? field.type : undefined;
}

function isTransaction(context: Context, key: DataKey): boolean {
  return context.model.elements[key]?.kind === "transactionData";
}

// ---------------------------------------------------------------------------------------------
// The public form

function joinPath(fact: DataKey, target: JoinTarget, role: DataPath, path: RawPath): JoinPath {
  const factTable = path.nodes[0] as Table;
  const derivable = path.blocked === undefined;
  const dialect = sharedDialect(path.nodes);
  const aliases = aliasesOf(path.steps);
  return {
    fact,
    target,
    role,
    factTable: factTable.table.key,
    ...(factTable.system === undefined ? {} : { system: factTable.system }),
    layer: factTable.layer,
    ...(path.table === undefined ? {} : { table: path.table.table.key }),
    steps: path.steps.map((step, at) =>
      publicStep(step, at, path.nodes, aliases, derivable ? dialect : undefined),
    ),
    derivable,
    ...(path.blocked === undefined ? {} : { blocked: path.blocked }),
    missing: [...path.missing].sort(compareElementKeys),
    ...(dialect === undefined ? {} : { dialect }),
  };
}

function headerJoin(fact: DataKey, header: DataKey, path: RawPath): HeaderJoin {
  const [from, to] = path.nodes as [Table, Table];
  const derivable = path.blocked === undefined;
  const dialect = sharedDialect(path.nodes);
  const step = path.steps[0] as RawStep;
  return {
    fact,
    header,
    factTable: from.table.key,
    headerTable: to.table.key,
    ...(from.system === undefined ? {} : { system: from.system }),
    layer: from.layer,
    step: publicStep(step, 0, path.nodes, ["f", "h"], derivable ? dialect : undefined),
    derivable,
    ...(path.blocked === undefined ? {} : { blocked: path.blocked }),
    missing: path.missing,
    ...(dialect === undefined ? {} : { dialect }),
  };
}

/**
 * The aliases of a path's tables: `f` for the fact table, `h` for a header table, the dimension
 * tables `d1`, `d2` … and the last one `d`.
 */
function aliasesOf(steps: readonly RawStep[]): string[] {
  const dimensions = steps.filter((step) => step.kind !== "header").length;
  const aliases = ["f"];
  let at = 0;
  for (const step of steps) {
    if (step.kind === "header") aliases.push("h");
    else {
      at++;
      aliases.push(at === dimensions ? "d" : `d${at}`);
    }
  }
  return aliases;
}

/** A step in its public form; `at` is its index in the path (its `to` is table `at + 1`). */
function publicStep(
  step: RawStep,
  at: number,
  nodes: readonly Table[],
  aliases: readonly string[],
  dialect: SqlDialect | undefined,
): JoinStep {
  const fromAlias = aliases[step.from] as string;
  const alias = aliases[at + 1] as string;
  const history = step.history;
  const factAlias = history?.factDate === undefined ? undefined : aliases[history.factDate.node];
  const result: JoinStep = {
    kind: step.kind,
    from: (nodes[step.from] as Table).table.key,
    fromAlias,
    to: step.to.table.key,
    alias,
    pairs: step.pairs.map((pair) => ({
      from: pair.from.key,
      to: pair.to.key,
      ...(pair.field === undefined ? {} : { field: pair.field }),
    })),
    ...(history === undefined
      ? {}
      : {
          history: {
            kind: history.kind,
            ...(history.factDate === undefined ? {} : { factDate: history.factDate.column.key }),
            ...(factAlias === undefined ? {} : { factAlias }),
            ...(history.from === undefined ? {} : { from: history.from.key }),
            ...(history.to === undefined ? {} : { to: history.to.key }),
            ...(history.current === undefined ? {} : { current: history.current.key }),
          },
        }),
  };
  if (dialect === undefined) return result;
  const name = (column: PhysicalColumn) => quoteIdentifier(column.name, dialect) as string;
  const parts = step.pairs.map(
    (pair) => `${fromAlias}.${name(pair.from)} = ${alias}.${name(pair.to)}`,
  );
  if (history?.kind === "validity" && history.factDate !== undefined) {
    const date = `${factAlias}.${name(history.factDate.column)}`;
    const validFrom = `${alias}.${name(history.from as PhysicalColumn)}`;
    const validTo = `${alias}.${name(history.to as PhysicalColumn)}`;
    parts.push(`${date} >= ${validFrom}`, `(${validTo} IS NULL OR ${date} < ${validTo})`);
  } else if (history?.kind === "current") {
    parts.push(`${alias}.${name(history.current as PhysicalColumn)} = ${trueLiteral(dialect)}`);
  }
  return { ...result, fragment: `ON ${parts.join(" AND ")}` };
}

/** The dialect every table of a path has; `undefined` when one has none or they differ. */
function sharedDialect(nodes: readonly Table[]): SqlDialect | undefined {
  const [firstTable] = nodes;
  const dialect = firstTable?.dialect;
  if (dialect === undefined) return undefined;
  return nodes.every((table) => table.dialect === dialect) ? dialect : undefined;
}

// ---------------------------------------------------------------------------------------------
// Helpers

const ORG: readonly string[] = ["legalEntity", "site"];

function isOrg(target: JoinTarget): target is OrgDimension {
  return ORG.includes(target);
}

function kindOf(target: JoinTarget): JoinStepKind {
  return target === "date" ? "date" : isOrg(target) ? "org" : "businessKey";
}

/** Master data by key first, then the org dimensions, then the date dimension. */
function targetRank(target: JoinTarget): number {
  return target === "date" ? 2 : isOrg(target) ? 1 : 0;
}

function compareJoinPaths(a: JoinPath, b: JoinPath): number {
  return (
    compareElementKeys(a.fact, b.fact) ||
    compareElementKeys(a.factTable, b.factTable) ||
    targetRank(a.target) - targetRank(b.target) ||
    compareStrings(a.target, b.target) ||
    comparePaths(a.role, b.role) ||
    compareStrings(a.table ?? "", b.table ?? "") ||
    compareStrings(a.steps.map((s) => s.to).join(" "), b.steps.map((s) => s.to).join(" "))
  );
}

/** Field paths segment by segment; a prefix first. */
function comparePaths(a: DataPath, b: DataPath): number {
  for (let at = 0; at < Math.min(a.length, b.length); at++) {
    const order = compareElementKeys(a[at] as FieldKey, b[at] as FieldKey);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

function pathText(path: DataPath): string {
  return path.join(" ");
}

function first<T>(list: readonly T[] | undefined): T | undefined {
  return list?.[0];
}

function capped(paths: RawPath[]): RawPath[] {
  return paths.slice(0, MAX_JOIN_PATHS_PER_ROLE);
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}
