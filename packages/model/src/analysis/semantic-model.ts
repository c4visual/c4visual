/**
 * The derived business model (ADR-0040 §7, ADR-0015, spec 1.1): what the business
 * data means, computed from the fields, the transaction structure and the measures, never
 * declared. One pure analysis for MCP, the views, the context pack and the web (MCP cannot depend
 * on `views`):
 *
 * - **Facts:** transaction data with fields of its own: the grain (its key fields plus its
 *   headers'), degenerate dimensions, header and lines, snapshot, origin, the steps that write it
 *   and the measures over it.
 * - **Dimensions:** master data and the org dimensions (`type site`, `type legalEntity`) a fact
 *   reaches many-to-one, each reach a role (the field path); conformed when two facts reach it and
 *   its key group is available in each fact's origin system; hierarchy levels through the
 *   references out of a dimension. A reference to transaction data is a related fact, never a
 *   dimension; a line reaches its header's dimensions, never the other way.
 * - **Bus matrix:** facts × dimensions with the roles.
 * - **Measures:** additivity (ADR-0040 §6), breakdowns, and the origin of the number ("Woher kommt
 *   die Zahl?"): field → group → leading system or origin → writing steps → reports.
 * - **Coverage:** KPIs with a definition, linked to data, with a time field; fields per fact.
 * - **Physical** (spec 1.2, ADR-0042; `semantic-physical.ts`): storage per object,
 *   group and field, table and column lineage, the KPI origin down to the source and DWH column,
 *   and the physical coverage.
 *
 * Plain JSON, every list sorted (keys with `compareElementKeys`), no clock. The walks are loops
 * with a depth and a size limit, so a hostile file cannot make them slow.
 */

import { ancestorsOf, fieldPathReach, recordOrigin } from "../field-paths";
import { formulaOperands } from "../formula";
import {
  compareElementKeys,
  compareStrings,
  type DataKey,
  type FieldKey,
  type LandscapeKey,
  type MeasureKey,
  type OrgKey,
  type ProcessKey,
  type ReportKey,
} from "../keys";
import { measureFact, measureField, measureObject } from "../measure-data";
import { type CompanyModel, elementsOfKind, type ModelElement } from "../model";
import type { DataField, MasterData, TransactionData } from "../types/data";
import type { Interface } from "../types/interface";
import type { DataPath, Measure } from "../types/measure";
import type { OrgDimension, SnapshotKind } from "../types/values";
import {
  distinctSorted,
  type GroupLineage,
  type MasterDataLineage,
  masterDataLineage,
} from "./lineage";
import { closeOverFormulas, type SemanticPhysical, semanticPhysical } from "./semantic-physical";
import { systemOf } from "./system-of";

// ---------------------------------------------------------------------------------------------
// Types

/**
 * How a measure may be summed (ADR-0040 §6): `additive` over every dimension, time included;
 * `semiAdditive` over every dimension except time (Bestand, offene Posten); `nonAdditive` never,
 * it is recomputed from the facts.
 */
export type Additivity = "additive" | "semiAdditive" | "nonAdditive";

/** An org dimension (spec §8): a field of `type site` or `type legalEntity`. */
export type { OrgDimension } from "../types/values";

/** A dimension: a master-data object by its key, or an org dimension. */
export type DimensionRef = DataKey | OrgDimension;

/** A level of the org hierarchy Werk → Gesellschaft → Unternehmen (spec §6). */
export type OrgLevel = OrgDimension | "company";

/** One reach of a dimension from a fact: its role is the path (`Auftraggeber → Kundengruppe`). */
export interface DimensionRole {
  readonly dimension: DimensionRef;
  /**
   * The field path from the fact to the field that reaches the dimension: a field that
   * `references` the master data, or a field of `type site` or `legalEntity`. Starts at a field
   * of the fact or of one of its `partOf` headers (a header field alone is the line's role too,
   * ADR-0040 §4).
   */
  readonly path: DataPath;
}

/** A reference from a fact to other transaction data: a related fact, never a dimension. */
export interface RelatedFact {
  readonly fact: DataKey;
  /** The referencing field, of the fact or of one of its headers (a path of one field). */
  readonly path: DataPath;
}

/** A process step that writes a fact (or its header: a step writing a header writes its lines). */
export interface WritingStep {
  readonly process: ProcessKey;
  /** The step id (for processes with BPMN its BPMN element id). */
  readonly step: string;
  /** The step's system or module, as declared. */
  readonly system?: LandscapeKey;
  /** What the step `writes`: the fact or one of its headers. */
  readonly data: DataKey;
}

/** A fact: transaction data with fields of its own. */
export interface SemanticFact {
  readonly fact: DataKey;
  /** The grain's label (`grain "…"`). */
  readonly grain?: string;
  /** The grain: the key fields of the fact and of its `partOf` headers, by key. */
  readonly keyFields: readonly FieldKey[];
  /**
   * Degenerate dimensions: key fields without `references` that are no date (`date`,
   * `datetime`) and no org dimension (`site`, `legalEntity`: those are dimensions), the headers' numbers included (`rechnung.nummer` of a Rechnungsposition), by key.
   */
  readonly degenerateDimensions: readonly FieldKey[];
  /** The header (`partOf`), when it is transaction data. */
  readonly header?: DataKey;
  /** The transaction data whose header this fact is, by key. */
  readonly lines: readonly DataKey[];
  readonly snapshot?: SnapshotKind;
  /**
   * Where the records are created: the fact's `origin`, else the nearest header's (a line is
   * created with its header), as declared (a system or module).
   */
  readonly origin?: LandscapeKey;
  /** The fact's own fields, by key. */
  readonly fields: readonly FieldKey[];
  /** The dimensions it reaches many-to-one, by dimension, then path. */
  readonly roles: readonly DimensionRole[];
  /** The date fields of the fact and its headers (`type date`, `datetime`), paths of one field. */
  readonly timeRoles: readonly DataPath[];
  /** The transaction data its fields and its headers' fields reference, by fact, then path. */
  readonly relatedFacts: readonly RelatedFact[];
  /** The steps that write it or one of its headers, by process, then step order. */
  readonly writtenBy: readonly WritingStep[];
  /** The measures over it (`measureFact`), by key. */
  readonly measures: readonly MeasureKey[];
  /**
   * Its `partOf` chain is longer than `MAX_FACT_HEADERS` headers (a hostile depth): its grain,
   * roles, time roles and writing steps take only its nearest `MAX_FACT_HEADERS` headers.
   */
  readonly headersTruncated?: true;
}

/** A level of a dimension's hierarchy: a reference out of it, or the org hierarchy above a site. */
export interface DimensionLevel {
  /** The field of the dimension that leads to the level; absent for the org hierarchy. */
  readonly field?: FieldKey;
  readonly level: DataKey | OrgLevel;
  /** The field references its own object: a parent-child hierarchy (spec §8). */
  readonly parentChild: boolean;
}

/** Whether a dimension's key group is available in the system that creates a fact's records. */
export interface DimensionAvailability {
  readonly fact: DataKey;
  /** `systemOf` the fact's origin; absent when the fact has none. */
  readonly system?: LandscapeKey;
  /**
   * The system leads, consumes or receives (through an interface) every key group of the
   * dimension, or for a dimension without key field any of its data. Org dimensions are
   * available everywhere (conformed by construction).
   */
  readonly available: boolean;
}

/** A dimension some fact reaches. */
export interface SemanticDimension {
  readonly dimension: DimensionRef;
  /** The dimension's key fields, by key (empty for an org dimension). */
  readonly keyFields: readonly FieldKey[];
  /**
   * The attribute groups that hold its key fields (an object without groups: the object), by
   * key. Empty for an org dimension and for master data without key field.
   */
  readonly keyGroups: readonly DataKey[];
  /** Its hierarchy levels: master data by field, then the org hierarchy in order. */
  readonly levels: readonly DimensionLevel[];
  /** The facts with a role on it, by key. */
  readonly facts: readonly DataKey[];
  /** Per fact of `facts`, whether its origin system has the dimension's key. */
  readonly availability: readonly DimensionAvailability[];
  /**
   * Two facts or more reach it and every one of them has its key available. A header and its own
   * line count as two facts (a line reaches the header's dimensions through the header's fields).
   */
  readonly conformed: boolean;
}

/** A cell of the bus matrix: the roles of one dimension in one fact. */
export interface BusMatrixCell {
  readonly fact: DataKey;
  readonly dimension: DimensionRef;
  readonly roles: readonly DataPath[];
}

/** Facts × dimensions (Kimball's bus matrix), sparse. */
export interface BusMatrix {
  readonly facts: readonly DataKey[];
  readonly dimensions: readonly DimensionRef[];
  /** Only cells with a role, by fact, then dimension. */
  readonly cells: readonly BusMatrixCell[];
}

/** A `by` path of a measure and the dimension it breaks the number down by. */
export interface MeasureBreakdown {
  readonly path: DataPath;
  /**
   * The dimension: the master data the end field references, the org dimension of a `site` or
   * `legalEntity` field, or the master data the end field belongs to (an attribute of it). Absent
   * for a field of the fact itself and for a path that does not resolve.
   */
  readonly dimension?: DimensionRef;
}

/** Where a measure's number comes from ("Woher kommt die Zahl?", ADR-0040 §7). */
export interface MeasureOrigin {
  /** The `from` field. */
  readonly field?: FieldKey;
  /** The data whose records the measure aggregates: the fact or the master data. */
  readonly data?: DataKey;
  /**
   * The attribute group of master data: the `from` field's group, or the object of an object
   * without groups; for a whole object its one key group. Absent for transaction data.
   */
  readonly group?: DataKey;
  /** The group's leading systems or modules, as declared, by key (master data). */
  readonly leading: readonly LandscapeKey[];
  /** Where the fact's records are created (`SemanticFact.origin`, transaction data). */
  readonly origin?: LandscapeKey;
  /** The steps that write the data (for master data: the object or the group). */
  readonly writtenBy: readonly WritingStep[];
  /** The reports that show the measure, by key. */
  readonly reports: readonly ReportKey[];
}

/** A measure of the derived model. */
export interface SemanticMeasure {
  readonly measure: MeasureKey;
  readonly department: OrgKey;
  /** Absent for a measure not linked to data, and for `from` without `aggregation`. */
  readonly additivity?: Additivity;
  /** Its fact (`measureFact`). */
  readonly fact?: DataKey;
  /** The time field: the end of its `time` path. */
  readonly time?: FieldKey;
  /** Its `by` paths, in source order. */
  readonly breakdowns: readonly MeasureBreakdown[];
  /** The measures its `formula` computes with, by key. */
  readonly operands: readonly MeasureKey[];
  /** The facts its number comes from: its own, and its operands' through formulas, by key. */
  readonly facts: readonly DataKey[];
  readonly origin: MeasureOrigin;
}

/** The KPI coverage ("8 von 14 Kennzahlen mit Daten verknüpft"). */
export interface SemanticCoverage {
  /** Every measure, by key. */
  readonly measures: readonly MeasureKey[];
  /** The measures with a `description`, by key. */
  readonly defined: readonly MeasureKey[];
  /** The measures with `from` or `formula`, by key. */
  readonly linked: readonly MeasureKey[];
  /** The measures with a time field, or a formula whose operands all have one, by key. */
  readonly timed: readonly MeasureKey[];
  /** Per fact, by key: how many fields it has. */
  readonly facts: readonly FactCoverage[];
}

/** How far a fact's fields are modelled. */
export interface FactCoverage {
  readonly fact: DataKey;
  /** Its own fields. */
  readonly fields: number;
  /** Those of them with a `description`. */
  readonly described: number;
}

/** The derived business model of a compiled model. */
export interface SemanticModel {
  readonly facts: readonly SemanticFact[];
  readonly dimensions: readonly SemanticDimension[];
  readonly busMatrix: BusMatrix;
  readonly measures: readonly SemanticMeasure[];
  readonly coverage: SemanticCoverage;
  /**
   * Where the data is stored and how a KPI's number travels from the source column to the DWH
   * (spec 1.2, ADR-0042).
   */
  readonly physical: SemanticPhysical;
}

// ---------------------------------------------------------------------------------------------
// Additivity

/**
 * A measure's additivity (ADR-0040 §6): every `formula`, `average`, `distinct`, `min` and `max`
 * is `nonAdditive`; `sum` and `count` are `additive` without `overTime` or with `overTime sum`,
 * `semiAdditive` with `last`, `first` or `average`. `undefined` for a measure not linked to data
 * and for `from` without a (known) `aggregation`.
 */
export function measureAdditivity(measure: Measure): Additivity | undefined {
  if (measure.formula !== undefined) return "nonAdditive";
  if (measure.from === undefined) return undefined;
  switch (measure.aggregation) {
    case "sum":
    case "count":
      return measure.overTime === undefined || measure.overTime === "sum"
        ? "additive"
        : "semiAdditive";
    case "average":
    case "distinct":
    case "min":
    case "max":
      return "nonAdditive";
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------------------------
// The derived model

/** The longest role path a walk follows, in fields (a hostile file cannot make it deep). */
export const MAX_ROLE_PATH = 6;

/** The most roles one fact gets: the walk stops there. */
export const MAX_ROLES_PER_FACT = 500;

/** The most fields one fact's walk visits. */
const MAX_VISITS_PER_FACT = MAX_ROLES_PER_FACT * 8;

/**
 * The most `partOf` headers a fact inherits from: a bound for hostile depth only (real chains are
 * two or three deep). A fact inherits its grain, roles, time roles and writing steps along its
 * whole chain up to there; a longer chain is cut there and the fact says so
 * (`SemanticFact.headersTruncated`), and the rules that read the chain (C4V-SRC-007, -010) read
 * the same `factChain`.
 */
export const MAX_FACT_HEADERS = 64;

/** A record's chain as the derived model reads it (`factChain`). */
interface RecordChain {
  /** The record and its headers, the record first, at most `1 + MAX_FACT_HEADERS`. */
  readonly chain: readonly DataKey[];
  /** The length of the whole chain (`ancestorsOf`), the record included. */
  readonly length: number;
}

const CHAINS = new WeakMap<CompanyModel, Map<DataKey, RecordChain>>();

/**
 * A record's chain, resolved once per record and model and built from its header's (the record,
 * then its header's chain), so the chains of a long `partOf` chain cost one walk; the records of
 * a `partOf` cycle (C4V-MD-007) each walk the cycle once, as `ancestorsOf` does.
 */
function recordChain(model: CompanyModel, object: DataKey): RecordChain {
  let memo = CHAINS.get(model);
  if (memo === undefined) {
    memo = new Map();
    CHAINS.set(model, memo);
  }
  const known = memo.get(object);
  if (known !== undefined) return known;
  const limit = 1 + MAX_FACT_HEADERS;
  // The chain up to a record already resolved, its end or a record seen again.
  const pending: DataKey[] = [];
  const position = new Map<DataKey, number>();
  let tail: RecordChain | undefined;
  let cycleStart: number | undefined;
  for (let key: DataKey | undefined = object; key !== undefined; ) {
    const done = memo.get(key);
    if (done !== undefined) {
      tail = done;
      break;
    }
    const seen = position.get(key);
    if (seen !== undefined) {
      cycleStart = seen;
      break;
    }
    position.set(key, pending.length);
    pending.push(key);
    key = headerOf(model, key);
  }
  let end = pending.length;
  if (cycleStart !== undefined) {
    const cycle = pending.slice(cycleStart);
    for (const key of cycle) {
      memo.set(key, { chain: ancestorsOf(model, key, limit), length: cycle.length });
    }
    tail = memo.get(cycle[0] as DataKey);
    end = cycleStart;
  }
  for (let at = end - 1; at >= 0; at--) {
    const key = pending[at] as DataKey;
    const resolved: RecordChain =
      tail === undefined
        ? { chain: [key], length: 1 }
        : { chain: [key, ...tail.chain.slice(0, limit - 1)], length: 1 + tail.length };
    memo.set(key, resolved);
    tail = resolved;
  }
  return memo.get(object) as RecordChain;
}

/** The header of transaction data (`partOf`) when it is transaction data. */
function headerOf(model: CompanyModel, object: DataKey): DataKey | undefined {
  const element: ModelElement | undefined = model.elements[object];
  if (element?.kind !== "transactionData" || element.partOf === undefined) return undefined;
  const header: ModelElement | undefined = model.elements[element.partOf];
  return header?.kind === "transactionData" ? header.key : undefined;
}

/**
 * A fact and its headers, the fact first, as the derived model and its rules read them: the
 * whole `partOf` chain, cut after `MAX_FACT_HEADERS` headers only for a hostile depth
 * (`factChainTruncated`).
 */
export function factChain(model: CompanyModel, fact: DataKey): readonly DataKey[] {
  return recordChain(model, fact).chain;
}

/** `true` if the fact's `partOf` chain is longer than `factChain` reads (`MAX_FACT_HEADERS`). */
export function factChainTruncated(model: CompanyModel, fact: DataKey): boolean {
  const resolved = recordChain(model, fact);
  return resolved.length > resolved.chain.length;
}

const ORG_DIMENSIONS: readonly OrgDimension[] = ["legalEntity", "site"];

const MODELS = new WeakMap<CompanyModel, SemanticModel>();

/**
 * The derived business model of `model` (a compiled model: `withMeasureTimes` applied). Computed
 * once per model (models are never changed); callers share the result and never change it.
 */
export function semanticModel(model: CompanyModel): SemanticModel {
  const known = MODELS.get(model);
  if (known !== undefined) return known;
  const result = computeSemanticModel(model);
  MODELS.set(model, result);
  return result;
}

function computeSemanticModel(model: CompanyModel): SemanticModel {
  const index = semanticIndex(model);
  const facts = index.facts.map((fact) => semanticFact(index, fact));
  const dimensions = semanticDimensions(index, facts);
  const declared = elementsOfKind(model, "measure");
  const factsOf = allMeasureFacts(model, declared);
  const measures = declared.map((measure) =>
    semanticMeasure(index, measure, factsOf.get(measure.key) ?? []),
  );
  return {
    facts,
    dimensions,
    busMatrix: busMatrix(facts, dimensions),
    measures,
    coverage: coverage(index, measures),
    physical: semanticPhysical(
      model,
      declared,
      facts.map((fact) => fact.fact),
      dimensions.map((dimension) => dimension.dimension),
    ),
  };
}

// ---------------------------------------------------------------------------------------------
// Shared with the KPI rules (not part of the public API)

/** What the analysis and the KPI rules look up, built once per model. */
export interface SemanticIndex {
  readonly model: CompanyModel;
  /** Each object's fields, by key. */
  readonly fieldsByObject: ReadonlyMap<DataKey, readonly DataField[]>;
  /** Transaction data with fields of its own, by key. */
  readonly facts: readonly TransactionData[];
  /** The lineage of each attribute group (explicit, or the object of an implicit one). */
  readonly groups: ReadonlyMap<DataKey, GroupLineage>;
  /** The lineage of each master-data object. */
  readonly objects: ReadonlyMap<DataKey, MasterDataLineage>;
  /** The steps writing each data key, by process, then step order. */
  readonly writers: ReadonlyMap<DataKey, readonly WritingStep[]>;
  /** The reports showing each measure, by key. */
  readonly reports: ReadonlyMap<MeasureKey, readonly ReportKey[]>;
  /** The measures over each fact (`measureFact`), by key. */
  readonly measuresByFact: ReadonlyMap<DataKey, readonly MeasureKey[]>;
  /** The lines of each header (`partOf`), by key. */
  readonly lines: ReadonlyMap<DataKey, readonly DataKey[]>;
}

export function semanticIndex(model: CompanyModel): SemanticIndex {
  const fieldsByObject = new Map<DataKey, DataField[]>();
  for (const field of elementsOfKind(model, "field")) push(fieldsByObject, field.parent, field);
  const lineage = masterDataLineage(model);
  const groups = new Map<DataKey, GroupLineage>();
  for (const object of lineage) for (const group of object.groups) groups.set(group.data, group);
  const writers = new Map<DataKey, WritingStep[]>();
  for (const process of elementsOfKind(model, "process")) {
    for (const step of process.steps) {
      for (const data of new Set(step.writes)) {
        push(writers, data, {
          process: process.key,
          step: step.id,
          ...(step.system === undefined ? {} : { system: step.system }),
          data,
        });
      }
    }
  }
  const reports = new Map<MeasureKey, ReportKey[]>();
  for (const report of elementsOfKind(model, "report")) {
    for (const measure of new Set(report.measures)) push(reports, measure, report.key);
  }
  const measuresByFact = new Map<DataKey, MeasureKey[]>();
  for (const measure of elementsOfKind(model, "measure")) {
    const fact = measureFact(model, measure);
    if (fact !== undefined) push(measuresByFact, fact.key, measure.key);
  }
  const transactionData = elementsOfKind(model, "transactionData");
  const lines = new Map<DataKey, DataKey[]>();
  for (const line of transactionData) {
    if (line.partOf !== undefined && line.partOf !== line.key) push(lines, line.partOf, line.key);
  }
  return {
    model,
    fieldsByObject,
    facts: transactionData.filter((data) => fieldsByObject.has(data.key)),
    groups,
    objects: new Map(lineage.map((object) => [object.object, object])),
    writers,
    reports,
    measuresByFact,
    lines,
  };
}

/**
 * Where the records of transaction data are created: its `origin`, else the nearest `partOf`
 * header's (a line is created with its header). Resolved once per record and model
 * (`recordOrigin`), so a long chain is walked once.
 */
export function factOrigin(model: CompanyModel, fact: DataKey): LandscapeKey | undefined {
  return recordOrigin(model, fact);
}

/**
 * The attribute groups holding the key fields of master data, by key: a key field's group, or
 * the object itself for an object without groups (its implicit group). A key field beside groups
 * (C4V-MD-006) has no group and is left out.
 */
export function keyGroupsOf(index: SemanticIndex, object: MasterData): DataKey[] {
  const implicit = index.groups.has(object.key);
  return distinctSorted(
    keyFieldsOf(index, object.key).flatMap((field) =>
      field.group !== undefined ? [field.group] : implicit ? [object.key] : [],
    ),
  );
}

/** The system leads, consumes or receives (through an interface) the attribute group. */
export function groupAvailableIn(
  index: SemanticIndex,
  group: DataKey,
  system: LandscapeKey,
): boolean {
  const lineage = index.groups.get(group);
  return (
    lineage !== undefined &&
    (lineage.leading.some((l) => l.system === system) ||
      lineage.consumers.some((c) => c.system === system) ||
      lineage.receivers.some((r) => r.system === system))
  );
}

/**
 * The system creates the records of transaction data (its origin, or its header's, `factOrigin`)
 * or receives them through an interface: one that `carries` the data or one of its `partOf`
 * headers (a header's interface carries its lines) and reaches the system as its target, as the
 * source of a bidirectional interface or as its middleware (as master-data lineage reads an
 * interface); manual interfaces count. Compared at system level (`systemOf`). The check of
 * C4V-KPI-012 and C4V-SRC-001.
 */
export function factAvailableIn(
  model: CompanyModel,
  interfaces: readonly Interface[],
  fact: DataKey,
  system: LandscapeKey,
): boolean {
  const origin = factOrigin(model, fact);
  if (origin !== undefined && systemOf(model, origin) === system) return true;
  const carried = new Set(ancestorsOf(model, fact));
  return interfaces.some(
    (iface) =>
      iface.carries.some((data) => carried.has(data)) &&
      [iface.target, iface.bidirectional ? iface.source : undefined, iface.middleware].some(
        (end) => end !== undefined && systemOf(model, end) === system,
      ),
  );
}

/**
 * The roles a fact's record reaches (`SemanticFact.roles`, by dimension, then path), for
 * transaction data that is no fact of the model too (no fields of its own: then only its
 * headers' fields reach). Bounded as the analysis is (`MAX_ROLE_PATH`, `MAX_ROLES_PER_FACT`). The
 * check of C4V-SRC-010.
 */
export function factRoles(index: SemanticIndex, fact: TransactionData): readonly DimensionRole[] {
  const chain = factChain(index.model, fact.key);
  const chainFields = chain.flatMap((key) => index.fieldsByObject.get(key) ?? []);
  return walkRoles(index, chainFields, new Set(chain)).roles;
}

// ---------------------------------------------------------------------------------------------
// Facts

function semanticFact(index: SemanticIndex, fact: TransactionData): SemanticFact {
  const { model } = index;
  const chain = factChain(model, fact.key);
  const chainFields = chain.flatMap((key) => index.fieldsByObject.get(key) ?? []);
  const keyFields = chainFields.filter((field) => field.keyField);
  const header = chain[1];
  const origin = factOrigin(model, fact.key);
  const { roles, related } = walkRoles(index, chainFields, new Set(chain));
  return {
    fact: fact.key,
    ...(fact.grain === undefined ? {} : { grain: fact.grain }),
    keyFields: sortedKeys(keyFields),
    degenerateDimensions: sortedKeys(
      keyFields.filter(
        (field) =>
          field.references === undefined &&
          !isDate(field) &&
          field.type !== "site" &&
          field.type !== "legalEntity",
      ),
    ),
    ...(header === undefined ? {} : { header }),
    lines: index.lines.get(fact.key) ?? [],
    ...(fact.snapshot === undefined ? {} : { snapshot: fact.snapshot }),
    ...(origin === undefined ? {} : { origin }),
    fields: sortedKeys(index.fieldsByObject.get(fact.key) ?? []),
    roles,
    timeRoles: chainFields
      .filter(isDate)
      .sort((a, b) => compareElementKeys(a.key, b.key))
      .map((field) => [field.key]),
    relatedFacts: related,
    writtenBy: writersOf(index, chain),
    measures: index.measuresByFact.get(fact.key) ?? [],
    ...(factChainTruncated(model, fact.key) ? { headersTruncated: true as const } : {}),
  };
}

/**
 * The roles a fact's record reaches, many-to-one: breadth first from the fields of the fact and
 * its headers, through the fields of each master data a field references. A path never enters an
 * object twice (a parent-child reference ends it) and stops at `MAX_ROLE_PATH` fields.
 */
function walkRoles(
  index: SemanticIndex,
  start: readonly DataField[],
  record: ReadonlySet<DataKey>,
): { roles: DimensionRole[]; related: RelatedFact[] } {
  const { model } = index;
  const roles: DimensionRole[] = [];
  const related: RelatedFact[] = [];
  type Visit = {
    readonly field: DataField;
    readonly path: DataPath;
    readonly objects: ReadonlySet<DataKey>;
  };
  const queue: Visit[] = [...start]
    .sort((a, b) => compareElementKeys(a.key, b.key))
    .map((field) => ({ field, path: [field.key], objects: record }));
  for (let at = 0; at < queue.length && roles.length < MAX_ROLES_PER_FACT; at++) {
    const { field, path, objects } = queue[at] as Visit;
    if (field.type === "site" || field.type === "legalEntity") {
      roles.push({ dimension: field.type, path });
      continue;
    }
    const target = field.references === undefined ? undefined : model.elements[field.references];
    if (target?.kind === "transactionData") {
      if (path.length === 1) related.push({ fact: target.key, path });
      continue;
    }
    if (target?.kind !== "masterData") continue;
    roles.push({ dimension: target.key, path });
    if (objects.has(target.key) || path.length >= MAX_ROLE_PATH) continue;
    const next = new Set(objects).add(target.key);
    for (const hop of index.fieldsByObject.get(target.key) ?? []) {
      // The fields waiting to be visited are bounded too.
      if (queue.length >= MAX_VISITS_PER_FACT) break;
      queue.push({ field: hop, path: [...path, hop.key], objects: next });
    }
  }
  return {
    roles: roles.sort(
      (a, b) => compareDimensions(a.dimension, b.dimension) || comparePaths(a.path, b.path),
    ),
    related: related.sort(
      (a, b) => compareElementKeys(a.fact, b.fact) || comparePaths(a.path, b.path),
    ),
  };
}

function writersOf(index: SemanticIndex, data: readonly DataKey[]): WritingStep[] {
  const steps = data.flatMap((key) => index.writers.get(key) ?? []);
  const order = new Map<WritingStep, number>();
  for (const step of steps) {
    const process = index.model.elements[step.process];
    order.set(
      step,
      process?.kind === "process" ? process.steps.findIndex((s) => s.id === step.step) : 0,
    );
  }
  return steps.sort(
    (a, b) =>
      compareElementKeys(a.process, b.process) ||
      (order.get(a) ?? 0) - (order.get(b) ?? 0) ||
      compareElementKeys(a.data, b.data),
  );
}

// ---------------------------------------------------------------------------------------------
// Dimensions and the bus matrix

function semanticDimensions(
  index: SemanticIndex,
  facts: readonly SemanticFact[],
): SemanticDimension[] {
  const reached = new Map<DimensionRef, Set<DataKey>>();
  for (const fact of facts) {
    for (const role of fact.roles) {
      const set = reached.get(role.dimension) ?? new Set<DataKey>();
      set.add(fact.fact);
      reached.set(role.dimension, set);
    }
  }
  const origins = new Map(facts.map((fact) => [fact.fact, fact.origin]));
  return [...reached.entries()]
    .sort(([a], [b]) => compareDimensions(a, b))
    .map(([dimension, factKeys]) => {
      const reaching = distinctSorted(factKeys);
      const object = isOrgDimension(dimension) ? undefined : index.model.elements[dimension];
      const master = object?.kind === "masterData" ? object : undefined;
      const keyGroups = master === undefined ? [] : keyGroupsOf(index, master);
      const availability = reaching.map((fact): DimensionAvailability => {
        const origin = origins.get(fact);
        const system = origin === undefined ? undefined : systemOf(index.model, origin);
        return {
          fact,
          ...(system === undefined ? {} : { system }),
          available:
            master === undefined ||
            (system !== undefined && keyAvailableIn(index, master, keyGroups, system)),
        };
      });
      return {
        dimension,
        keyFields: master === undefined ? [] : sortedKeys(keyFieldsOf(index, master.key)),
        keyGroups,
        levels:
          master === undefined ? orgLevels(dimension as OrgDimension) : levelsOf(index, master),
        facts: reaching,
        availability,
        conformed: reaching.length >= 2 && availability.every((a) => a.available),
      };
    });
}

function keyAvailableIn(
  index: SemanticIndex,
  object: MasterData,
  keyGroups: readonly DataKey[],
  system: LandscapeKey,
): boolean {
  if (keyGroups.length > 0)
    return keyGroups.every((group) => groupAvailableIn(index, group, system));
  // No key field: any of the object's data counts.
  const lineage = index.objects.get(object.key);
  return (
    lineage !== undefined &&
    (lineage.groups.some((group) => groupAvailableIn(index, group.data, system)) ||
      lineage.consumers.some((c) => c.system === system) ||
      lineage.receivers.some((r) => r.system === system))
  );
}

function levelsOf(index: SemanticIndex, object: MasterData): DimensionLevel[] {
  return (index.fieldsByObject.get(object.key) ?? []).flatMap((field): DimensionLevel[] => {
    if (field.type === "site" || field.type === "legalEntity") {
      return [{ field: field.key, level: field.type, parentChild: false }];
    }
    const target =
      field.references === undefined ? undefined : index.model.elements[field.references];
    if (target?.kind !== "masterData") return [];
    return [{ field: field.key, level: target.key, parentChild: target.key === object.key }];
  });
}

function orgLevels(dimension: OrgDimension): DimensionLevel[] {
  const above: readonly OrgLevel[] =
    dimension === "site" ? ["legalEntity", "company"] : ["company"];
  return above.map((level) => ({ level, parentChild: false }));
}

function busMatrix(
  facts: readonly SemanticFact[],
  dimensions: readonly SemanticDimension[],
): BusMatrix {
  const cells: BusMatrixCell[] = [];
  for (const fact of facts) {
    const byDimension = new Map<DimensionRef, DataPath[]>();
    for (const role of fact.roles) push(byDimension, role.dimension, role.path);
    for (const [dimension, roles] of [...byDimension].sort(([a], [b]) => compareDimensions(a, b))) {
      cells.push({ fact: fact.fact, dimension, roles });
    }
  }
  return {
    facts: facts.map((fact) => fact.fact),
    dimensions: dimensions.map((dimension) => dimension.dimension),
    cells,
  };
}

// ---------------------------------------------------------------------------------------------
// Measures and coverage

function semanticMeasure(
  index: SemanticIndex,
  measure: Measure,
  facts: readonly DataKey[],
): SemanticMeasure {
  const { model } = index;
  const additivity = measureAdditivity(measure);
  const fact = measureFact(model, measure);
  const time = measure.time?.at(-1);
  const operands =
    measure.formula === undefined ? [] : distinctSorted(formulaOperands(measure.formula));
  return {
    measure: measure.key,
    department: measure.department,
    ...(additivity === undefined ? {} : { additivity }),
    ...(fact === undefined ? {} : { fact: fact.key }),
    ...(time === undefined ? {} : { time }),
    breakdowns: measure.by.map((path) => {
      const dimension = breakdownDimension(model, path);
      return { path, ...(dimension === undefined ? {} : { dimension }) };
    }),
    operands,
    facts,
    origin: originOf(index, measure),
  };
}

function breakdownDimension(model: CompanyModel, path: DataPath): DimensionRef | undefined {
  const reach = fieldPathReach(model, path);
  const end = reach?.fields.at(-1);
  if (end === undefined) return undefined;
  if (end.type === "site" || end.type === "legalEntity") return end.type;
  const target = end.references === undefined ? undefined : model.elements[end.references];
  if (target?.kind === "masterData") return target.key;
  return model.elements[end.parent]?.kind === "masterData" ? end.parent : undefined;
}

/**
 * The facts a measure's number comes from, by key: its own (`measureFact`) and, through
 * `formula`, its operands', transitively (`factsOfMeasures` of the one measure). One walk over
 * the measures it reaches, each once, into one set: asking for one KPI copies no intermediate
 * list.
 */
export function measureFacts(model: CompanyModel, measure: Measure): DataKey[] {
  return factsOfMeasures(model, [measure]);
}

/**
 * The facts the numbers of `measures` come from together, by key: one loop over a stack through
 * every measure they reach, each once, so a report's KPIs cost one walk (C4V-KPI-012). A measure
 * given that is not the model's own (a caller's copy) is read as given.
 */
export function factsOfMeasures(model: CompanyModel, measures: readonly Measure[]): DataKey[] {
  const facts = new Set<DataKey>();
  const seen = new Set<MeasureKey>(measures.map((measure) => measure.key));
  const stack: Measure[] = [...measures];
  for (let current = stack.pop(); current !== undefined; current = stack.pop()) {
    const fact = measureFact(model, current);
    if (fact !== undefined) facts.add(fact.key);
    if (current.formula === undefined) continue;
    for (const operand of formulaOperands(current.formula)) {
      const element = model.elements[operand];
      if (element?.kind !== "measure" || seen.has(operand)) continue;
      seen.add(operand);
      stack.push(element);
    }
  }
  return distinctSorted(facts);
}

interface MeasureFrame {
  readonly measure: Measure;
  /** The next operand to visit. */
  at: number;
}

/**
 * `measureFacts` of every measure of the model at once (the derived model's `facts` per measure),
 * by key: Tarjan's strongly connected components over a loop (no recursion), each component once,
 * its operands' components first. A component's list is built once and shared by its measures;
 * one that adds nothing to its largest operand list shares that list (a long chain of formulas
 * over one fact holds one list), so only a component that adds facts allocates its own.
 */
function allMeasureFacts(
  model: CompanyModel,
  measures: readonly Measure[],
): Map<MeasureKey, readonly DataKey[]> {
  const memo = new Map<MeasureKey, readonly DataKey[]>();
  const order = new Map<MeasureKey, number>();
  const low = new Map<MeasureKey, number>();
  const operandsOf = new Map<MeasureKey, readonly MeasureKey[]>();
  const stack: Measure[] = [];
  const onStack = new Set<MeasureKey>();
  const frames: MeasureFrame[] = [];
  const open = (measure: Measure): void => {
    low.set(measure.key, order.size);
    order.set(measure.key, order.size);
    operandsOf.set(
      measure.key,
      measure.formula === undefined ? [] : distinctSorted(formulaOperands(measure.formula)),
    );
    stack.push(measure);
    onStack.add(measure.key);
    frames.push({ measure, at: 0 });
  };
  for (const root of measures) {
    if (order.has(root.key)) continue;
    open(root);
    for (let frame = frames.at(-1); frame !== undefined; frame = frames.at(-1)) {
      const key = frame.measure.key;
      const operand = (operandsOf.get(key) ?? [])[frame.at];
      if (operand !== undefined) {
        frame.at++;
        if (memo.has(operand)) continue;
        const element = model.elements[operand];
        if (element?.kind !== "measure") continue;
        if (!order.has(operand)) open(element);
        else if (onStack.has(operand)) {
          low.set(key, Math.min(low.get(key) ?? 0, order.get(operand) ?? 0));
        }
        continue;
      }
      frames.pop();
      const parent = frames.at(-1);
      if (parent !== undefined) {
        const parentKey = parent.measure.key;
        low.set(parentKey, Math.min(low.get(parentKey) ?? 0, low.get(key) ?? 0));
      }
      if (low.get(key) !== order.get(key)) continue;
      // A component: every measure it reaches outside of it is resolved already.
      const members: Measure[] = [];
      for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
        onStack.delete(member.key);
        members.push(member);
        if (member.key === key) break;
      }
      const resolved = componentFacts(model, members, operandsOf, memo);
      for (const member of members) memo.set(member.key, resolved);
    }
  }
  return memo;
}

/**
 * The facts of one component: its members' own and its operands' resolved lists. Shares the
 * largest operand list when everything else is in it (looked up by binary search, nothing
 * copied); else one new sorted list.
 */
function componentFacts(
  model: CompanyModel,
  members: readonly Measure[],
  operandsOf: ReadonlyMap<MeasureKey, readonly MeasureKey[]>,
  memo: ReadonlyMap<MeasureKey, readonly DataKey[]>,
): readonly DataKey[] {
  const own: DataKey[] = [];
  const lists = new Set<readonly DataKey[]>();
  for (const member of members) {
    const fact = measureFact(model, member);
    if (fact !== undefined) own.push(fact.key);
    for (const operand of operandsOf.get(member.key) ?? []) {
      const list = memo.get(operand);
      if (list !== undefined && list.length > 0) lists.add(list);
    }
  }
  let largest: readonly DataKey[] | undefined;
  for (const list of lists)
    if (largest === undefined || list.length > largest.length) largest = list;
  if (largest !== undefined) {
    const base = largest;
    const inBase = (key: DataKey) => sortedIncludes(base, key);
    if (own.every(inBase) && [...lists].every((list) => list === base || list.every(inBase))) {
      return base;
    }
  }
  return distinctSorted([...own, ...[...lists].flat()]);
}

/** `true` if `key` is in `list`, sorted with `compareElementKeys` (binary search). */
function sortedIncludes(list: readonly DataKey[], key: DataKey): boolean {
  let low = 0;
  let high = list.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const order = compareElementKeys(list[middle] as DataKey, key);
    if (order === 0) return true;
    if (order < 0) low = middle + 1;
    else high = middle - 1;
  }
  return false;
}

function originOf(index: SemanticIndex, measure: Measure): MeasureOrigin {
  const { model } = index;
  const field = measureField(model, measure);
  const data = measureObject(model, measure);
  const reports = index.reports.get(measure.key) ?? [];
  const base = {
    ...(field === undefined ? {} : { field: field.key }),
    ...(data === undefined ? {} : { data: data.key }),
  };
  if (data?.kind === "transactionData") {
    const origin = factOrigin(model, data.key);
    return {
      ...base,
      leading: [],
      ...(origin === undefined ? {} : { origin }),
      writtenBy: writersOf(index, factChain(model, data.key)),
      reports: distinctSorted(reports),
    };
  }
  if (data?.kind === "masterData") {
    const implicit = index.groups.has(data.key);
    const keyGroups = keyGroupsOf(index, data);
    const group =
      field !== undefined
        ? (field.group ?? (implicit ? data.key : undefined))
        : implicit
          ? data.key
          : keyGroups.length === 1
            ? keyGroups[0]
            : undefined;
    const lineage = group === undefined ? undefined : index.groups.get(group);
    return {
      ...base,
      ...(group === undefined ? {} : { group }),
      leading: distinctSorted(lineage?.leading.map((l) => l.element) ?? []),
      writtenBy: writersOf(
        index,
        distinctSorted([data.key, ...(group === undefined ? [] : [group])]),
      ),
      reports: distinctSorted(reports),
    };
  }
  return { ...base, leading: [], writtenBy: [], reports: distinctSorted(reports) };
}

function coverage(index: SemanticIndex, measures: readonly SemanticMeasure[]): SemanticCoverage {
  const all = elementsOfKind(index.model, "measure");
  // A formula measure has a time field when all its operands have one.
  const operands = new Map(measures.map((m) => [m.measure, m.operands]));
  const timed = closeOverFormulas(
    all,
    (measure) => operands.get(measure.key) ?? [],
    new Set(all.filter((m) => m.formula === undefined && m.time !== undefined).map((m) => m.key)),
  );
  return {
    measures: all.map((m) => m.key),
    // A blank description counts as none (as C4V-KPI-001 reads it).
    defined: all.filter((m) => hasText(m.description)).map((m) => m.key),
    linked: all.filter((m) => m.from !== undefined || m.formula !== undefined).map((m) => m.key),
    timed: all.filter((m) => timed.has(m.key)).map((m) => m.key),
    facts: index.facts.map((fact) => {
      const fields = index.fieldsByObject.get(fact.key) ?? [];
      return {
        fact: fact.key,
        fields: fields.length,
        described: fields.filter((field) => hasText(field.description)).length,
      };
    }),
  };
}

// ---------------------------------------------------------------------------------------------
// Helpers

function hasText(text: string | undefined): boolean {
  return (text ?? "").trim() !== "";
}

function keyFieldsOf(index: SemanticIndex, object: DataKey): DataField[] {
  return (index.fieldsByObject.get(object) ?? []).filter((field) => field.keyField);
}

function isDate(field: DataField): boolean {
  return field.type === "date" || field.type === "datetime";
}

function isOrgDimension(dimension: DimensionRef): dimension is OrgDimension {
  return (ORG_DIMENSIONS as readonly string[]).includes(dimension);
}

/** Master data by key first, then the org dimensions (`legalEntity`, `site`). */
function compareDimensions(a: DimensionRef, b: DimensionRef): number {
  const orgA = isOrgDimension(a);
  const orgB = isOrgDimension(b);
  if (orgA !== orgB) return orgA ? 1 : -1;
  return compareStrings(a, b);
}

/** Field paths segment by segment; a prefix first. */
function comparePaths(a: DataPath, b: DataPath): number {
  for (let at = 0; at < Math.min(a.length, b.length); at++) {
    const order = compareElementKeys(a[at] as FieldKey, b[at] as FieldKey);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

function sortedKeys(fields: readonly DataField[]): FieldKey[] {
  return distinctSorted(fields.map((field) => field.key));
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}
