/**
 * The search params of every page at a ref (`/r/$ref/*`): `compare`, the direct comparison
 * picked under "Vergleichen mit" or by "Vergleichen" on a snapshot row. It lives in the URL
 * only, so a comparison is shared and reloaded as it was, and every navigation inside `/r/$ref`
 * keeps it (`retainSearchParams` on the route); the ref switcher drops it, because a comparison
 * names its ref ("Direkter Vergleich: <base> → <ref>").
 */
import { RefOrCommit } from "@c4visual/api-contract";
import { useParams } from "@tanstack/react-router";
import { useCallback } from "react";

export interface RefSearch {
  /** The ref the one shown is compared with directly: a ref name or a commit id. */
  readonly compare?: string;
}

/** A well-formed `compare` of the URL (a ref name or a commit id), else `undefined`. */
export function parseCompare(value: unknown): string | undefined {
  return RefOrCommit.safeParse(value).success ? (value as string) : undefined;
}

/** Keeps a well-formed `compare` and drops the rest (the pages parse their own params). */
export function parseRefSearch(search: Record<string, unknown>): RefSearch {
  const compare = parseCompare(search.compare);
  return compare === undefined ? {} : { compare };
}

/**
 * The `search` part of a navigation from the ref `from` to the ref `to`: another ref opens
 * without `compare` (a comparison names the ref it was picked on), the same ref keeps it
 * (`retainSearchParams`). Spread it into the destination's own params.
 */
export function otherRefSearch(
  from: string | undefined,
  to: string,
): { readonly compare?: undefined } {
  return from === to ? {} : { compare: undefined };
}

/** `otherRefSearch` from the ref of the page shown (none outside `/r/$ref`). */
export function useOtherRefSearch(): (to: string) => { readonly compare?: undefined } {
  const from = useParams({ strict: false, select: (params) => params.ref });
  return useCallback((to: string) => otherRefSearch(from, to), [from]);
}
