import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { SEEN_STANDINGS } from "../features/documents/seen-standing";
import { IMPORT_MARKS } from "../features/proposals/queries";
import { ApiRequestError, isClientError, requestStamp, sessionQuery, sessionStamps } from "./api";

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
  /** Asks a query that failed for an older session once more, with the session the cache holds. */
  const retry = (key: readonly unknown[] | undefined) => {
    if (key !== undefined) void client.invalidateQueries({ queryKey: key, exact: true });
  };
  /** Once the session read under way has answered: `then` if it found a session. */
  const afterSessionRead = (then: () => void) => {
    const unsubscribe = client.getQueryCache().subscribe(() => {
      const state = client.getQueryState(sessionQuery.queryKey);
      if (state?.fetchStatus === "fetching") return;
      unsubscribe();
      if (state?.status === "success") then();
    });
  };
  const sessionEnded = (error: unknown, key?: readonly unknown[]) => {
    if (!isUnauthenticated(error)) return;
    if (key?.[0] === sessionQuery.queryKey[0]) return;
    // When the request was sent; an error that did not come from `callApi` counts as sent now.
    const sentAt = (error as ApiRequestError).sentAt ?? requestStamp();
    const { readStarted, confirmed } = sessionStamps();
    const state = client.getQueryState(sessionQuery.queryKey);
    // Already reported as missing: the layout opens the sign-in.
    if (state?.status === "error" && isUnauthenticated(state.error)) return;
    if (state?.fetchStatus === "fetching") {
      // A read sent after this request answers for the session (a burst of 401s asks once); the
      // request goes again once that read found one.
      if (readStarted > sentAt) return afterSessionRead(() => retry(key));
      // A read sent before it may still answer with the old user: the reset below drops it.
    } else if (state?.status === "success" && confirmed > sentAt) {
      // The session was confirmed or renewed after this request went out with an older cookie.
      return retry(key);
    }
    // Reset, not invalidate: a failed refetch would keep the old user as data, and a read under
    // way is cancelled, so its answer cannot put the old user back.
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
  // What somebody has seen or marked stays known while the page is open, without anything that observes it.
  for (const key of [SEEN_STANDINGS, IMPORT_MARKS]) {
    client.setQueryDefaults(key, { gcTime: Number.POSITIVE_INFINITY });
  }
  return client;
}
