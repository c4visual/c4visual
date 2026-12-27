import { ROUTES } from "@c4visual/api-contract";
import { queryOptions } from "@tanstack/react-query";
import { callApi } from "../../lib/api";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";

/** The documents of the open proposals for a target; stale with every proposal. */
export function proposedDocumentsQuery(target: string) {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, "documents", target],
    queryFn: ({ signal }) => callApi(ROUTES.proposedDocuments, { query: { target }, signal }),
    staleTime: 30_000,
  });
}
