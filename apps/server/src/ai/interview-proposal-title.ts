import { ProposalTitle } from "@c4visual/api-contract";

/** Display-only metadata: the original model/operation names remain untouched. */
export function interviewProposalTitle(name: string, department: string): string {
  const oneLine = name.replace(/\s+/gu, " ").trim() || department;
  let bounded = "";
  // The contract counts UTF-16 units; iterating codepoints avoids cutting a surrogate pair.
  for (const point of `Interview: ${oneLine}`) {
    if (bounded.length + point.length > 120) break;
    bounded += point;
  }
  return ProposalTitle.parse(bounded);
}
