import {
  type InterviewBriefingResponse,
  ROUTES,
  type UpdateInterviewBriefingRequest,
} from "@c4visual/api-contract";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { callApi } from "../../lib/api";
import { AUDIT_QUERY_KEY } from "./queries";

/** The interview's project briefing (ADR-0017, 2026-11-16): the current version and the history. */
export const interviewBriefingQuery = queryOptions({
  queryKey: ["admin", "interviewBriefing"],
  queryFn: ({ signal }) => callApi(ROUTES.interviewBriefing, { signal }),
});

/** One kept version with its texts, for the history's "Ansehen" dialog. */
export function interviewBriefingVersionQuery(version: number) {
  return queryOptions({
    queryKey: ["admin", "interviewBriefing", "version", version],
    queryFn: ({ signal }) =>
      callApi(ROUTES.interviewBriefingVersion, {
        params: { version: String(version) },
        signal,
      }),
  });
}

export type BriefingWrite =
  | { readonly kind: "save"; readonly body: UpdateInterviewBriefingRequest }
  | { readonly kind: "restore"; readonly version: number }
  | { readonly kind: "reset" };

/**
 * Saves, restores or resets the briefing. Every write answers the whole state, which replaces the
 * query's data; the audit log reloads in the background (one event per new version).
 */
export function useWriteInterviewBriefing() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (write: BriefingWrite): Promise<InterviewBriefingResponse> =>
      write.kind === "save"
        ? callApi(ROUTES.updateInterviewBriefing, { body: write.body })
        : write.kind === "restore"
          ? callApi(ROUTES.restoreInterviewBriefing, {
              params: { version: String(write.version) },
            })
          : callApi(ROUTES.resetInterviewBriefing, {}),
    onSuccess: (data) => {
      client.setQueryData(interviewBriefingQuery.queryKey, data);
      void client.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
    },
  });
}
