import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiRequestError, isClientError, sessionQuery } from "./api";

/** A 401: the session ended. */
function isUnauthenticated(error: unknown): boolean {
  return error instanceof ApiRequestError && error.code === "unauthenticated";
}

/**
 * The app's query client: client errors (4xx) are not retried, other failures twice. A 401 from
 * any call means the session ended (expired, revoked, logged out elsewhere): the session query is
 * then checked again, and the page layout sends the user to the sign-in (`routes/r.$ref.tsx`).
 */
export function createQueryClient(): QueryClient {
  const sessionEnded = (error: unknown, key?: readonly unknown[]) => {
    if (!isUnauthenticated(error)) return;
    if (key?.[0] === sessionQuery.queryKey[0]) return;
    // Asked once per burst: while the session is being asked again (or already reported as
    // missing), another 401 of the same page changes nothing. A reset would cancel that fetch
    // only in TanStack's bookkeeping and start the next one beside it.
    const state = client.getQueryState(sessionQuery.queryKey);
    if (state?.fetchStatus === "fetching") return;
    if (state?.status === "error" && isUnauthenticated(state.error)) return;
    // Reset, not invalidate: a failed refetch would keep the old user as data.
    void client.resetQueries({ queryKey: sessionQuery.queryKey });
  };
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: (error, query) => sessionEnded(error, query.queryKey) }),
    mutationCache: new MutationCache({ onError: (error) => sessionEnded(error) }),
    defaultOptions: {
      queries: {
        retry: (failures, error) => !isClientError(error) && failures < 2,
        refetchOnWindowFocus: false,
      },
    },
  });
  return client;
}
