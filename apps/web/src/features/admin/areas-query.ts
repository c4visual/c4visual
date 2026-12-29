import { type Area, ROUTES } from "@c4visual/api-contract";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { callApi, sessionQuery } from "../../lib/api";
import { refreshWaiting } from "../waiting/queries";
import { AUDIT_QUERY_KEY } from "./queries";

/** The areas and what there is of each (`areas`, admins only). */
export const areasQuery = queryOptions({
  queryKey: ["admin", "areas"],
  queryFn: ({ signal }) => callApi(ROUTES.areas, { signal }),
});

/** Whoever switches sees it at once: the menu comes from the session, and „Zu erledigen“ is filtered on the server. */
export function useSwitchArea() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ area, on }: { readonly area: Area; readonly on: boolean }) =>
      callApi(ROUTES.switchArea, { params: { area }, body: { on } }),
    onSuccess: async (_, { area, on }) => {
      // An answer from before the switch must not arrive after it.
      await client.cancelQueries({ queryKey: areasQuery.queryKey });
      client.setQueryData(areasQuery.queryKey, (known) =>
        known === undefined
          ? known
          : {
              ...known,
              areas: known.areas.map((state) => (state.area === area ? { ...state, on } : state)),
            },
      );
    },
    // Also after a failure: the switch may have arrived, and only its answer got lost.
    onSettled: () => {
      void client.invalidateQueries({ queryKey: areasQuery.queryKey });
      void client.invalidateQueries({ queryKey: sessionQuery.queryKey });
      void client.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
      void refreshWaiting(client);
    },
  });
}
