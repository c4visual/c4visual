/**
 * "In den Katalog übernehmen" (web-review-queue-promote, LocalElements design): what the promote
 * dialog offers for a local element and the `promoteLocal` batch it sends (ADR-0022, spec §14
 * step 6). Pure functions of the compiled model and the review queue; nothing imports React.
 *
 * The planner (`planPromoteLocal` of `@c4visual/dsl`) stays the authority: the dialog picks the
 * target file and a free id the way the planner would, as far as the model shows them, and an id
 * the planner finds taken anyway (a declaration the model cannot see) comes back
 * as `id_taken` (collision) or `invalid_id` (reserved/malformed), with its suggestion.
 * No `@c4visual/dsl` here: it would put Langium into the page's
 * chunk.
 */
import { isWorkspaceFilePath } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DataKey,
  DSL_RESERVED_WORDS,
  type ElementKey,
  type InterfaceKey,
  type LandscapeKey,
  type Namespace,
  type OrgKey,
  type PromoteLocal,
  parseElementKey,
  type SourceRange,
} from "@c4visual/model";
import {
  type LocalElement,
  type LocalElementKind,
  type LocalReviewItem,
  type LocalReviewQueue,
  ownerOf,
  within,
} from "./local-elements";

/** The kinds a promote moves, as the catalog files group them. */
export type PromotedKind = "system" | "interface" | "data";

/**
 * The catalog file of a kind when no catalog file declares one yet: the planner's
 * `DEFAULT_CATALOG_FILES` (the example's names).
 */
export const DEFAULT_CATALOG_FILES: Readonly<Record<PromotedKind, string>> = {
  system: "catalog/systems.c4v",
  interface: "catalog/interfaces.c4v",
  data: "catalog/masterdata.c4v",
};

/** The key a local element's declaration may take: what `promoteLocal` accepts as `local`. */
export type PromotableKey = LandscapeKey | InterfaceKey | DataKey;

export function promotedKind(kind: LocalElementKind): PromotedKind {
  return kind === "system" ? "system" : kind === "interface" ? "interface" : "data";
}

function kindOf(kind: string): PromotedKind | undefined {
  if (kind === "system" || kind === "interface") return kind;
  return kind === "masterData" || kind === "transactionData" ? "data" : undefined;
}

/** Compares in UTF-16 code units, as the server sorts paths. */
function comparePaths(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A `catalog/**\/*.c4v` workspace path: a target the planner accepts. */
export function isCatalogFile(path: string): boolean {
  return isWorkspaceFilePath(path) && path.startsWith("catalog/") && path.endsWith(".c4v");
}

/** Top-level declarations: no parent and outside the departments' folders. */
function topLevel(element: { readonly provenance: { readonly department?: OrgKey } }, key: string) {
  return element.provenance.department === undefined && parseElementKey(key)?.segments.length === 1;
}

/**
 * The catalog files the model shows (every `catalog/**\/*.c4v` that declares an element), sorted
 * by path, with the kind's default file added when no file declares one of the kind yet.
 */
export function catalogFiles(model: CompanyModel, kind: PromotedKind): readonly string[] {
  const files = new Set<string>();
  for (const element of Object.values(model.elements)) {
    if (isCatalogFile(element.provenance.file)) files.add(element.provenance.file);
  }
  files.add(defaultCatalogFile(model, kind));
  return [...files].sort(comparePaths);
}

/**
 * The planner's default file of a kind: the catalog file that declares the most top-level
 * elements of it (systems; interfaces; masterData and transactionData; ties: the first path),
 * else `DEFAULT_CATALOG_FILES`.
 */
export function defaultCatalogFile(model: CompanyModel, kind: PromotedKind): string {
  const counts = new Map<string, number>();
  for (const [key, element] of Object.entries(model.elements)) {
    const file = element.provenance.file;
    if (kindOf(element.kind) !== kind || !topLevel(element, key) || !isCatalogFile(file)) continue;
    counts.set(file, (counts.get(file) ?? 0) + 1);
  }
  let best: { file: string; count: number } | undefined;
  for (const [file, count] of [...counts].sort(([a], [b]) => comparePaths(a, b))) {
    if (best === undefined || count > best.count) best = { file, count };
  }
  return best?.file ?? DEFAULT_CATALOG_FILES[kind];
}

/**
 * The ids a promoted element of `namespace` cannot take, as far as the model shows them: the
 * top-level declarations of the namespace and, for `element`, the departments (C4V-ID-003).
 */
export function takenCatalogIds(model: CompanyModel, namespace: Namespace): Set<string> {
  const taken = new Set<string>();
  for (const [key, element] of Object.entries(model.elements)) {
    const parsed = parseElementKey(key);
    if (parsed === undefined || parsed.segments.length !== 1) continue;
    const [id] = parsed.segments;
    if (id === undefined) continue;
    if (parsed.namespace === namespace && topLevel(element, key)) taken.add(id);
    else if (namespace === "element" && element.kind === "department") taken.add(id);
  }
  return taken;
}

/** `id` when it is free, else the planner's suggestion for it: `id_2`, `id_3`, … */
export function freeId(id: string, taken: ReadonlySet<string>): string {
  if (!taken.has(id)) return id;
  for (let suffix = 2; ; suffix++) {
    const candidate = `${id}_${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** The local's own id: `lieferantenbewertung` of `element:einkauf.lieferantenbewertung`. */
export function localIdOf(key: string): string {
  const segments = parseElementKey(key)?.segments ?? [];
  return segments[segments.length - 1] ?? "";
}

/** The key the local element gets in the catalog: `element:<id>`. */
export function promotedKey(local: ElementKey, id: string): ElementKey {
  const namespace = parseElementKey(local)?.namespace ?? "element";
  return `${namespace}:${id}` as ElementKey;
}

/** A DSL identifier, as the edit schema accepts one. */
export function isIdentifier(id: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(id);
}

/** The other local elements of the queue that a promote of `item` concerns. */
export interface RelatedLocals {
  /**
   * Locals the element (or one of its parts or fields) refers to, and the locals those refer to
   * in turn: the catalog must not refer to local elements (`depends_on_local`), so they are
   * offered along and checked by default. In the queue's order.
   */
  readonly requires: readonly LocalReviewItem[];
  /**
   * Locals that refer to the element (an interface on a local system): they may come along;
   * otherwise they stay local and refer to the catalog element. In the queue's order.
   */
  readonly dependents: readonly LocalReviewItem[];
  /**
   * Locals a dependent refers to (also through another local) that are neither required nor
   * dependents themselves (the other local system of an interface): a dependent comes along only
   * with them, as the planner refuses a catalog element that refers to a local one. In the
   * queue's order.
   */
  readonly needed: readonly LocalReviewItem[];
  /**
   * For the element and each related local, the related locals (and the element) it refers to:
   * the batch promotes each one after them (`promoteOperations`), and checking one checks what
   * it refers to (`toggleAlong`).
   */
  readonly refersTo: ReadonlyMap<ElementKey, ReadonlySet<ElementKey>>;
}

/**
 * Whether `from` (or one of its parts or fields) refers to `to` (or one of its parts): one of
 * the elements that refer to `to` belongs to `from` (`ownerOf`).
 */
function refers(from: LocalReviewItem, to: LocalReviewItem): boolean {
  const key = from.element.key;
  return to.references.some((reference) => within(ownerOf(reference), key));
}

/**
 * The keys of the locals of `others` that `from` refers to, also through another local: what the
 * planner's `depends_on_local` asks to reach the catalog first (any department-scoped element the
 * declaration or one of its parts and fields names).
 */
function reachable(
  from: readonly LocalReviewItem[],
  others: readonly LocalReviewItem[],
): Set<ElementKey> {
  const found = new Set<ElementKey>();
  const open = [...from];
  for (let current = open.pop(); current !== undefined; current = open.pop()) {
    for (const other of others) {
      if (!found.has(other.element.key) && refers(current, other)) {
        found.add(other.element.key);
        open.push(other);
      }
    }
  }
  return found;
}

/** The locals of the queue related to `item`, each once, in the queue's order. */
export function relatedLocals(queue: LocalReviewQueue, item: LocalReviewItem): RelatedLocals {
  const key = item.element.key;
  const others = queue.groups
    .flatMap((group) => group.items)
    .filter((other) => other.element.key !== key);
  // Everything the element needs in the catalog first, also through another local.
  const required = reachable([item], others);
  const requires = others.filter((other) => required.has(other.element.key));
  const dependents = others.filter(
    (other) => !required.has(other.element.key) && refers(other, item),
  );
  const dependentKeys = new Set(dependents.map((other) => other.element.key));
  const forDependents = reachable(dependents, others);
  const needed = others.filter(
    (other) =>
      forDependents.has(other.element.key) &&
      !required.has(other.element.key) &&
      !dependentKeys.has(other.element.key),
  );
  const related = [item, ...requires, ...dependents, ...needed];
  const refersTo = new Map<ElementKey, ReadonlySet<ElementKey>>(
    related.map((from) => [
      from.element.key,
      new Set(related.filter((to) => to !== from && refers(from, to)).map((to) => to.element.key)),
    ]),
  );
  return { requires, dependents, needed, refersTo };
}

/** `key` and every related local it refers to, also through another one, without the element. */
function closure(
  key: ElementKey,
  edges: (key: ElementKey) => Iterable<ElementKey>,
  element: ElementKey,
): Set<ElementKey> {
  const found = new Set<ElementKey>([key]);
  const open = [key];
  for (let current = open.pop(); current !== undefined; current = open.pop()) {
    for (const next of edges(current)) {
      if (next !== element && !found.has(next)) {
        found.add(next);
        open.push(next);
      }
    }
  }
  return found;
}

/**
 * The locals to promote along after a checkbox changed, so that the batch can plan: checking one
 * checks every related local it refers to (a dependent interface's other local system);
 * unchecking one unchecks every checked local that refers to it.
 */
export function toggleAlong(
  related: RelatedLocals,
  element: ElementKey,
  along: ReadonlySet<ElementKey>,
  key: ElementKey,
  checked: boolean,
): ReadonlySet<ElementKey> {
  const next = new Set(along);
  if (checked) {
    for (const other of closure(key, (from) => related.refersTo.get(from) ?? [], element)) {
      next.add(other);
    }
    return next;
  }
  const referredBy = (to: ElementKey) =>
    [...related.refersTo].filter(([, targets]) => targets.has(to)).map(([from]) => from);
  for (const other of closure(key, referredBy, element)) next.delete(other);
  return next;
}

/**
 * `list` with each item after the items of the list it refers to, else in the list's order (a
 * cycle keeps it: the planner refuses that batch anyway).
 */
function dependencyOrder(
  list: readonly LocalReviewItem[],
  refersTo: RelatedLocals["refersTo"],
): LocalReviewItem[] {
  const ordered: LocalReviewItem[] = [];
  const done = new Set<ElementKey>();
  const pending = [...list];
  const inList = new Set<ElementKey>(list.map((item) => item.element.key));
  while (pending.length > 0) {
    const ready = pending.findIndex((item) =>
      [...(refersTo.get(item.element.key) ?? [])].every((key) => !inList.has(key) || done.has(key)),
    );
    const [next] = pending.splice(ready === -1 ? 0 : ready, 1);
    if (next === undefined) break;
    ordered.push(next);
    done.add(next.element.key);
  }
  return ordered;
}

/** The dialog's input. */
export interface PromoteForm {
  /** The chosen catalog file, or the typed path of a new one. */
  readonly file: string;
  /** The id in the catalog, as typed. */
  readonly id: string;
  /** The related locals to promote along, by key. */
  readonly along: ReadonlySet<ElementKey>;
}

/**
 * The dialog as it opens: the kind's default file, the local's id or, when it is taken in the
 * catalog, the free one the planner would suggest, and the locals the element requires checked.
 */
export function initialPromoteForm(
  model: CompanyModel,
  item: LocalReviewItem,
  related: RelatedLocals,
): PromoteForm {
  const { element } = item;
  const namespace = parseElementKey(element.key)?.namespace ?? "element";
  return {
    file: defaultCatalogFile(model, promotedKind(element.kind)),
    id: freeId(localIdOf(element.key), takenCatalogIds(model, namespace)),
    along: new Set(related.requires.map((other) => other.element.key)),
  };
}

/**
 * What the form's id field says: free, taken (with the free one), no identifier, or a reserved
 * DSL word (spec §2), which the edit schema refuses as an id.
 */
export type PromoteIdState =
  | { readonly status: "free" }
  | { readonly status: "taken"; readonly suggestion: string }
  | { readonly status: "invalid" }
  | { readonly status: "reserved" };

const RESERVED: ReadonlySet<string> = new Set(DSL_RESERVED_WORDS);

export function promoteIdState(model: CompanyModel, local: ElementKey, id: string): PromoteIdState {
  if (!isIdentifier(id)) return { status: "invalid" };
  if (RESERVED.has(id)) return { status: "reserved" };
  const taken = takenCatalogIds(model, parseElementKey(local)?.namespace ?? "element");
  return taken.has(id) ? { status: "taken", suggestion: freeId(id, taken) } : { status: "free" };
}

/** The batch of a promote, and where the element itself stands in it. */
export interface PromoteBatch {
  /**
   * The required locals first (the element's own references must reach the catalog before it
   * does), then the element with the form's file and id, then the dependents that come along
   * and the locals they need; among the required and among the others, each after the ones it
   * refers to, since the
   * planner plans each operation on what the ones before it left. The others keep their id
   * unless it is taken (then the free one), and the planner's file.
   */
  readonly operations: readonly PromoteLocal[];
  /** Index of the element's own operation. */
  readonly index: number;
}

export function promoteOperations(
  model: CompanyModel,
  item: LocalReviewItem,
  related: RelatedLocals,
  form: PromoteForm,
): PromoteBatch {
  const taken = new Map<Namespace, Set<string>>();
  const takenIn = (key: ElementKey) => {
    const namespace = parseElementKey(key)?.namespace ?? "element";
    let ids = taken.get(namespace);
    if (ids === undefined) {
      ids = takenCatalogIds(model, namespace);
      taken.set(namespace, ids);
    }
    return ids;
  };
  takenIn(item.element.key).add(form.id);
  const along = (other: LocalReviewItem): PromoteLocal => {
    const key = other.element.key as PromotableKey;
    const ids = takenIn(key);
    const own = localIdOf(key);
    const id = freeId(own, ids);
    ids.add(id);
    return id === own ? { op: "promoteLocal", local: key } : { op: "promoteLocal", local: key, id };
  };
  const chosen = (list: readonly LocalReviewItem[]) =>
    dependencyOrder(
      list.filter((other) => form.along.has(other.element.key)),
      related.refersTo,
    );
  const before = chosen(related.requires).map(along);
  const own: PromoteLocal = {
    op: "promoteLocal",
    local: item.element.key as PromotableKey,
    file: form.file,
    id: form.id,
  };
  // A needed local does not refer to the element (it would be a dependent): it goes after the
  // element, ordered with the dependents.
  const after = chosen([...related.dependents, ...related.needed]).map(along);
  return { operations: [...before, own, ...after], index: before.length };
}

/**
 * Whether the local declaration states its `owner` (the model defaults it to the department):
 * an `owner` statement inside `range` of the file's text. Without one the promote writes
 * `owner <department>`, so the owner the model defaulted to stays.
 */
export function declaresOwner(text: string, range: SourceRange): boolean {
  const lines = text.split(/\r?\n/).slice(range.start.line + 1, range.end.line + 1);
  return lines.some((line) => /^\s*owner\s/.test(line));
}

/** Whether the element has an owner at all (transaction data has none). */
export function hasOwner(element: LocalElement): boolean {
  return element.kind !== "transactionData";
}
