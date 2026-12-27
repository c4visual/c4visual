import type { ProposalSummary } from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { useCompiled } from "../views/compiled";
import { nameOf } from "../views/text";
import { proposalQuery } from "./queries";

/**
 * The name of the department that can approve a proposal just sent (ADR-0051), for the notice after sending; `undefined` while
 * the server works it out and for one that only IT approves. Asks only about a proposal that stays in one
 * department's folder: no other can be one.
 */
export function useApprovingDepartment(
  proposal: Pick<ProposalSummary, "number" | "departments" | "touchesCatalog"> | undefined,
  currentRef: string,
): string | undefined {
  const model = useCompiled(currentRef).data?.model;
  const { data } = useQuery({
    ...proposalQuery(proposal?.number ?? 0),
    enabled:
      proposal !== undefined && proposal.departments.length === 1 && !proposal.touchesCatalog,
  });
  const approval = data?.approval;
  return approval?.by === "department" && model !== undefined
    ? nameOf(model, approval.department)
    : undefined;
}
