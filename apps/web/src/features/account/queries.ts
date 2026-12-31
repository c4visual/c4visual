import { type ApiTokensResponse, type CreateApiTokenRequest, ROUTES } from "@c4visual/api-contract";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { ApiRequestError, callApi } from "../../lib/api";

/**
 * The caller's own API tokens (`listApiTokens`), oldest first. Dropped with the other answers of a
 * user when someone else signs in (lib/auth.ts).
 */
export const apiTokensQuery = queryOptions({
  queryKey: ["apiTokens"],
  queryFn: ({ signal }) => callApi(ROUTES.listApiTokens, { signal }),
});

/**
 * Creates a token; its secret is only in this answer, never in the list (show it once). The
 * mutation cache forgets the answer as soon as the dialog lets go of it (`gcTime: 0`).
 */
export function useCreateApiToken() {
  const queryClient = useQueryClient();
  return useMutation({
    gcTime: 0,
    mutationFn: (body: CreateApiTokenRequest) => callApi(ROUTES.createApiToken, { body }),
    // Also after an error: it may be there although its answer got lost.
    onSettled: () => queryClient.invalidateQueries({ queryKey: apiTokensQuery.queryKey }),
  });
}

/**
 * Revokes (or, for an expired token, removes) one of the caller's tokens. The row leaves the list
 * at once, also on a 404 (the token was already gone), then the list reloads.
 */
export function useRevokeApiToken() {
  const queryClient = useQueryClient();
  const drop = (id: string) =>
    queryClient.setQueryData<ApiTokensResponse>(apiTokensQuery.queryKey, (data) =>
      data === undefined ? data : { tokens: data.tokens.filter((token) => token.id !== id) },
    );
  return useMutation({
    mutationFn: (id: string) => callApi(ROUTES.revokeApiToken, { params: { id } }),
    onSettled: (_data, error, id) => {
      if (error === null || isGone(error)) drop(id);
      return queryClient.invalidateQueries({ queryKey: apiTokensQuery.queryKey });
    },
  });
}

/** A revoke answered 404: the token was revoked (or removed) already. */
export function isGone(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === "not_found";
}
