import { ROUTES } from "@c4visual/api-contract";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { callApi } from "../../lib/api";
import { AUDIT_QUERY_KEY } from "./queries";

/** The notifications' status (`mailStatus`, admins only). */
export const mailStatusQuery = queryOptions({
  queryKey: ["admin", "mail"],
  queryFn: ({ signal }) => callApi(ROUTES.mailStatus, { signal }),
});

/**
 * "Testmail an mich senden": the server sends one mail to the caller and answers whether the SMTP
 * server took it. The status (last success or failure) and the audit log reload in the background.
 */
export function useSendTestMail() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => callApi(ROUTES.sendTestMail),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: mailStatusQuery.queryKey });
      void client.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
    },
  });
}
