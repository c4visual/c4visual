/**
 * The URL of the Datenhoheitsmatrix's filters, as the two tables of "Architektur" keep
 * theirs (`tables-search.ts`): the text (`q`), "Nur führende Systeme" (`leadingOnly`) and
 * a non-default column order (`order=key`), on the matrix route and under the object view alike.
 * A default is never written, so the plain matrix keeps its plain URL. No React, so the rules are
 * tested on their own.
 */
import { MATRIX_COLUMN_ORDERS, type MasterDataMatrixFilter } from "@c4visual/views";
import { z } from "zod";
import { MAX_TEXT } from "../catalog/tables-search";

/** A filter that is on: `true` as the router writes it, or the text "true" of a typed URL. */
const Flag = z.union([z.literal(true), z.literal("true")]).transform((): true => true);

/**
 * Search params of the matrix's filters. Unknown or invalid values are dropped, so an old link
 * still opens the matrix.
 */
export const MasterDataMatrixSearch = z.object({
  q: z.string().max(MAX_TEXT).optional().catch(undefined),
  leadingOnly: Flag.optional().catch(undefined),
  order: z.enum(MATRIX_COLUMN_ORDERS).optional().catch(undefined),
});

export type MasterDataMatrixSearch = z.infer<typeof MasterDataMatrixSearch>;

/**
 * `validateSearch` of the matrix route (and part of the object route's). An invalid value stays
 * in the result as `undefined`: the router lays the validated search over the raw one, so a
 * missing key would keep the raw value.
 */
export function parseMasterDataMatrixSearch(
  search: Record<string, unknown>,
): MasterDataMatrixSearch {
  return MasterDataMatrixSearch.parse(search);
}

/**
 * The three params with only what is set; every unset one as `undefined`, so a navigation that
 * spreads them over the previous search removes it from the URL.
 */
export function matrixSearchParams(search: MasterDataMatrixSearch): MasterDataMatrixSearch {
  const text = search.q === undefined || search.q.trim() === "" ? undefined : search.q;
  return {
    q: text,
    leadingOnly: search.leadingOnly === true ? true : undefined,
    order: search.order === "key" ? "key" : undefined,
  };
}

/** The matrix's filter of the URL's params. */
export function matrixFilterOf(search: MasterDataMatrixSearch): MasterDataMatrixFilter {
  const { q, leadingOnly, order } = matrixSearchParams(search);
  return {
    ...(q === undefined ? {} : { text: q }),
    ...(leadingOnly === true ? { leadingOnly } : {}),
    ...(order === undefined ? {} : { order }),
  };
}

/** The URL's params of the matrix's filter (the inverse of `matrixFilterOf`). */
export function matrixSearchOf(filter: MasterDataMatrixFilter): MasterDataMatrixSearch {
  return matrixSearchParams({
    ...(filter.text === undefined ? {} : { q: filter.text }),
    ...(filter.leadingOnly === true ? { leadingOnly: true as const } : {}),
    ...(filter.order === undefined ? {} : { order: filter.order }),
  });
}
