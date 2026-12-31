/**
 * "Prüfung", tab Lokale Elemente (LocalElements design): the departments' shadow IT waiting for
 * review. Every C4V-LOC-001 target with who uses it, which elements refer to it, its findings and
 * the C4V-LOC-002 candidate, grouped by department. Pure functions of the compiled model and its
 * diagnostics; nothing here is a rule of its own, and nothing imports React.
 */
import { OrgKeySchema, type UserRole } from "@c4visual/api-contract";
import {
  allElements,
  type CompanyModel,
  compareElementKeys,
  type Diagnostic,
  type ElementKey,
  elementReferences,
  elementsOfKind,
  type ModelElement,
  type OrgKey,
} from "@c4visual/model";
import { z } from "zod";
import { LOCAL_REVIEW_CODE } from "../catalog/catalog-overview";
import { findElement } from "../views/names";

/** The code of a local element that looks like a catalog element (spec §12). */
export const SIMILAR_CODE = "C4V-LOC-002";

/**
 * The tab's heading "Lokale Elemente" (focusable with `tabIndex={-1}`): where the focus goes when
 * a promote or map dialog closes after its element (and the button that opened it) left the list.
 */
export const LOCAL_HEADING = "[data-local-heading]";

/** The kinds a department may declare `local` (spec §12), as the rules list them. */
export type LocalElementKind = "system" | "interface" | "masterData" | "transactionData";

export type LocalElement = Extract<ModelElement, { readonly kind: LocalElementKind }>;

/** Someone who states that they use the element (or one of its parts). */
export interface LocalUser {
  readonly key: ElementKey;
  readonly name: string;
  /** A role's `count` (how many people hold it). */
  readonly count?: number;
}

/** One local element to review. */
export interface LocalReviewItem {
  readonly element: LocalElement;
  /** Departments, roles and actors whose `uses` name it or one of its parts, by name. */
  readonly users: readonly LocalUser[];
  /**
   * Every other element whose fields refer to it or one of its parts (roles, interfaces,
   * processes, …), sorted by key. Its own parts (its fields too, `ownerOf`) are not counted; a
   * field of another object that refers to it is.
   */
  readonly references: readonly ModelElement[];
  /** The catalog element C4V-LOC-002 names as similar. */
  readonly similar?: ElementKey;
  /** Every finding whose target is the element, in their sorted order. */
  readonly findings: readonly Diagnostic[];
}

/** The local elements of one department (or of none: a key the model lacks). */
export interface LocalReviewGroup {
  readonly department: OrgKey | undefined;
  /** The department's display name; `undefined` when the model has no such department. */
  readonly name: string | undefined;
  readonly items: readonly LocalReviewItem[];
}

export interface LocalReviewQueue {
  /** Every local element to review. */
  readonly total: number;
  /** The departments in name order, each with its elements by name, then key. */
  readonly groups: readonly LocalReviewGroup[];
}

const LOCAL_KINDS: readonly string[] = ["system", "interface", "masterData", "transactionData"];

function isLocalElement(element: ModelElement | undefined): element is LocalElement {
  return element !== undefined && LOCAL_KINDS.includes(element.kind);
}

/** The key itself or a part of it (`element:einkauf.tool` → `element:einkauf.tool.modul`). */
export function within(key: string, of: string): boolean {
  return key === of || key.startsWith(`${of}.`);
}

/**
 * The key an element belongs to: a field's object (`field:einkauf.liste.nr` → its `parent`
 * `data:einkauf.liste`; spec §14 step 7 counts fields among the parts), else its own key. A field
 * lives in its own namespace, so the key text alone never shows that it is a part.
 */
export function ownerOf(element: ModelElement): string {
  return element.kind === "field" ? element.parent : element.key;
}

/**
 * The keys an element's typed references name (`elementReferences`: reference fields, a usage's
 * target, a step's system), never free text that happens to spell a key (#440).
 */
function referencedStrings(element: ModelElement): Set<string> {
  return new Set(elementReferences(element).map((reference) => reference.key));
}

/**
 * Every element but `key` and its own parts whose fields refer to it or one of its parts, sorted by key. `strings`: what each element refers to, for a
 * caller that asks for many keys.
 */
export function referencesTo(
  model: CompanyModel,
  key: ElementKey,
  strings?: ReadonlyMap<string, ReadonlySet<string>>,
): ModelElement[] {
  return allElements(model).filter((other) => {
    if (within(ownerOf(other), key)) return false;
    for (const value of strings?.get(other.key) ?? referencedStrings(other))
      if (within(value, key)) return true;
    return false;
  });
}

/** The declaring department: the LOC-001 param, else the element's provenance. */
function departmentOf(diagnostic: Diagnostic, element: LocalElement): OrgKey | undefined {
  const param = diagnostic.params.department;
  const parsed = OrgKeySchema.safeParse(param);
  return parsed.success ? parsed.data : element.provenance.department;
}

/** The C4V-LOC-001 targets the model has as local elements, each once, in the findings' order. */
function localTargets(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
): { element: LocalElement; department: OrgKey | undefined }[] {
  const seen = new Set<string>();
  const locals: { element: LocalElement; department: OrgKey | undefined }[] = [];
  for (const diagnostic of diagnostics) {
    if (diagnostic.code !== LOCAL_REVIEW_CODE || diagnostic.target === undefined) continue;
    if (seen.has(diagnostic.target)) continue;
    seen.add(diagnostic.target);
    const element = findElement(model, diagnostic.target);
    if (isLocalElement(element)) {
      locals.push({ element, department: departmentOf(diagnostic, element) });
    }
  }
  return locals;
}

/** How many local elements wait for review: the count of the tab "Lokale Elemente". */
export function localReviewCount(model: CompanyModel, diagnostics: readonly Diagnostic[]): number {
  return localTargets(model, diagnostics).length;
}

/**
 * The review queue of a commit: every C4V-LOC-001 target the model has, grouped by its
 * department. Groups are sorted by department name (a department the model lacks last), elements
 * by name, then key, all with `locale`'s collation.
 */
export function localReviewQueue(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
  locale: string,
): LocalReviewQueue {
  const collator = new Intl.Collator(locale);
  const byName = (a: { readonly name: string; readonly key: string }, b: typeof a) =>
    collator.compare(a.name, b.name) ||
    compareElementKeys(a.key as ElementKey, b.key as ElementKey);

  const locals = localTargets(model, diagnostics);
  const elements = allElements(model);
  const strings = new Map(elements.map((element) => [element.key, referencedStrings(element)]));
  const users = elementsOfKind(model, "department", "role", "actor");
  const items = new Map<string, LocalReviewItem>();
  for (const { element } of locals) {
    const key = element.key;
    const references = referencesTo(model, key, strings);
    const similar = diagnostics.find(
      (diagnostic) => diagnostic.code === SIMILAR_CODE && diagnostic.target === key,
    )?.params.catalogElement;
    items.set(key, {
      element,
      users: users
        .filter((user) => user.uses.some((usage) => within(usage.target, key)))
        .map((user) => ({
          key: user.key,
          name: user.name,
          ...(user.kind === "role" && user.count !== undefined ? { count: user.count } : {}),
        }))
        .sort(byName),
      references,
      ...(typeof similar === "string" ? { similar: similar as ElementKey } : {}),
      findings: diagnostics.filter((diagnostic) => diagnostic.target === key),
    });
  }

  const groups = new Map<string, { department: OrgKey | undefined; items: LocalReviewItem[] }>();
  for (const local of locals) {
    const id = local.department ?? "";
    const group = groups.get(id) ?? { department: local.department, items: [] };
    const item = items.get(local.element.key);
    if (item !== undefined) group.items.push(item);
    groups.set(id, group);
  }
  const named = [...groups.values()].map((group) => {
    const found = group.department === undefined ? undefined : findElement(model, group.department);
    return {
      department: group.department,
      name: found?.kind === "department" ? found.name : undefined,
      items: group.items.sort((a, b) => byName(a.element, b.element)),
    };
  });
  named.sort(
    (a, b) =>
      Number(a.name === undefined) - Number(b.name === undefined) ||
      collator.compare(a.name ?? "", b.name ?? "") ||
      compareElementKeys((a.department ?? "") as ElementKey, (b.department ?? "") as ElementKey),
  );
  return { total: locals.length, groups: named };
}

/** The groups of one department (all of them without `department`). */
export function groupsOf(
  queue: LocalReviewQueue,
  department: OrgKey | undefined,
): readonly LocalReviewGroup[] {
  return department === undefined
    ? queue.groups
    : queue.groups.filter((group) => group.department === department);
}

/** The element kinds of the references, each once, for "Verweise": "2 · Rolle, Schnittstelle". */
export function referenceKinds(item: LocalReviewItem): readonly ModelElement["kind"][] {
  return [...new Set(item.references.map((reference) => reference.kind))];
}

/** The finding codes of an element, each once in the findings' order, with its severity. */
export function findingCodes(
  item: LocalReviewItem,
): readonly { readonly code: string; readonly severity: Diagnostic["severity"] }[] {
  const codes = new Map<string, Diagnostic["severity"]>();
  for (const finding of item.findings) {
    if (!codes.has(finding.code)) codes.set(finding.code, finding.severity);
  }
  return [...codes].map(([code, severity]) => ({ code, severity }));
}

/**
 * The promote and map actions (web-review-queue-promote, web-review-queue-map) are for Experts
 * and admins, and only in Expert mode: Key-User and Management mode show the list without them
 * (docs/design/README.md, "Prüfung"). The server decides what a role may do anyway.
 */
export function canReviewLocal(role: UserRole | null | undefined): boolean {
  return role === "expert" || role === "admin";
}

/** Search params of `/r/$ref/review/local`: one department, optional; invalid values dropped. */
export const LocalElementsSearch = z.object({
  department: OrgKeySchema.optional().catch(undefined),
});

export type LocalElementsSearch = z.infer<typeof LocalElementsSearch>;

/** `validateSearch` of the route (an invalid value stays as `undefined`, as on the list). */
export function parseLocalElementsSearch(search: Record<string, unknown>): LocalElementsSearch {
  return LocalElementsSearch.parse(search);
}
