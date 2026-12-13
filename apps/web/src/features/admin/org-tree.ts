/**
 * The org structure of `main` as the project briefing's „Hinweise zur Organisation“ show it
 * (ADR-0017, update 2026-12-12): the company at the top, then its legal entities and sites, then
 * the departments nested by `partOf`. Pure functions; no React.
 */
import { type CompanyModel, elementsOfKind, type OrgElement } from "@c4visual/model";

export type OrgTreeKind = OrgElement["kind"];

export interface OrgTreeNode {
  /** The org key a note is stored under: `org:einkauf`. */
  readonly key: `org:${string}`;
  /** The id of the key, for Experts: `einkauf`. */
  readonly id: string;
  readonly kind: OrgTreeKind;
  readonly name: string;
  readonly children: readonly OrgTreeNode[];
}

/**
 * The top level of the tree: the company with every other element below it, or, in a workspace
 * without a company (C4V-ORG-002), its legal entities, sites and top departments side by side.
 * Empty when `main` declares no org element at all.
 */
export function orgTree(model: CompanyModel | undefined, locale: string): readonly OrgTreeNode[] {
  if (model === undefined) return [];
  const collator = new Intl.Collator(locale);
  const byName = (a: OrgElement, b: OrgElement) =>
    collator.compare(a.name, b.name) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const departments = elementsOfKind(model, "department");
  const known = new Set<string>(departments.map((department) => department.key));
  const parentOf = new Map(departments.map((item) => [item.key as string, item.partOf]));
  // A department in a `partOf` cycle (C4V-ORG-001) or below a parent `main` lacks stands at the
  // top, so every department appears exactly once.
  const reaches = (from: string | undefined, to: string) => {
    const seen = new Set<string>();
    for (let at = from; at !== undefined && known.has(at) && !seen.has(at); at = parentOf.get(at)) {
      if (at === to) return true;
      seen.add(at);
    }
    return false;
  };
  const inCycle = (key: string) => reaches(parentOf.get(key), key);
  const parentKey = (key: string): string | undefined => {
    const parent = parentOf.get(key);
    return parent !== undefined && known.has(parent) && !inCycle(key) ? parent : undefined;
  };
  const node = (element: OrgElement, children: readonly OrgTreeNode[] = []): OrgTreeNode => ({
    key: element.key as `org:${string}`,
    id: element.key.slice("org:".length),
    kind: element.kind,
    name: element.name,
    children,
  });
  const below = (key: string | undefined): OrgTreeNode[] =>
    departments
      .filter((department) => parentKey(department.key) === key)
      .sort(byName)
      .map((department) => node(department, below(department.key)));
  const units = [
    ...[...elementsOfKind(model, "legalEntity")].sort(byName).map((item) => node(item)),
    ...[...elementsOfKind(model, "site")].sort(byName).map((item) => node(item)),
    ...below(undefined),
  ];
  const [company] = elementsOfKind(model, "company");
  return company === undefined ? units : [node(company, units)];
}

/** Every node of the tree, parents before their children. */
export function orgNodes(tree: readonly OrgTreeNode[]): OrgTreeNode[] {
  return tree.flatMap((item) => [item, ...orgNodes(item.children)]);
}

/**
 * The tree narrowed to the entries whose name or id contains `query` (case and accents as the
 * locale compares them loosely), each with its ancestors for context. An empty query keeps all.
 */
export function filterOrgTree(
  tree: readonly OrgTreeNode[],
  query: string,
  locale: string,
): readonly OrgTreeNode[] {
  const wanted = fold(query.trim(), locale);
  if (wanted === "") return tree;
  const matches = (item: OrgTreeNode) =>
    fold(item.name, locale).includes(wanted) || fold(item.id, locale).includes(wanted);
  const narrow = (items: readonly OrgTreeNode[]): OrgTreeNode[] =>
    items.flatMap((item) => {
      const children = narrow(item.children);
      return matches(item) || children.length > 0 ? [{ ...item, children }] : [];
    });
  return narrow(tree);
}

/**
 * Whether an org key (`org:<id>`) matches the filter by its id, as `filterOrgTree` matches an
 * entry: the prefix never counts (#428).
 */
export function orgKeyMatches(key: string, query: string, locale: string): boolean {
  return fold(key.slice("org:".length), locale).includes(fold(query.trim(), locale));
}

function fold(text: string, locale: string): string {
  return text.toLocaleLowerCase(locale).normalize("NFD").replace(/\p{M}/gu, "");
}
