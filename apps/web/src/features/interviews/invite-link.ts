/**
 * The deep link that opens the invite dialog filled in (ADR-0017, update 2026-12-12):
 * `/r/main/review/interviews?inviteDepartment=org:<id>&inviteProcess=process:<id>`. Both params
 * are optional, `inviteDocuments` (a list of `document:` keys, #579) as well; `inviteProcess` alone fills the department from the process's department on
 * `main`. The process page's „Interview zu diesem Prozess“ and the AI review report link here.
 * A stable address: change it only together with every link to it and `notes/routes.md`.
 */
import { InterviewDocuments, InterviewProcess } from "@c4visual/api-contract";
import { type DocumentKey, isElementKey, type OrgKey, type ProcessKey } from "@c4visual/model";

export interface InviteSearch {
  /** The department the dialog opens with (`org:<id>`). */
  readonly inviteDepartment?: OrgKey | undefined;
  /** The process the dialog opens with (`process:<id>`), for a process interview. */
  readonly inviteProcess?: ProcessKey | undefined;
  /** The documents the interview starts from (#579), of `inviteDepartment`; never beside a process. */
  readonly inviteDocuments?: readonly DocumentKey[] | undefined;
}

/** The route's `validateSearch`: every key it knows, `undefined` when the value is malformed. */
export function parseInviteSearch(search: Record<string, unknown>): InviteSearch {
  const department = search.inviteDepartment;
  const process = search.inviteProcess;
  const documents = InterviewDocuments.safeParse(search.inviteDocuments);
  return {
    inviteDepartment:
      isElementKey(department, "org") && !department.slice(4).includes(".")
        ? department
        : undefined,
    inviteProcess: InterviewProcess.safeParse(process).success
      ? (process as ProcessKey)
      : undefined,
    inviteDocuments: documents.success ? documents.data : undefined,
  };
}

/** The search of a link to the invite dialog for one process of one department. */
export function processInterviewSearch(
  process: ProcessKey,
  department: OrgKey,
): Required<Pick<InviteSearch, "inviteDepartment" | "inviteProcess">> {
  return { inviteDepartment: department, inviteProcess: process };
}
