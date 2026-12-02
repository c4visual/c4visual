import { ROUTES } from "@c4visual/api-contract";
import { queryOptions } from "@tanstack/react-query";
import { callApi } from "../../lib/api";
import { INTERVIEWS_QUERY_KEY } from "./queries";
export const participantKey = (viewer: string, id: string) =>
  [...INTERVIEWS_QUERY_KEY, viewer, "participant", id] as const;
export function participantMetadataQuery(viewer: string, id: string) {
  return queryOptions({
    queryKey: [...participantKey(viewer, id), "metadata"],
    queryFn: ({ signal }) => callApi(ROUTES.interviewParticipation, { params: { id }, signal }),
    refetchInterval: 10_000,
  });
}
export function participantSessionQuery(viewer: string, id: string) {
  return queryOptions({
    queryKey: [...participantKey(viewer, id), "session"],
    queryFn: ({ signal }) => callApi(ROUTES.interviewSession, { params: { id }, signal }),
    refetchInterval: 5_000,
  });
}
export function participantProposalQuery(viewer: string, id: string) {
  return queryOptions({
    queryKey: [...participantKey(viewer, id), "proposal"],
    queryFn: ({ signal }) => callApi(ROUTES.interviewProposal, { params: { id }, signal }),
    refetchInterval: 5_000,
  });
}
export function participantCommentsQuery(viewer: string, id: string) {
  return queryOptions({
    queryKey: [...participantKey(viewer, id), "comments"],
    queryFn: ({ signal }) => callApi(ROUTES.interviewProposalComments, { params: { id }, signal }),
    refetchInterval: 5_000,
  });
}
