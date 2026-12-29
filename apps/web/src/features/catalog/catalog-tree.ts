/**
 * The catalog tree of the Expert design ("Architektur"): the catalog's elements by group, then the
 * departments with the elements declared in their folders. Parts (modules, containers,
 * components) and attribute groups are left out; their element pages list them.
 */
import {
  type CompanyModel,
  compareElementKeys,
  type Department,
  type ElementKind,
  elementsOfKind,
  type ModelElement,
} from "@c4visual/model";

/**
 * The catalog groups in design order, with the element kinds each lists. External actors have their
 * own group right after the systems, so an actor never reads as a system.
 */
export const CATALOG_GROUPS = [
  { id: "organisation", kinds: ["company", "legalEntity", "site"] },
  { id: "systems", kinds: ["system"] },
  { id: "actors", kinds: ["actor"] },
  { id: "masterData", kinds: ["masterData"] },
  { id: "transactionData", kinds: ["transactionData"] },
  { id: "interfaces", kinds: ["interface"] },
  { id: "capabilities", kinds: ["capability"] },
  { id: "shopfloor", kinds: ["zone", "asset"] },
] as const satisfies readonly { readonly id: string; readonly kinds: readonly ElementKind[] }[];

export type CatalogGroupId = (typeof CATALOG_GROUPS)[number]["id"];

export interface CatalogGroup {
  readonly id: CatalogGroupId;
  readonly elements: readonly ModelElement[];
}

export interface CatalogDepartment {
  readonly department: Department;
  /** Declared in the department's folder: roles, processes, local elements, … */
  readonly elements: readonly ModelElement[];
  /** How many of them are `local` (shadow IT awaiting review). */
  readonly local: number;
}

export interface CatalogTree {
  readonly groups: readonly CatalogGroup[];
  readonly departments: readonly CatalogDepartment[];
}

const PARTS: ReadonlySet<ElementKind> = new Set<ElementKind>([
  "module",
  "container",
  "component",
  "attributeGroup",
  // A field belongs to its object (spec §8): never its own entry, never counted as `local`.
  "field",
]);

/**
 * The tree of `model`; elements sorted by name in `locale`, then by key. `isShown`: the kinds it lists and counts, all but those of an area that is switched
 * off (ADR-0055); a group without any is left out.
 */
export function catalogTree(
  model: CompanyModel,
  locale: string,
  isShown: (kind: ElementKind) => boolean = () => true,
): CatalogTree {
  const collator = new Intl.Collator(locale);
  const byName = (a: ModelElement, b: ModelElement) =>
    collator.compare(a.name, b.name) || compareElementKeys(a.key, b.key);
  const elements = Object.values(model.elements as Readonly<Record<string, ModelElement>>).filter(
    ({ kind }) => isShown(kind),
  );
  const catalog = elements.filter((element) => element.provenance.department === undefined);
  const groups = CATALOG_GROUPS.filter(({ kinds }) => kinds.some(isShown)).map(({ id, kinds }) => ({
    id,
    elements: catalog
      .filter((element) => (kinds as readonly ElementKind[]).includes(element.kind))
      .sort(byName),
  }));
  const departments = [...elementsOfKind(model, "department")].sort(byName).map((department) => {
    const own = elements
      .filter(
        (element) =>
          element.provenance.department === department.key &&
          element.key !== department.key &&
          !PARTS.has(element.kind),
      )
      .sort(byName);
    return {
      department,
      elements: own,
      local: own.filter((element) => element.provenance.local).length,
    };
  });
  return { groups, departments };
}

/** The part kinds the tree counts below the current element, in design order. */
export const PART_KINDS = ["module", "container", "component", "attributeGroup"] as const;

export type PartKind = (typeof PART_KINDS)[number];

/** How many direct parts of each kind `key` has, in `PART_KINDS` order, without zeros. */
export function partCounts(
  model: CompanyModel,
  key: string,
): readonly { readonly kind: PartKind; readonly count: number }[] {
  const counts = new Map<ElementKind, number>();
  for (const element of Object.values(model.elements as Readonly<Record<string, ModelElement>>)) {
    if (PARTS.has(element.kind) && "parent" in element && element.parent === key) {
      counts.set(element.kind, (counts.get(element.kind) ?? 0) + 1);
    }
  }
  return PART_KINDS.flatMap((kind) => {
    const count = counts.get(kind) ?? 0;
    return count === 0 ? [] : [{ kind, count }];
  });
}

/**
 * The element the tree lists for `key`: the key itself, or for a part the system or object it
 * belongs to (a component through its container); `undefined` when the chain ends in no element.
 */
function listedKeyOf(model: CompanyModel, key: string): string | undefined {
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  let element = elements[key];
  // Parts nest at most component → container → system; the bound guards malformed models.
  for (let depth = 0; element !== undefined && PARTS.has(element.kind) && depth < 3; depth++) {
    const parent: string | undefined = "parent" in element ? element.parent : undefined;
    element = parent === undefined ? undefined : elements[parent];
  }
  if (element === undefined || PARTS.has(element.kind)) return undefined;
  return element.key;
}

/**
 * The owner the tree marks on a part's page: for a module, container, component or
 * attribute group, the key of the system or object it belongs to; `undefined` for every other key.
 */
export function partOwnerOf(model: CompanyModel, key: string): string | undefined {
  const element = (model.elements as Readonly<Record<string, ModelElement | undefined>>)[key];
  if (element === undefined || !PARTS.has(element.kind)) return undefined;
  return listedKeyOf(model, key);
}

/**
 * The entry of `tree` that lists `key`: a catalog group id or a department key. A part counts as
 * the system or object it belongs to; `undefined` for keys the tree does not list.
 */
export function catalogEntryOf(
  tree: CatalogTree,
  model: CompanyModel,
  key: string,
): string | undefined {
  const listed = listedKeyOf(model, key);
  if (listed === undefined) return undefined;
  const group = tree.groups.find((entry) => entry.elements.some((item) => item.key === listed));
  if (group !== undefined) return group.id;
  return tree.departments.find(
    (entry) =>
      entry.department.key === listed || entry.elements.some((item) => item.key === listed),
  )?.department.key;
}
