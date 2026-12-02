/**
 * Whether the process the editor page opens on a proposal ref is new in its proposal: the
 * proposal's target (`main` or `scenario/<slug>`) does not have it. The page then shows the
 * `ProcessEntry` design's neutral "neu" chip next to its h1: only the chip; the design's line
 * "Neuer Prozess, noch nicht gespeichert" is not
 * built, since "Diagramm zeichnen" creates the proposal before the editor opens and the
 * unsaved state never happens.
 *
 * `RefInfo` carries no target, so it comes from the open proposals (`GET /api/v1/proposals` with
 * `status` `open`, every page: `listEveryProposal`); the proposal's detail is not read,
 * since reading it marks it read (server-proposal-activity). The target's model is its compiled
 * model (`compiledQuery`, the one model query per ref). `false` on every other ref, for a process
 * the target has, while either answer loads and on failure: the chip never guesses.
 */
import { ProposalRef } from "@c4visual/api-contract";
import type { CompanyModel, ElementKey } from "@c4visual/model";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { listEveryProposal, PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { compiledQuery } from "../views/compiled";
import { findElement } from "../views/names";

/** Every open proposal, newest number first (all pages). */
export function openProposalsQuery() {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, "open"],
    queryFn: ({ signal }) => listEveryProposal({ status: ["open"] }, signal),
    staleTime: 30_000,
  });
}

/**
 * True when the element `key`, which the model at `ref` has, is missing in the model of the
 * proposal's `target` (see the module comment); `undefined` target model: not known yet.
 */
export function newInProposal(key: ElementKey, target: CompanyModel | undefined): boolean {
  return target !== undefined && findElement(target, key) === undefined;
}

/** Whether `key` is new in the open proposal at `ref` (see the module comment). */
export function useNewInProposal(ref: string, key: ElementKey, enabled: boolean): boolean {
  const asks = enabled && ProposalRef.safeParse(ref).success;
  const open = useQuery({ ...openProposalsQuery(), enabled: asks });
  const target = open.data?.proposals.find((proposal) => proposal.ref === ref)?.target;
  const compiled = useQuery({
    ...compiledQuery(target ?? ""),
    enabled: asks && target !== undefined,
  });
  return asks && target !== undefined && newInProposal(key, compiled.data?.model);
}
