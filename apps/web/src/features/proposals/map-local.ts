/**
 * "Vorhandenem Element zuordnen" (web-review-queue-map, LocalElements design): what the map dialog
 * offers for a local element and the `mapLocal` it sends (ADR-0022, spec §14 step 7). Pure
 * functions of the compiled model and the review queue; nothing imports React.
 *
 * The planner (`planMapLocal` of `@c4visual/dsl`) stays the authority: the dialog offers the
 * catalog elements the planner accepts as a target and lists the references it rewrites as far as
 * the model shows them; a refusal (`part_references`, `shadowed_reference`, …) comes back from
 * the preview. No `@c4visual/dsl` here: it would put Langium into the page's chunk.
 */
import {
  type CompanyModel,
  compareElementKeys,
  type ElementKey,
  type MapLocal,
  type ModelElement,
  parseElementKey,
} from "@c4visual/model";
import type { LocalElement, LocalReviewItem } from "./local-elements";
import type { PromotableKey } from "./promote-local";

/** A top-level declaration outside the departments' folders: what the planner maps onto. */
function isCatalogDeclaration(element: ModelElement): boolean {
  return (
    element.provenance.department === undefined &&
    parseElementKey(element.key)?.segments.length === 1
  );
}

/**
 * The elements `local` may map onto: the top-level catalog declarations of its kind (a local
 * system onto a catalog system, local master data onto catalog master data, …), by name, then
 * key, with `locale`'s collation.
 */
export function mapTargets(
  model: CompanyModel,
  local: LocalElement,
  locale: string,
): readonly ModelElement[] {
  const collator = new Intl.Collator(locale);
  return Object.values(model.elements)
    .filter(
      (element) =>
        element.kind === local.kind && element.key !== local.key && isCatalogDeclaration(element),
    )
    .sort((a, b) => collator.compare(a.name, b.name) || compareElementKeys(a.key, b.key));
}

/**
 * The target the dialog opens with: the catalog element C4V-LOC-002 names as similar, when it is
 * one of `targets`; otherwise none (the Expert picks one).
 */
export function initialMapTarget(
  item: LocalReviewItem,
  targets: readonly ModelElement[],
): ElementKey | undefined {
  const similar = item.similar;
  return similar !== undefined && targets.some((target) => target.key === similar)
    ? similar
    : undefined;
}

/** The operation of a map. */
export function mapOperation(local: ElementKey, target: ElementKey): MapLocal {
  return { op: "mapLocal", local: local as PromotableKey, target: target as PromotableKey };
}

/** One place that refers to the local element, as the map rewrites it. */
export interface RewrittenReference {
  /** The element whose field refers to the local one. */
  readonly element: ModelElement;
  /**
   * The field, as the model's diff names it (`["uses"]`, `["target"]`, `["steps", "Task_x",
   * "system"]`): list items add no segment, steps and lanes add their id.
   */
  readonly path: readonly string[];
  /**
   * The list there names the target already: the map keeps it once (`uses mes, schichtplan` →
   * `uses mes`).
   */
  readonly kept: boolean;
  /**
   * A part of the local element (a module, a container, an attribute group) the field refers to.
   * The map drops the parts, so the planner refuses (`part_references`).
   */
  readonly part?: ElementKey;
}

/** The key itself or a part of it. */
function within(key: string, of: string): boolean {
  return key === of || key.startsWith(`${of}.`);
}

/** Lists keyed by an `id` (as the diff keys them): their items add the id to the path. */
const KEYED_LISTS: ReadonlySet<string> = new Set(["steps", "lanes"]);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether a list names `key`: as an item, or as the `target` of a usage. */
function names(list: readonly unknown[], key: string): boolean {
  return list.some((item) => item === key || (isRecord(item) && item.target === key));
}

/**
 * The fields of `element` that refer to `local` or one of its parts, each field once, in the
 * element's field order.
 */
function referencesIn(
  element: ModelElement,
  local: ElementKey,
  target: ElementKey | undefined,
): RewrittenReference[] {
  const found = new Map<string, RewrittenReference>();
  const add = (path: readonly string[], value: string, list: readonly unknown[] | undefined) => {
    const id = path.join(".");
    const part = value === local ? undefined : (value as ElementKey);
    const previous = found.get(id);
    // A field that names the local itself and one of its parts shows the part: that refuses.
    if (previous !== undefined && (previous.part !== undefined || part === undefined)) return;
    found.set(id, {
      element,
      path,
      kept: part === undefined && target !== undefined && list !== undefined && names(list, target),
      ...(part === undefined ? {} : { part }),
    });
  };
  const walk = (
    value: unknown,
    path: readonly string[],
    list: readonly unknown[] | undefined,
  ): void => {
    if (typeof value === "string") {
      if (within(value, local)) add(path, value, list);
    } else if (Array.isArray(value)) {
      const keyed = KEYED_LISTS.has(path.at(-1) ?? "");
      for (const item of value) {
        if (keyed && isRecord(item) && typeof item.id === "string") {
          walk(item, [...path, item.id], undefined);
        } else {
          walk(item, path, value);
        }
      }
    } else if (isRecord(value)) {
      for (const [name, field] of Object.entries(value)) {
        if (name === "provenance" || name === "id") continue;
        // A list item's record (a usage) keeps the list's path for its `target`.
        walk(field, list !== undefined && name === "target" ? path : [...path, name], list);
      }
    }
  };
  for (const [name, field] of Object.entries(element)) {
    if (name !== "key" && name !== "provenance") walk(field, [name], undefined);
  }
  return [...found.values()];
}

/**
 * The references the map rewrites: every field of the elements that refer to the local one (the
 * review queue's `references`), in their key order. `kept` needs the target; without one it is
 * `false` everywhere.
 */
export function rewrittenReferences(
  item: LocalReviewItem,
  target: ElementKey | undefined,
): readonly RewrittenReference[] {
  return item.references.flatMap((element) => referencesIn(element, item.element.key, target));
}

/**
 * How a reference to the local element reads where it stands: its id inside its own department
 * (`schichtplan`), its DSL path elsewhere (`produktion.schichtplan`); a part by its path from the
 * local (`schichtplan.export`) or the DSL path.
 */
export function localReferenceText(
  local: LocalElement,
  at: ModelElement,
  key?: ElementKey,
): string {
  const own = parseElementKey(local.key);
  const referred = parseElementKey(key ?? local.key);
  if (own === undefined || referred === undefined) return key ?? local.key;
  if (at.provenance.department !== local.provenance.department) return referred.path;
  return referred.segments.slice(own.segments.length - 1).join(".");
}
