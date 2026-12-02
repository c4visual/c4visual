/**
 * The URL of the two tabs of "Kennzahlen": the filters of the KPI catalogue
 * (`/r/$ref/kpis`) and of the report inventory (`/r/$ref/kpis/reports`), and the filters of
 * `@c4visual/views` they narrow the tables with. No React, so the rules are tested on their own.
 * Built as the Architektur tables' search (`features/catalog/tables-search.ts`).
 */
import { isElementKey, type OrgKey, type ReportKey } from "@c4visual/model";
import type {
  MeasureCatalogFilter,
  MeasureCoverageFilter,
  ReportInventoryFilter,
} from "@c4visual/views";
import { z } from "zod";
import { MAX_TEXT } from "../catalog/tables-search";

export { MAX_TEXT };

const OrgKeyParam = z.custom<OrgKey>((value) => isElementKey(value, "org"));
const ReportKeyParam = z.custom<ReportKey>((value) => isElementKey(value, "report"));
/** A filter that is on: `true` as the router writes it, or the text "true" of a typed URL. */
const Flag = z.union([z.literal(true), z.literal("true")]).transform((): true => true);

/**
 * Search params of `/r/$ref/kpis`: the text (`q`: id, name or an alias), the owning department
 * (org key) and „Nur ohne Daten“ (`withoutData`). Unknown or invalid values are dropped, so an old
 * link still opens the table.
 */
export const MeasuresSearch = z.object({
  q: z.string().max(MAX_TEXT).optional().catch(undefined),
  department: OrgKeyParam.optional().catch(undefined),
  withoutData: Flag.optional().catch(undefined),
});

export type MeasuresSearch = z.infer<typeof MeasuresSearch>;

/** Search params of `/r/$ref/kpis/reports`: the text and the owning department. */
export const ReportsSearch = z.object({
  q: z.string().max(MAX_TEXT).optional().catch(undefined),
  department: OrgKeyParam.optional().catch(undefined),
});

export type ReportsSearch = z.infer<typeof ReportsSearch>;

/**
 * Search params of `/r/$ref/kpis/origin` (the coverage report „Herkunft der Kennzahlen“): the
 * text, the owning department, a report that shows the KPI (report key) and the segment „Belegt“
 * (`sourced=yes`) or „Nicht belegt“ (`sourced=no`); none is „Alle“.
 */
export const CoverageSearch = z.object({
  q: z.string().max(MAX_TEXT).optional().catch(undefined),
  department: OrgKeyParam.optional().catch(undefined),
  report: ReportKeyParam.optional().catch(undefined),
  sourced: z.enum(["yes", "no"]).optional().catch(undefined),
});

export type CoverageSearch = z.infer<typeof CoverageSearch>;

/**
 * `validateSearch` of the route. An invalid value stays in the result as `undefined`: the router
 * lays the validated search over the raw one, so a missing key would keep the raw value.
 */
export function parseMeasuresSearch(search: Record<string, unknown>): MeasuresSearch {
  return MeasuresSearch.parse(search);
}

export function parseReportsSearch(search: Record<string, unknown>): ReportsSearch {
  return ReportsSearch.parse(search);
}

export function parseCoverageSearch(search: Record<string, unknown>): CoverageSearch {
  return CoverageSearch.parse(search);
}

/** The text of a search, `undefined` when it is empty or only spaces. */
function searchText(q: string | undefined): string | undefined {
  return q === undefined || q.trim() === "" ? undefined : q;
}

/** The search with only the params that are set (an empty text counts as not set). */
export function measuresSearch(search: MeasuresSearch): MeasuresSearch {
  const text = searchText(search.q);
  return {
    ...(text === undefined ? {} : { q: text }),
    ...(search.department === undefined ? {} : { department: search.department }),
    ...(search.withoutData === true ? { withoutData: true as const } : {}),
  };
}

export function reportsSearch(search: ReportsSearch): ReportsSearch {
  const text = searchText(search.q);
  return {
    ...(text === undefined ? {} : { q: text }),
    ...(search.department === undefined ? {} : { department: search.department }),
  };
}

export function coverageSearch(search: CoverageSearch): CoverageSearch {
  const text = searchText(search.q);
  return {
    ...(text === undefined ? {} : { q: text }),
    ...(search.department === undefined ? {} : { department: search.department }),
    ...(search.report === undefined ? {} : { report: search.report }),
    ...(search.sourced === undefined ? {} : { sourced: search.sourced }),
  };
}

/** The catalogue's filter of the URL's params. */
export function measuresFilter(search: MeasuresSearch): MeasureCatalogFilter {
  const { q, ...rest } = measuresSearch(search);
  return { ...rest, ...(q === undefined ? {} : { text: q }) };
}

/** The inventory's filter of the URL's params. */
export function reportsFilter(search: ReportsSearch): ReportInventoryFilter {
  const { q, ...rest } = reportsSearch(search);
  return { ...rest, ...(q === undefined ? {} : { text: q }) };
}

/**
 * The coverage report's filter of the URL's params, without the segment (`withSegment` false):
 * the rows the count line counts (the segment narrows the rows, not the count).
 */
export function coverageFilter(search: CoverageSearch, withSegment = true): MeasureCoverageFilter {
  const { q, sourced, ...rest } = coverageSearch(search);
  return {
    ...rest,
    ...(q === undefined ? {} : { text: q }),
    ...(!withSegment || sourced === undefined ? {} : { sourced: sourced === "yes" }),
  };
}
