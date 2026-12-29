/**
 * "Beschreibung korrigieren", pure: which elements a department's form offers and the
 * `setDescription` its fields mean (ADR-0022).
 */
import {
  type CompanyModel,
  compareElementKeys,
  type EditOperation,
  type ElementKey,
  type ModelElement,
  type OrgKey,
} from "@c4visual/model";

/** The kinds first in the list, in this order; every other kind follows, by its key. */
const KIND_ORDER: readonly ModelElement["kind"][] = ["department", "role", "process"];

function kindRank(kind: ModelElement["kind"]): number {
  const rank = KIND_ORDER.indexOf(kind);
  return rank === -1 ? KIND_ORDER.length : rank;
}

/** One group of the element select: the elements of one kind. */
export interface DescribableGroup {
  readonly kind: ModelElement["kind"];
  readonly elements: readonly ModelElement[];
}

/**
 * The elements whose description the department's form changes: every declaration in the
 * department's folder (`departments/<id>/`: the department itself, its roles, processes and local
 * elements), never a catalog element (a Key-User proposal stays in the department's files). The
 * department first, then roles, processes and the other kinds, each by name. `isShown`: all kinds but
 * those of an area that is switched off (ADR-0055).
 */
export function describableElements(
  model: CompanyModel,
  department: OrgKey,
  locale: string,
  isShown: (kind: ModelElement["kind"]) => boolean = () => true,
): DescribableGroup[] {
  const groups = new Map<ModelElement["kind"], ModelElement[]>();
  for (const element of Object.values(model.elements) as ModelElement[]) {
    if (element.provenance.department !== department || !isShown(element.kind)) continue;
    if (element.kind === "department" && element.key !== department) continue;
    const list = groups.get(element.kind) ?? [];
    list.push(element);
    groups.set(element.kind, list);
  }
  return [...groups]
    .sort(([a], [b]) => kindRank(a) - kindRank(b) || a.localeCompare(b))
    .map(([kind, elements]) => ({
      kind,
      elements: elements.sort(
        (a, b) => a.name.localeCompare(b.name, locale) || compareElementKeys(a.key, b.key),
      ),
    }));
}

/** The `enums:elementKind` keyword of a model kind (an attribute group is a DSL `group`). */
export function kindKeyword(kind: ModelElement["kind"]): string {
  return kind === "attributeGroup" ? "group" : kind;
}

/**
 * The form's operations: one `setDescription` when the text differs from the element's current
 * description (both trimmed), none otherwise. An empty text removes a description (`null`); with
 * none there is nothing to remove.
 */
export function descriptionOperations(
  element: ElementKey,
  current: string | undefined,
  text: string,
): EditOperation[] {
  const typed = text.trim();
  const before = current?.trim() ?? "";
  if (typed === before) return [];
  return [{ op: "setDescription", element, description: typed === "" ? null : typed }];
}
