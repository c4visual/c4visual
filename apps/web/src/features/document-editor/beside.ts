/** The documents that wait in open proposals beside a version: a new one there takes neither their ids nor their files. */
import { type ProposedDocument, WritableRef } from "@c4visual/api-contract";
import { queryOptions } from "@tanstack/react-query";
import { listEveryProposal, PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { proposedDocumentsQuery } from "../word-import/queries";

/** Those for the same target as the proposal, on a proposal's own version. Asked anew for every document. */
export function documentsBesideQuery(ref: string) {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, "documents", "beside", ref],
    queryFn: async ({ client, signal }): Promise<ProposedDocument[]> => {
      const target = WritableRef.safeParse(ref).success ? ref : await targetOf(ref, signal);
      if (target === undefined) return [];
      const query = { ...proposedDocumentsQuery(target), staleTime: 0 };
      return (await client.fetchQuery(query)).documents;
    },
    staleTime: 0,
    // Offline it fails at once, and does not hold up the dialog that says so.
    networkMode: "always",
    retry: false,
  });
}

/** From the list, not from the proposal: reading that marks it read. */
async function targetOf(ref: string, signal: AbortSignal) {
  const { proposals } = await listEveryProposal({ status: ["open"] }, signal);
  return proposals.find((proposal) => proposal.ref === ref)?.target;
}
