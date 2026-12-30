import type { DocumentApprovalState } from "@c4visual/api-contract";

// The one approval that is nobody's word (ADR-0049, update 2026-12-30): some texts of the demo company come approved, in the name of their department and of no
// person. The name says so wherever it is shown, and what names a department only (a list, an AI client) gets a flag.

const DEMO_COMPANY = " (Beispielunternehmen)";

/** „Einkauf (Beispielunternehmen)“: whose word an approval of the demo company is. */
export const demoWordOf = (department: string): string => department + DEMO_COMPANY;

interface Word {
  readonly personId: string | null;
  readonly personName: string | null;
}

/** Whether an approval came with the demo company. A person has an id for as long as they have an account, and this name never has one. */
export const isDemoWord = ({ personId, personName }: Word): boolean =>
  personId === null && personName?.endsWith(DEMO_COMPANY) === true;

/** Whether nobody but the demo company stands behind a text: once a person has given the department's word for it, it is theirs. */
export const isDemoOnly = (standing: {
  readonly approval: Word;
  readonly confirmation: (Word & { readonly state: DocumentApprovalState }) | undefined;
}): boolean => {
  const { approval, confirmation } = standing;
  const isConfirmed = confirmation?.state === "approved" && !isDemoWord(confirmation);
  return isDemoWord(approval) && !isConfirmed;
};
