// Field paths (spec 1.1, ADR-0040 §4): where a measure's `time`, `by`, `where` and `unit` path
// starts and which objects it reaches, many-to-one, hop by hop. The reachability helper of the
// measure rules (C4V-KPI-004) and of the derived business model. Pure.

import { compareElementKeys, type DataKey, type FieldKey, type LandscapeKey } from "./keys";
import type { CompanyModel, ModelElement } from "./model";
import type { DataField, TransactionData } from "./types/data";
import type { DataPath, Measure, MeasureFilter } from "./types/measure";

/** What a field path reaches in a model (`fieldPathReach`). */
export interface FieldPathReach {
  /** The path's fields in order, from the start field to the end field. */
  readonly fields: readonly DataField[];
  /** The object the path starts at: the object of its start field. */
  readonly start: DataKey;
  /** The field the path ends at (the last of `fields`). */
  readonly end: FieldKey;
  /**
   * The objects the path reaches, in order, each once: the start object, then, field by field,
   * the object a field belongs to (a hop may name a field of the referenced line's header) and
   * the object it `references` (`rechnung.kunde -> branche` → `data:rechnung`, `data:kunde`; a
   * `by rechnungsposition.material` reaches `data:material`, its dimension).
   */
  readonly objects: readonly DataKey[];
}

/**
 * What `path` reaches in `model`: its fields, start, end and the objects on the way;
 * `undefined` when a segment names no field of the model (a dangling key after C4V-REF-001) or
 * the path is empty.
 */
export function fieldPathReach(model: CompanyModel, path: DataPath): FieldPathReach | undefined {
  const fields: DataField[] = [];
  for (const key of path) {
    const field = model.elements[key];
    if (field?.kind !== "field") return undefined;
    fields.push(field);
  }
  const [first] = fields;
  const last = fields.at(-1);
  if (first === undefined || last === undefined) return undefined;
  const objects: DataKey[] = [];
  const seen = new Set<DataKey>();
  const reach = (object: DataKey | undefined): void => {
    if (object === undefined || seen.has(object)) return;
    seen.add(object);
    objects.push(object);
  };
  for (const field of fields) {
    reach(field.parent);
    reach(field.references);
  }
  return { fields, start: first.parent, end: last.key, objects };
}

/**
 * `object` and its `partOf` ancestors (spec 1.1), the object first, then its header, the
 * header's header, …: the objects a path of a measure over `object` may start at. A `partOf`
 * cycle (C4V-MD-007) or a header that is no transaction data ends the chain; the walk is a loop.
 * With `limit`, the chain ends after that many objects (the object and its nearest headers), so
 * a caller that needs only a prefix does not walk a long chain.
 */
export function ancestorsOf(
  model: CompanyModel,
  object: DataKey,
  limit: number = Number.POSITIVE_INFINITY,
): DataKey[] {
  const chain: DataKey[] = [];
  const seen = new Set<DataKey>();
  for (
    let current: DataKey | undefined = object;
    current !== undefined && !seen.has(current) && chain.length < limit;
    current = headerOf(model, current)
  ) {
    seen.add(current);
    chain.push(current);
  }
  return chain;
}

/** The resolved `recordOrigin` of each transaction data, per model (`null`: none). */
const ORIGINS = new WeakMap<CompanyModel, Map<DataKey, LandscapeKey | null>>();

/**
 * Where the records of transaction data are created: its `origin`, else the nearest `partOf`
 * header's (a line is created with its header), as declared; `undefined` for anything else.
 * Each record is resolved once per model, its header's answer reused, so asking for every record
 * of a long chain walks it once; around a `partOf` cycle (C4V-MD-007) each record takes the
 * nearest origin along the cycle.
 */
export function recordOrigin(model: CompanyModel, object: DataKey): LandscapeKey | undefined {
  let memo = ORIGINS.get(model);
  if (memo === undefined) {
    memo = new Map();
    ORIGINS.set(model, memo);
  }
  const known = memo.get(object);
  if (known !== undefined) return known ?? undefined;
  // The chain up to a record already resolved, its end or a record seen again.
  const chain: TransactionData[] = [];
  const position = new Map<DataKey, number>();
  let tail: LandscapeKey | null = null;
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
    const element: ModelElement | undefined = model.elements[key];
    if (element?.kind !== "transactionData") break;
    position.set(key, chain.length);
    chain.push(element);
    key = element.partOf;
  }
  let end = chain.length;
  if (cycleStart !== undefined) {
    // Around the cycle: the first origin at or after each record, walking it twice backwards.
    const cycle = chain.slice(cycleStart);
    const resolved: (LandscapeKey | null)[] = [];
    let next: LandscapeKey | null = null;
    for (let at = 2 * cycle.length - 1; at >= 0; at--) {
      next = (cycle[at % cycle.length] as TransactionData).origin ?? next;
      if (at < cycle.length) resolved[at] = next;
    }
    for (const [at, record] of cycle.entries()) memo.set(record.key, resolved[at] ?? null);
    tail = resolved[0] ?? null;
    end = cycleStart;
  }
  for (let at = end - 1; at >= 0; at--) {
    const record = chain[at] as TransactionData;
    tail = record.origin ?? tail;
    memo.set(record.key, tail);
  }
  if (!memo.has(object)) memo.set(object, null);
  return memo.get(object) ?? undefined;
}

function headerOf(model: CompanyModel, object: DataKey): DataKey | undefined {
  const element = model.elements[object];
  if (element?.kind !== "transactionData") return undefined;
  const header = element.partOf === undefined ? undefined : model.elements[element.partOf];
  return header?.kind === "transactionData" ? header.key : undefined;
}

/**
 * `true` if `path` starts at `object` or one of its `partOf` ancestors (`ancestorsOf`): the
 * starts C4V-KPI-004 accepts for a measure over `object`. `false` for a path that does not
 * resolve (`fieldPathReach`).
 */
export function pathStartsAt(model: CompanyModel, path: DataPath, object: DataKey): boolean {
  const reach = fieldPathReach(model, path);
  return reach !== undefined && ancestorsOf(model, object).includes(reach.start);
}

/** The statement of a measure that holds a field path (spec 1.1). */
export type MeasurePathKeyword = "time" | "by" | "where" | "unit";

/** One field path of a measure with the statement that holds it. */
export interface MeasurePath {
  readonly keyword: MeasurePathKeyword;
  readonly path: DataPath;
}

/**
 * Every field path of a measure, in statement order: `time`, the `by` paths, the `where` paths and
 * the `unit` path.
 */
export function measurePaths(measure: Measure): MeasurePath[] {
  return [
    ...(measure.time === undefined ? [] : [{ keyword: "time" as const, path: measure.time }]),
    ...measure.by.map((path) => ({ keyword: "by" as const, path })),
    ...measure.where.map(({ path }) => ({ keyword: "where" as const, path })),
    ...(measure.unitPath === undefined
      ? []
      : [{ keyword: "unit" as const, path: measure.unitPath }]),
  ];
}

/**
 * A field path as the DSL writes it (spec 1.1): the start field by its object's path, then each
 * hop's field id after `->` (`["field:rechnung.kunde", "field:kunde.branche"]` →
 * `rechnung.kunde -> branche`). A line's header start is written in its `<header>.<field>` form.
 */
export function fieldPathText(path: DataPath): string {
  return path
    .map((key, index) => {
      const fieldPath = key.slice(key.indexOf(":") + 1);
      return index === 0 ? fieldPath : fieldPath.slice(fieldPath.lastIndexOf(".") + 1);
    })
    .join(" -> ");
}

/**
 * A `where` filter as the DSL writes it (spec 1.1): `rechnung.art not in "IC", "GU"`, each value
 * in quotes, with the escapes of spec §2.
 */
export function measureFilterText(filter: MeasureFilter): string {
  const operator = filter.operator === "notIn" ? "not in" : "in";
  const values = filter.values.map((value) => `"${value.replace(/[\\"]/g, (c) => `\\${c}`)}"`);
  return `${fieldPathText(filter.path)} ${operator} ${values.join(", ")}`;
}

/** Field paths segment by segment; a prefix first. */
export function compareFieldPaths(a: DataPath, b: DataPath): number {
  for (let at = 0; at < Math.min(a.length, b.length); at++) {
    const order = compareElementKeys(a[at] as FieldKey, b[at] as FieldKey);
    if (order !== 0) return order;
  }
  return a.length - b.length;
}
