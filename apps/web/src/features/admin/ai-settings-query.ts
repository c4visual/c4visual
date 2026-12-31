import {
  type AiConnectionCheckRequest,
  type AiSettings,
  type AiSettingsResponse,
  ROUTES,
  type UpdateAiSettingsRequest,
} from "@c4visual/api-contract";
import { type QueryClient, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { callApi, sessionQuery } from "../../lib/api";
import { againstSeen, ChangedMeanwhile, mayHaveComeIn } from "../../lib/changed-meanwhile";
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
/** What is stored now, for this page and for all that ask whether there is AI. */
function store(client: QueryClient, data: AiSettingsResponse) {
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
}

const save = (body: UpdateAiSettingsRequest, own?: SaveAiSettings["own"]) => {
  const put = (body: UpdateAiSettingsRequest) => () => callApi(ROUTES.updateAiSettings, { body });
  return againstSeen(
    put(body),
    () => callApi(ROUTES.aiSettings, {}),
    ({ settings }) => {
      const again = own?.(settings);
      return again && put(again);
    },
  );
};

export interface SaveAiSettings {
  /** What is only turned off. **It goes first and by itself** (#1047): it takes something away, so it waits for nothing that may be refused or is not filled in rightly. */
  readonly off?: {
    readonly body: UpdateAiSettingsRequest;
    readonly onSaved: (now: AiSettings) => void;
  };
  /** The rest, on what is stored after that; `undefined`: nothing. */
  readonly rest: (stored: AiSettings | undefined) => UpdateAiSettingsRequest | undefined;
  /** The rest once more, when what stood in its way was this admin's own save whose answer got lost. */
  readonly own?: (now: AiSettings) => UpdateAiSettingsRequest | undefined;
}

/**
 * Saves the settings. The save is done when the PUT answers, and the page shows "Einstellungen
 * gespeichert." then. The session and the audit log reload in the background, not awaited: a slow
 * `GET /api/v1/identity` must not hold back the notice or keep the form pending.
 */
export function useUpdateAiSettings() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ off, rest, own }: SaveAiSettings) => {
      let answer: AiSettingsResponse | undefined;
      if (off !== undefined) {
        answer = await save(off.body);
        off.onSaved(answer.settings);
        store(client, answer);
      }
      const body = rest(answer?.settings);
      return body === undefined ? answer : await save(body, own);
    },
    onSuccess: (data) => {
      if (data !== undefined) store(client, data);
    },
    onError: (error) => {
      // The page shows what holds by now, and why.
      if (error instanceof ChangedMeanwhile) store(client, error.now);
      else if (mayHaveComeIn(error))
        void client.invalidateQueries({ queryKey: aiSettingsQuery.queryKey });
    },
  });
}
