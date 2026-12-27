/** What a new document must not take besides its own version: it would meet it when both are merged. */
import { WritableRef } from "@c4visual/api-contract";
import type { CompanyModel } from "@c4visual/model";
import { queryOptions } from "@tanstack/react-query";
import { listEveryProposal, PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { type CommitWorkspace, commitWorkspaceQuery, compiledQuery } from "../views/compiled";
import { proposedDocumentsQuery } from "../word-import/queries";

/** Every file of a version, the texts of documents too. */
export const pathsOf = ({ files, documents = [] }: CommitWorkspace): string[] => [
  ...files.keys(),
  ...documents.map(({ path }) => path),
];

/**
 * The documents that wait in the open proposals for `ref`; for a proposal's own version those for its target, and what
 * the target has by now. Asked anew for every document.
 */
export function besideQuery(ref: string) {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, "documents", "beside", ref],
    queryFn: async ({ client, signal }) => {
      const isTarget = WritableRef.safeParse(ref).success;
      const target = isTarget ? ref : await targetOf(ref, signal);
      const models: CompanyModel[] = [];
      const paths: string[] = [];
      if (target === undefined) return { models, paths, proposed: [] };
      // Offline each of them fails at once, and does not hold up the dialog that says so.
      const now = { networkMode: "always", retry: false } as const;
      if (!isTarget) {
        const { commit, model } = await client.fetchQuery({ ...compiledQuery(target), ...now });
        models.push(model);
        paths.push(
          ...pathsOf(await client.fetchQuery({ ...commitWorkspaceQuery(commit), ...now })),
        );
      }
      const query = { ...proposedDocumentsQuery(target), ...now, staleTime: 0 };
      return { models, paths, proposed: (await client.fetchQuery(query)).documents };
    },
    staleTime: 0,
    networkMode: "always",
    retry: false,
  });
}

/** From the list, not from the proposal: reading that marks it read. */
async function targetOf(ref: string, signal: AbortSignal) {
  const { proposals } = await listEveryProposal({ status: ["open"] }, signal);
  return proposals.find((proposal) => proposal.ref === ref)?.target;
}
