import {
  MAX_REVIEW_ADDED_ELEMENTS,
  MAX_REVIEW_ADDED_FIELD_JSON,
  MAX_REVIEW_ADDED_FIELDS,
  MAX_REVIEW_ADDED_JSON,
  type ReviewAddedElement,
  type ReviewAddedElements,
  ReviewAddedField,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DiffEntry,
  type DiffValue,
  type ElementKey,
  elementReferences,
  isElementKey,
  type ModelElement,
} from "@c4visual/model";

type RecordValue = Readonly<Record<string, unknown>>;
function record(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
const HEADER_FIELDS = new Set(["key", "kind", "id", "name", "provenance"]);

/** Copy only bounded JSON; omit actual source provenance at every depth, never string-slice facts. */
function clean(value: unknown, depth = 0, budget = { nodes: 256 }): DiffValue | undefined {
  if (depth > 8 || --budget.nodes < 0) return undefined;
  if (typeof value === "string")
    return value.length <= MAX_REVIEW_ADDED_FIELD_JSON ? value : undefined;
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (Array.isArray(value)) {
    if (value.length > 256) return undefined;
    const result: DiffValue[] = [];
    for (const item of value) {
      const next = clean(item, depth + 1, budget);
      if (next === undefined) return undefined;
      result.push(next);
    }
    return result;
  }
  if (!record(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length > 256) return undefined;
  const result: [string, DiffValue][] = [];
  for (const key of keys.sort()) {
    const item = value[key];
    if (
      item === undefined ||
      (key === "provenance" && record(item) && "file" in item && "range" in item)
    )
      continue;
    if (key.length > 256) return undefined;
    const next = clean(item, depth + 1, budget);
    if (next === undefined) return undefined;
    result.push([key, next]);
  }
  return Object.fromEntries(result);
}

/** Same compared "to" model as diff/names; carries no provenance and makes every omission explicit. */
export function reviewAddedElements(
  model: CompanyModel,
  added: readonly DiffEntry[],
): ReviewAddedElements {
  const items: ReviewAddedElement[] = [];
  let truncated = false;
  // Exact JSON accounting; false is one character longer than true, so later flags stay in budget.
  let size = JSON.stringify({ items: [], truncated: false }).length;
  const elements = model.elements as Readonly<Record<string, unknown>>;
  for (let index = 0; index < added.length; index++) {
    const entry = added[index];
    if (entry === undefined) continue;
    if (items.length === MAX_REVIEW_ADDED_ELEMENTS) {
      truncated = true;
      break;
    }
    const element = Object.hasOwn(elements, entry.key) ? elements[entry.key] : undefined;
    if (!record(element) || entry.key.length > MAX_REVIEW_ADDED_JSON) {
      truncated = true;
      continue;
    }
    const item: ReviewAddedElement = { key: entry.key, fields: [], truncated: false };
    const overhead = JSON.stringify(item).length + (items.length > 0 ? 1 : 0);
    if (size + overhead > MAX_REVIEW_ADDED_JSON) {
      truncated = true;
      continue;
    }
    size += overhead;
    items.push(item);
    let candidates = 0;
    const add = (path: string[], value: unknown): boolean => {
      if (
        value === undefined ||
        (Array.isArray(value) && value.length === 0) ||
        (record(value) && Object.keys(value).length === 0)
      )
        return true;
      if (
        ++candidates > MAX_REVIEW_ADDED_FIELDS * 2 ||
        item.fields.length === MAX_REVIEW_ADDED_FIELDS
      ) {
        item.truncated = true;
        return false;
      }
      const copied = clean(value);
      if (copied === undefined) {
        item.truncated = true;
        return true;
      }
      const field = ReviewAddedField.safeParse({ path, value: copied });
      if (!field.success) {
        item.truncated = true;
        return true;
      }
      const cost = JSON.stringify(field.data).length + (item.fields.length > 0 ? 1 : 0);
      if (size + cost > MAX_REVIEW_ADDED_JSON) {
        item.truncated = true;
        return true;
      }
      item.fields.push(field.data);
      size += cost;
      return true;
    };
    outer: for (const key of Object.keys(element).sort()) {
      if (HEADER_FIELDS.has(key)) continue;
      const value = element[key];
      if (key === "properties" && record(value)) {
        for (const property of Object.keys(value).sort())
          if (!add([key, property], value[property])) break outer;
      } else if ((key === "steps" || key === "lanes") && Array.isArray(value)) {
        const counts = new Map<string, number>();
        for (const nested of value) {
          if (!record(nested) || typeof nested.id !== "string") {
            item.truncated = true;
            continue;
          }
          const count = (counts.get(nested.id) ?? 0) + 1;
          counts.set(nested.id, count);
          const id = count === 1 ? nested.id : `${nested.id}#${count}`;
          for (const field of Object.keys(nested).sort()) {
            if (field === "id" || field === "provenance") continue;
            if (!add([key, id, field], nested[field])) break outer;
          }
        }
      } else if (!add([key], value)) break;
    }
  }
  return { items, truncated };
}

/**
 * The elements that the added elements' carried reference fields name, sorted: the model's typed
 * references (`elementReferences`, the one list of reference fields), so free text that resembles
 * a key triggers no lookup. Only fields the bounded carrier kept count, so the names stay bounded.
 */
export function addedElementReferences(
  model: CompanyModel,
  snapshots: ReviewAddedElements,
): ElementKey[] {
  const keys = new Set<ElementKey>();
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  for (const item of snapshots.items) {
    const element = Object.hasOwn(elements, item.key) ? elements[item.key] : undefined;
    if (element === undefined) continue;
    const carried = new Set(item.fields.map((field) => pathText(field.path)));
    for (const { path, key } of elementReferences(element))
      if (isElementKey(key) && carried.has(pathText(path))) keys.add(key);
  }
  return [...keys].sort();
}

/** A field path as one text; a step's or lane's repeated id (`id#2` in the carrier) as its id. */
function pathText([field, id, ...rest]: readonly string[]): string {
  const nested = (field === "steps" || field === "lanes") && id !== undefined;
  return JSON.stringify([field, nested ? id.replace(/#\d+$/, "") : id, ...rest]);
}
