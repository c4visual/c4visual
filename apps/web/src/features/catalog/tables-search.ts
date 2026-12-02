/**
 * The URL of the tables of "Architektur": the filters of the interface catalogue
 * (`/r/$ref/e/interfaces`), of the Datenquellen list (`/r/$ref/e/data-sources`)
 * and of the process × system matrix (`/r/$ref/e/process-matrix`), and the filters of
 * `@c4visual/views` they narrow the tables with. No React, so the rules are tested
 * on their own.
 */
import { isElementKey, type LandscapeKey, type OrgKey } from "@c4visual/model";
import type {
  DataSourcesFilter,
  InterfaceCatalogFilter,
  ProcessSystemMatrixFilter,
} from "@c4visual/views";
import { z } from "zod";

/** The search text in the URL: free text, kept short. The search field takes no more. */
export const MAX_TEXT = 200;

const LandscapeKeyParam = z.custom<LandscapeKey>((value) => isElementKey(value, "element"));
const OrgKeyParam = z.custom<OrgKey>((value) => isElementKey(value, "org"));
/** A filter that is on: `true` as the router writes it, or the text "true" of a typed URL. */
const Flag = z.union([z.literal(true), z.literal("true")]).transform((): true => true);

/**
 * Search params of `/r/$ref/e/interfaces`: the text (`q`), the system the data comes from and
 * goes to (`from`, `to`: element keys), the department (org key) and the three "only" switches.
 * Unknown or invalid values are dropped, so an old link still opens the table.
 */
export const InterfacesSearch = z.object({
  q: z.string().max(MAX_TEXT).optional().catch(undefined),
  from: LandscapeKeyParam.optional().catch(undefined),
  to: LandscapeKeyParam.optional().catch(undefined),
  department: OrgKeyParam.optional().catch(undefined),
  manual: Flag.optional().catch(undefined),
  findings: Flag.optional().catch(undefined),
  local: Flag.optional().catch(undefined),
});

export type InterfacesSearch = z.infer<typeof InterfacesSearch>;

export const INTERFACES_PARAMS = [
  "q",
  "from",
  "to",
  "department",
  "manual",
  "findings",
  "local",
] as const satisfies readonly (keyof InterfacesSearch)[];

/**
 * `validateSearch` of the route. An invalid value stays in the result as `undefined`: the router
 * lays the validated search over the raw one, so a missing key would keep the raw value.
 */
export function parseInterfacesSearch(search: Record<string, unknown>): InterfacesSearch {
  return InterfacesSearch.parse(search);
}

/** The search with only the params that are set (an empty text counts as not set). */
export function interfacesSearch(search: InterfacesSearch): InterfacesSearch {
  const text = search.q?.trim() === "" ? undefined : search.q;
  return {
    ...(text === undefined ? {} : { q: text }),
    ...(search.from === undefined ? {} : { from: search.from }),
    ...(search.to === undefined ? {} : { to: search.to }),
    ...(search.department === undefined ? {} : { department: search.department }),
    ...(search.manual === true ? { manual: true as const } : {}),
    ...(search.findings === true ? { findings: true as const } : {}),
    ...(search.local === true ? { local: true as const } : {}),
  };
}

/** Whether any filter is set ("Filter zurücksetzen" shows then). */
export function interfacesFiltered(search: InterfacesSearch): boolean {
  return Object.keys(interfacesSearch(search)).length > 0;
}

/** The catalogue's filter of the URL's params. */
export function interfacesFilter(search: InterfacesSearch): InterfaceCatalogFilter {
  const { q, ...rest } = interfacesSearch(search);
  return { ...rest, ...(q === undefined ? {} : { text: q }) };
}

/** Search params of `/r/$ref/e/process-matrix`: the owning department (org key). */
export const ProcessMatrixSearch = z.object({
  department: OrgKeyParam.optional().catch(undefined),
});

export type ProcessMatrixSearch = z.infer<typeof ProcessMatrixSearch>;

export function parseProcessMatrixSearch(search: Record<string, unknown>): ProcessMatrixSearch {
  return ProcessMatrixSearch.parse(search);
}

/** The matrix's filter of the URL's params. */
export function processMatrixFilter(search: ProcessMatrixSearch): ProcessSystemMatrixFilter {
  return search.department === undefined ? {} : { department: search.department };
}

/**
 * Search params of `/r/$ref/e/data-sources`: the text (`q`), the list of the
 * filter „Quellsysteme | DWH“ (`side`: only `dwh` is written, „Quellsysteme“ is the default), the
 * system (an element key) and „Nur mit Befunden“. Invalid values are dropped.
 */
export const DataSourcesSearch = z.object({
  q: z.string().max(MAX_TEXT).optional().catch(undefined),
  side: z.literal("dwh").optional().catch(undefined),
  system: LandscapeKeyParam.optional().catch(undefined),
  findings: Flag.optional().catch(undefined),
});

export type DataSourcesSearch = z.infer<typeof DataSourcesSearch>;

export function parseDataSourcesSearch(search: Record<string, unknown>): DataSourcesSearch {
  return DataSourcesSearch.parse(search);
}

/** The search with only the params that are set (an empty text counts as not set). */
export function dataSourcesSearch(search: DataSourcesSearch): DataSourcesSearch {
  const text = search.q?.trim() === "" ? undefined : search.q;
  return {
    ...(text === undefined ? {} : { q: text }),
    ...(search.side === "dwh" ? { side: "dwh" as const } : {}),
    ...(search.system === undefined ? {} : { system: search.system }),
    ...(search.findings === true ? { findings: true as const } : {}),
  };
}

/** The Datenquellen list's filter of the URL's params: always one side, „Quellsysteme“ first. */
export function dataSourcesFilter(search: DataSourcesSearch): DataSourcesFilter {
  const { q, side, ...rest } = dataSourcesSearch(search);
  return { side: side ?? "source", ...rest, ...(q === undefined ? {} : { text: q }) };
}
