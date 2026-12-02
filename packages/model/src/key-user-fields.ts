import { type EditOperationOf, elementFieldKind, type InterviewOperation } from "./edit";
import { parseElementKey } from "./keys";
import type { CompanyModel, ModelElement } from "./model";

// ADR-0041's key-user field exception on a compiled model: which field
// operations a key user may send and whose data their targets are. The server's authorization
// (`apps/server/src/write/maintained-by.ts`) and the interview's draft tools
// (`packages/mcp`) ask the same questions, so the answers live here once.

/** A key-user field operation of ADR-0041: `addField`, or `setElementField` on a field. */
export type KeyUserFieldOperation =
  | EditOperationOf<"addField">
  | EditOperationOf<"setElementField">;

/**
 * The fields of a key user's `addField` (ADR-0041 "Which operations and attributes"): the id, the
 * display name, the meaning, the code list, the aliases and the caveats; never `type`,
 * `keyField`, `unit`, `unitField` or `references`.
 */
export const KEYUSER_ADD_FIELD: ReadonlySet<string> = new Set([
  "op",
  "data",
  "id",
  "name",
  "description",
  "values",
  "aliases",
  "caveats",
]);

/**
 * The fields of a key user's `setElementField` on an existing field (ADR-0041): its meaning, its
 * code list, its aliases and its caveats; never its display name, `type`, `keyField`, `unit`,
 * `unitField` or `references`.
 */
export const KEYUSER_SET_FIELD: ReadonlySet<string> = new Set([
  "op",
  "element",
  "description",
  "values",
  "aliases",
  "caveats",
]);

/**
 * The operation as a key-user field operation of ADR-0041: an `addField`, or a `setElementField`
 * whose key addresses a field, that sets only what a key user may (`KEYUSER_ADD_FIELD`,
 * `KEYUSER_SET_FIELD`). The check reads the operation's own fields, never a re-plan. `undefined`
 * for every other operation, and for one that sets an attribute that stays with IT.
 */
export function keyUserFieldOperation(
  operation: InterviewOperation,
): KeyUserFieldOperation | undefined {
  const allowed =
    operation.op === "addField"
      ? KEYUSER_ADD_FIELD
      : operation.op === "setElementField" && elementFieldKind(operation.element) === "field"
        ? KEYUSER_SET_FIELD
        : undefined;
  if (allowed === undefined) return undefined;
  const set = Object.entries(operation)
    .filter(([, value]) => value !== undefined)
    .map(([key]) => key);
  if (!set.every((key) => allowed.has(key))) return undefined;
  return operation as KeyUserFieldOperation;
}

function elementOf(model: CompanyModel, key: string): ModelElement | undefined {
  return (model.elements as Readonly<Record<string, ModelElement | undefined>>)[key];
}

/** Declared in a `catalog/` file, not in a department's (no `local` data, ADR-0041). */
function inCatalog(element: ModelElement): boolean {
  const [root, ...rest] = element.provenance.file.split("/");
  return root === "catalog" && rest.length > 0 && element.provenance.department === undefined;
}

/** What the field-holder questions read from a model, built once per model (never changed). */
interface HolderIndex {
  /** The master-data objects with explicit groups (then they have no implicit group, spec §8). */
  readonly grouped: ReadonlySet<string>;
  /** The org keys of the departments whose own process steps write each record, by record. */
  readonly writers: ReadonlyMap<string, readonly string[]>;
  /** `writingDepartments` per transaction data, filled as the chains are resolved. */
  readonly resolved: Map<string, readonly string[]>;
}

const INDEXES = new WeakMap<CompanyModel, HolderIndex>();

function holderIndex(model: CompanyModel): HolderIndex {
  const known = INDEXES.get(model);
  if (known !== undefined) return known;
  const grouped = new Set<string>();
  const writers = new Map<string, string[]>();
  for (const element of Object.values(model.elements) as ModelElement[]) {
    if (element.kind === "attributeGroup") grouped.add(element.parent);
    else if (element.kind === "process") {
      for (const written of new Set(element.steps.flatMap((step) => step.writes))) {
        const list = writers.get(written);
        if (list === undefined) writers.set(written, [element.department]);
        else list.push(element.department);
      }
    }
  }
  const index: HolderIndex = { grouped, writers, resolved: new Map() };
  INDEXES.set(model, index);
  return index;
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Department ids of org keys (`org:vertrieb` → `vertrieb`), sorted, each once. */
function departmentIds(keys: readonly string[]): string[] {
  const ids = new Set<string>();
  for (const key of keys) {
    const parsed = parseElementKey(key);
    const id =
      parsed?.namespace === "org" && parsed.segments.length === 1 ? parsed.segments[0] : undefined;
    if (id !== undefined) ids.add(id);
  }
  return [...ids].sort(compareStrings);
}

/**
 * Two sorted lists of ids merged, each id once, in one pass (never sorted again): `b` itself when
 * `a` adds nothing to it, so a chain whose records add no writer shares one list.
 */
function mergeSorted(a: readonly string[], b: readonly string[]): readonly string[] {
  if (a.length === 0) return b;
  if (b.length === 0) return a;
  const merged: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    const x = a[i];
    const y = b[j];
    const order = x === undefined ? 1 : y === undefined ? -1 : compareStrings(x, y);
    if (order <= 0) {
      merged.push(x as string);
      i++;
      if (order === 0) j++;
    } else {
      merged.push(y as string);
      j++;
    }
  }
  return merged.length === b.length ? b : merged;
}

/**
 * The department ids whose own process steps write transaction data `data` or, through its
 * `partOf` chain, one of its headers (a step writing a header writes its lines, ADR-0040 §7),
 * sorted. Reading, carrying or the `origin` do not count (ADR-0041). Each record is resolved once
 * per model, its header's answer reused: one walk per chain, also for a long one; the records of
 * a `partOf` cycle (C4V-MD-007) share the cycle's writers.
 */
function writingDepartments(model: CompanyModel, data: string): string[] {
  const index = holderIndex(model);
  // A record's own writers, sorted once; a record without writers sorts nothing.
  const own = (key: string): readonly string[] => {
    const writers = index.writers.get(key);
    return writers === undefined ? [] : departmentIds(writers);
  };
  // The chain from `data` up to a record already resolved, its end or a record seen again.
  const chain: string[] = [];
  const position = new Map<string, number>();
  let tail: readonly string[] = [];
  let cycleStart: number | undefined;
  for (let key: string | undefined = data; key !== undefined; ) {
    const done = index.resolved.get(key);
    if (done !== undefined) {
      tail = done;
      break;
    }
    const seen = position.get(key);
    if (seen !== undefined) {
      cycleStart = seen;
      break;
    }
    const element = elementOf(model, key);
    if (element?.kind !== "transactionData") break;
    position.set(key, chain.length);
    chain.push(key);
    key = element.partOf;
  }
  let end = chain.length;
  if (cycleStart !== undefined) {
    let shared: readonly string[] = [];
    for (const key of chain.slice(cycleStart)) shared = mergeSorted(own(key), shared);
    for (const key of chain.slice(cycleStart)) index.resolved.set(key, shared);
    tail = shared;
    end = cycleStart;
  }
  for (let at = end - 1; at >= 0; at--) {
    tail = mergeSorted(own(chain[at] as string), tail);
    index.resolved.set(chain[at] as string, tail);
  }
  return [...(index.resolved.get(data) ?? [])];
}

/**
 * The department ids whose data a field holder is (ADR-0041 "Which data"), on `model`: a catalog
 * attribute group by its `maintainedBy`, a catalog master-data object without groups by its
 * object-level `maintainedBy` (its implicit group), catalog transaction data by the departments
 * whose own process steps write it or a header of it. Sorted; empty for anything else (a local
 * object, an object with groups at object level, an unknown key).
 */
export function fieldHolderDepartments(model: CompanyModel, holder: string): string[] {
  const element = elementOf(model, holder);
  if (element === undefined || !inCatalog(element)) return [];
  switch (element.kind) {
    case "attributeGroup":
      return departmentIds(element.maintainedBy);
    case "masterData":
      return holderIndex(model).grouped.has(element.key) ? [] : departmentIds(element.maintainedBy);
    case "transactionData":
      return writingDepartments(model, element.key);
    default:
      return [];
  }
}

/**
 * The department ids whose data a field operation's target is, on `model` (the files the
 * operation is planned on, never the batch's result, ADR-0041): an `addField`'s `data`, a
 * `setElementField`'s field by the group it is declared in (else its object). Sorted; empty when
 * the field is not declared in the catalog or its holder is nobody's.
 *
 * `declaredOn` is where a field that `model` lacks is looked up (on a change proposal: its head,
 * where an earlier save added the field, while `model` is its merge base). Only the field's
 * holder comes from there; whose data the holder is, is read on `model`, and a field `model`
 * declares keeps its holder there.
 */
export function fieldOperationDepartments(
  model: CompanyModel,
  operation: KeyUserFieldOperation,
  declaredOn?: CompanyModel,
): string[] {
  if (operation.op === "addField") return fieldHolderDepartments(model, operation.data);
  const field =
    elementOf(model, operation.element) ??
    (declaredOn === undefined ? undefined : elementOf(declaredOn, operation.element));
  if (field?.kind !== "field" || !inCatalog(field)) return [];
  return fieldHolderDepartments(model, field.group ?? field.parent);
}
