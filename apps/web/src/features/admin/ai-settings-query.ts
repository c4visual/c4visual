import { type AiConnectionCheckRequest, ROUTES } from "@c4visual/api-contract";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { callApi, sessionQuery } from "../../lib/api";
import { AUDIT_QUERY_KEY } from "./queries";

export const aiSettingsQuery = queryOptions({
  queryKey: ["admin", "aiSettings"],
  queryFn: ({ signal }) => callApi(ROUTES.aiSettings, { signal }),
});
/**
 * "Verbindung prüfen": the server makes one token-count request with the configured key
 * and answers with an outcome; the browser never talks to the provider. A check that ran is in the
 * audit log, which reloads in the background.
 */
export function useCheckAiConnection() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: AiConnectionCheckRequest) => callApi(ROUTES.checkAiConnection, { body }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
    },
  });
}
/**
 * Saves the settings. The save is done when the PUT answers, and the page shows "Einstellungen
 * gespeichert." then. The session and the audit log reload in the background, not awaited: a slow
 * `GET /api/v1/identity` must not hold back the notice or keep the form pending.
 */
export function useUpdateAiSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: import("@c4visual/api-contract").UpdateAiSettingsRequest) =>
      callApi(ROUTES.updateAiSettings, { body }),
    onSuccess: (data) => {
      client.setQueryData(aiSettingsQuery.queryKey, data);
      // Only the confirmed server response changes availability; refresh all other session facts too.
      client.setQueryData(
        sessionQuery.queryKey,
        (session) =>
          session && {
            ...session,
            aiAvailable: data.aiAvailable,
            aiUses: {
              documentDrafts: data.aiAvailable && data.settings.documentDraftsEnabled,
              processDrafts: data.aiAvailable && data.settings.processDraftsEnabled,
            },
          },
      );
      void client.invalidateQueries({ queryKey: sessionQuery.queryKey });
      void client.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
    },
  });
}
