/**
 * The landscape's filters (docs/product/views.md, "Cross-cutting UI": site, department, system
 * category, tags, local vs cataloged) in the URL, one value each (`?site=org%3Awerk_a&
 * origin=local`), and the `ViewFilters` of `@c4visual/views` they narrow the landscape with. Every
 * step on the landscape keeps them. No React, so the rules are tested on their own. "Lebenszyklus"
 * and "Kritikalität" filter by the systems' well-known properties (spec §5).
 */
import { type CompanyModel, elementsOfKind, isElementKey, type OrgKey } from "@c4visual/model";
import type { ViewFilters } from "@c4visual/views";
import { portfolioOptions } from "../portfolio/portfolio";

/** "Herkunft": cataloged elements only, or local ones (shadow IT) only. */
export const FILTER_ORIGINS = ["catalog", "local"] as const;
export type FilterOrigin = (typeof FILTER_ORIGINS)[number];

export interface FilterSearch {
  /** A site (org key): systems there or without a declared site, zones and assets there. */
  readonly site?: OrgKey;
  /** A department (org key): systems it owns or it or its roles use. */
  readonly department?: OrgKey;
  /** A system category (`erp`, `mes`, …). */
  readonly category?: string;
  /** A tag of systems, actors, zones or assets. */
  readonly tag?: string;
  readonly origin?: FilterOrigin;
  /** A value of the systems' well-known property `lifecycle` (`active`, or the company's word). */
  readonly lifecycle?: string;
  /** A value of the systems' well-known property `criticality`. */
  readonly criticality?: string;
}

export const FILTER_PARAMS = [
  "site",
  "department",
  "category",
  "tag",
  "origin",
  "lifecycle",
  "criticality",
] as const;

/** Category and tag texts in the URL: DSL strings, kept short. */
const MAX_TEXT = 100;

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_TEXT
    ? value
    : undefined;
}

function orgKey(value: unknown): OrgKey | undefined {
  return typeof value === "string" && isElementKey(value, "org") ? value : undefined;
}

/** Keeps the well-formed filter params of a raw search and drops the rest. */
export function parseFilterSearch(search: Record<string, unknown>): FilterSearch {
  const site = orgKey(search.site);
  const department = orgKey(search.department);
  const category = text(search.category);
  const tag = text(search.tag);
  const origin =
    search.origin === "catalog" || search.origin === "local" ? search.origin : undefined;
  const lifecycle = text(search.lifecycle);
  const criticality = text(search.criticality);
  return {
    ...(site === undefined ? {} : { site }),
    ...(department === undefined ? {} : { department }),
    ...(category === undefined ? {} : { category }),
    ...(tag === undefined ? {} : { tag }),
    ...(origin === undefined ? {} : { origin }),
    ...(lifecycle === undefined ? {} : { lifecycle }),
    ...(criticality === undefined ? {} : { criticality }),
  };
}

/** The filter params of `search` that are set: a drill-down, the eyebrow and the reset keep them. */
export function filterSearch(search: FilterSearch): FilterSearch {
  return parseFilterSearch(search as Record<string, unknown>);
}

/**
 * `search` without its filter params: what a filter change keeps (the place, the comparison). From
 * the one list, so a new filter cannot be left behind by "Alle …" or "Filter zurücksetzen".
 */
export function withoutFilters<Search extends FilterSearch>(
  search: Search,
): Omit<Search, (typeof FILTER_PARAMS)[number]> {
  const rest = { ...search } as Record<string, unknown>;
  for (const param of FILTER_PARAMS) delete rest[param];
  return rest as Omit<Search, (typeof FILTER_PARAMS)[number]>;
}

/** Whether any filter is set ("Filter zurücksetzen" shows then). */
export function isFiltered(search: FilterSearch): boolean {
  return FILTER_PARAMS.some((param) => search[param] !== undefined);
}

/** The view request's filters of the URL's filters. */
export function viewFilters(search: FilterSearch): ViewFilters {
  return {
    ...(search.site === undefined ? {} : { sites: [search.site] }),
    ...(search.department === undefined ? {} : { departments: [search.department] }),
    ...(search.category === undefined ? {} : { systemCategories: [search.category] }),
    ...(search.tag === undefined ? {} : { tags: [search.tag] }),
    ...(search.origin === undefined ? {} : { origin: search.origin }),
    ...(search.lifecycle === undefined ? {} : { lifecycles: [search.lifecycle] }),
    ...(search.criticality === undefined ? {} : { criticalities: [search.criticality] }),
  };
}

/** What the filter selects offer: the model's sites, departments, categories and tags. */
export interface FilterOptions {
  readonly sites: readonly OrgKey[];
  readonly departments: readonly OrgKey[];
  /** The categories of the model's systems, in code-unit order. */
  readonly categories: readonly string[];
  /** The tags of its systems, actors, zones and assets (what the filter reads), in code-unit order. */
  readonly tags: readonly string[];
  /** Whether the model has local elements: without any, "Herkunft" has nothing to narrow. */
  readonly local: boolean;
  /** The `lifecycle` values its systems have, in the values' order (`portfolioOptions`). */
  readonly lifecycles: readonly string[];
  /** The `criticality` values its systems have, lowest first. */
  readonly criticalities: readonly string[];
}

function sorted(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export function filterOptions(model: CompanyModel): FilterOptions {
  const landscape = elementsOfKind(model, "system", "actor", "zone", "asset");
  return {
    sites: sorted(elementsOfKind(model, "site").map((site) => site.key)) as OrgKey[],
    departments: sorted(
      elementsOfKind(model, "department").map((department) => department.key),
    ) as OrgKey[],
    categories: sorted(
      elementsOfKind(model, "system").flatMap((system) =>
        system.category === undefined ? [] : [system.category],
      ),
    ),
    tags: sorted(landscape.flatMap((element) => element.tags)),
    local: landscape.some((element) => element.provenance.local),
    lifecycles: portfolioOptions(model, "lifecycle"),
    criticalities: portfolioOptions(model, "criticality"),
  };
}
