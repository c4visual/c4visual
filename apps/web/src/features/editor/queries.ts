import { ROUTES } from "@c4visual/api-contract";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { callApi, refQueryKey } from "../../lib/api";
import { compiledQuery } from "../views/compiled";
import { type CompiledSide, EMPTY_SIDE } from "./save";

/**
 * Every workspace file of a ref in one answer (`GET /api/v1/refs/:ref/workspace`), sorted by
 * path: what the editor loads. Under `refQueryKey`, so a commit to the ref refetches it; the page
 * follows a new commit only while nothing is unsaved, else it offers the update.
 */
export function workspaceQuery(ref: string) {
  return queryOptions({
    queryKey: [...refQueryKey(ref), "workspace"],
    queryFn: ({ signal }) => callApi(ROUTES.workspace, { params: { ref }, signal }),
    staleTime: 30_000,
  });
}

/**
 * The loaded commit's compile, from the server (`compiledQuery(<commit id>)`, immutable), as the
 * save dialog's gate and the diagnostics panel compare the working copy against it: `EMPTY_SIDE`
 * on an empty `main`, `undefined` while it loads, `failed` when it cannot be loaded (its first
 * load failed; a failed refetch keeps the loaded side).
 */
export function useBaseSide(base: string | null): {
  readonly side: CompiledSide | undefined;
  readonly failed: boolean;
} {
  const query = useQuery({ ...compiledQuery(base ?? ""), enabled: base !== null });
  if (base === null) return { side: EMPTY_SIDE, failed: false };
  // A refetch that fails keeps the side it had: only a first load counts as failed.
  return { side: query.data, failed: query.isError && query.data === undefined };
}
