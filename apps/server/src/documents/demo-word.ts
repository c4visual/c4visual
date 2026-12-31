import type { DemoLanguage, DocumentApprovalState } from "@c4visual/api-contract";

// The one approval that is nobody's word (ADR-0049, update 2026-12-30): some texts of the demo company come approved, in the name of their department and of no
// person. The name says so wherever it is shown, and what names a department only (a list, an AI client) gets a flag.

/** In the language of the demo company, which is that of its texts. */
const DEMO_COMPANY = { de: " (Beispielunternehmen)", en: " (demo company)" } as const;

/** „Einkauf (Beispielunternehmen)“, "Purchasing (demo company)": whose word an approval of the demo company is. */
export const demoWordOf = (department: string, language: DemoLanguage = "de"): string =>
  department + DEMO_COMPANY[language];

interface Word {
  readonly personId: string | null;
  readonly personName: string | null;
}

/** Whether an approval came with the demo company, in `language` or in any. A person has an id for as long as they have an account, and this name never has one. */
export const isDemoWord = ({ personId, personName }: Word, language?: DemoLanguage): boolean =>
  personId === null &&
  (language === undefined ? Object.values(DEMO_COMPANY) : [DEMO_COMPANY[language]]).some(
    (word) => personName?.endsWith(word) === true,
  );

/** Whether nobody but the demo company stands behind a text: once a person has given the department's word for it, it is theirs. */
export const isDemoOnly = (standing: {
  readonly approval: Word;
  readonly confirmation: (Word & { readonly state: DocumentApprovalState }) | undefined;
}): boolean => {
  const { approval, confirmation } = standing;
  const isConfirmed = confirmation?.state === "approved" && !isDemoWord(confirmation);
  return isDemoWord(approval) && !isConfirmed;
};
