import { type MirrorStatusResponse, ROUTES } from "@c4visual/api-contract";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { callApi } from "../../lib/api";
import { AUDIT_QUERY_KEY } from "./queries";

/** How often the page reads the status while a push runs (`running`). */
export const MIRROR_POLL_MS = 2000;

/** The refetch interval of the status: every {@link MIRROR_POLL_MS} while a push runs, else none. */
export function mirrorPollInterval(status: MirrorStatusResponse | undefined): number | false {
  return status?.state === "running" ? MIRROR_POLL_MS : false;
}

/** The push mirror's status (`mirrorStatus`, admins only), read again while a push runs. */
export const mirrorStatusQuery = queryOptions({
  queryKey: ["admin", "mirror"],
  queryFn: ({ signal }) => callApi(ROUTES.mirrorStatus, { signal }),
  refetchInterval: (query) => mirrorPollInterval(query.state.data),
});

/**
 * "Jetzt spiegeln": the server starts a push and answers at once with the status (`running`), so
 * the page polls until the push ended. The audit log reloads in the background (the sync is in it).
 */
export function useSyncMirror() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => callApi(ROUTES.syncMirror),
    onSuccess: (data) => {
      client.setQueryData(mirrorStatusQuery.queryKey, data);
      void client.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
    },
  });
}
