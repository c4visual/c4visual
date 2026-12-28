import { isElementKey, type ProcessKey } from "@c4visual/model";
import { z } from "zod";
import { DocumentKeySchema, IsoDateTime } from "./primitives";
import { ProposalNumber, ProposalStatus } from "./proposals";
import { DepartmentId } from "./role-mappings";

/**
 * Lifecycle identity shared with sessions; the invitations create invited, cancelled and expired
 * only.
 */
export const INTERVIEW_STATUSES = [
  "invited",
  "active",
  "paused",
  "confirmed",
  "submitting",
  "submitted",
  "cancelled",
  "expired",
  "abandoned",
] as const;
export const OPEN_INTERVIEW_STATUSES = [
  "invited",
  "active",
  "paused",
  "confirmed",
  "submitting",
] as const;
export const InterviewStatus = z.enum(INTERVIEW_STATUSES);
export type InterviewStatus = z.infer<typeof InterviewStatus>;
const Department = DepartmentId.transform((id) => `org:${id}` as const);
// The API uses org keys. DepartmentId also rejects unsafe/path-like and nested identifiers.
const DepartmentKey = z
  .string()
  .startsWith("org:")
  .transform((key) => key.slice(4))
  .pipe(Department);
/**
 * What an interview is mostly about, set by whoever invites (ADR-0017, update 2026-11-17): the
 * interviewer asks about these areas first and goes deeper there. None: the general interview.
 * `roles-and-people` covers roles, headcounts, responsibilities and performers; skills the model
 * cannot hold become open points. `kpis-and-reports` (ADR-0017, update 2026-11-28):
 * the department's KPIs and reports and the fields of the data it maintains. `value-stream`
 * (ADR-0017, update 2026-12-06): the department's processes along the value stream, their stages
 * and hand-offs. Append only: the
 * database check `interviews_focus_areas_check` lists them (a new area needs a migration).
 */
export const INTERVIEW_FOCUS_AREAS = [
  "process-review",
  "master-data",
  "systems",
  "tools-and-spreadsheets",
  "roles-and-people",
  "capabilities",
  "kpis-and-reports",
  "value-stream",
] as const;
export const InterviewFocusArea = z.enum(INTERVIEW_FOCUS_AREAS);
export type InterviewFocusArea = z.infer<typeof InterviewFocusArea>;
/** The inviter's note beside the focus areas, in characters. */
export const INTERVIEW_FOCUS_NOTE_MAX = 500;
/**
 * The focus of one interview: areas in `INTERVIEW_FOCUS_AREAS` order, each once, and an optional
 * note (trimmed; empty means none). Neither may be empty both: send no focus instead.
 */
export const InterviewFocus = z
  .strictObject({
    areas: z
      .array(InterviewFocusArea)
      .max(INTERVIEW_FOCUS_AREAS.length)
      .refine((areas) => new Set(areas).size === areas.length, "each area at most once")
      .transform((areas) => INTERVIEW_FOCUS_AREAS.filter((area) => areas.includes(area))),
    note: z
      .string()
      .trim()
      .max(INTERVIEW_FOCUS_NOTE_MAX)
      .refine((note) => !note.includes("\u0000"), "must not contain a NUL character"),
  })
  .refine((focus) => focus.areas.length > 0 || focus.note.length > 0, "an empty focus is none");
export type InterviewFocus = z.infer<typeof InterviewFocus>;
/** The longest process key an invitation stores (the database checks it too). */
export const INTERVIEW_PROCESS_KEY_MAX = 200;
/**
 * The process a process interview is about (ADR-0017, update 2026-12-12): `process:<id>`, one
 * process of the invited department on `main` when the invitation is made, never archived. Left
 * out or `null`: the department interview.
 */
export const InterviewProcess = z.custom<ProcessKey>(
  (value) =>
    typeof value === "string" &&
    value.length <= INTERVIEW_PROCESS_KEY_MAX &&
    isElementKey(value, "process") &&
    !value.slice("process:".length).includes("."),
  "Expected a process key such as process:o2c",
);
export type InterviewProcess = z.infer<typeof InterviewProcess>;
/**
 * Why an invitation's process was refused (404 `not_found`, `details.reason`): `main` has no such
 * process of the invited department (another department's, or none), or it is archived.
 */
export const INTERVIEW_PROCESS_REFUSALS = [
  "process_not_in_department",
  "process_archived",
] as const;
export const InterviewProcessRefusal = z.enum(INTERVIEW_PROCESS_REFUSALS);
export type InterviewProcessRefusal = z.infer<typeof InterviewProcessRefusal>;
/**
 * What an interview reads of the documents it starts from (ADR-0017, update 2026-12-28, #579): at most
 * this many, and this many UTF-8 bytes of text together. Nothing is cut: more is refused.
 */
export const INTERVIEW_DOCUMENT_LIMITS = { documents: 10, textBytes: 100_000 } as const;
/**
 * The documents an interview drafts a process from: of the invited department, about no process, and
 * with their text on `main`. Sorted, each once. Left out or `null`: an interview without documents.
 */
export const InterviewDocuments = z
  .array(DocumentKeySchema)
  .min(1)
  .max(INTERVIEW_DOCUMENT_LIMITS.documents)
  .refine((keys) => new Set(keys).size === keys.length, "each document at most once")
  .transform((keys) => [...keys].sort());
export type InterviewDocuments = z.infer<typeof InterviewDocuments>;
/**
 * Why the chosen documents were refused (`details.reason`; `details.document` names the first one to
 * blame). 404 `not_found`: `main` has no such document of the department. 409 `conflict`: it has no text
 * here (`url`, or a file that cannot be read), it is about a process already, the texts are too long
 * together, or the person's open interview of the department reads other ones (`details.interviewId`).
 * 503 `service_unavailable`: an admin has not switched this on.
 */
export const INTERVIEW_DOCUMENT_REFUSALS = [
  "document_not_in_department",
  "document_without_text",
  "document_has_process",
  "documents_too_long",
  "open_interview",
  "documents_disabled",
] as const;
export const InterviewDocumentRefusal = z.enum(INTERVIEW_DOCUMENT_REFUSALS);
export type InterviewDocumentRefusal = z.infer<typeof InterviewDocumentRefusal>;
/** A document an interview starts from, as lists show it. */
export const InterviewDocument = z.object({
  document: DocumentKeySchema,
  /** Read-only list metadata: its name on `main`, `null` when `main` has it no longer. */
  name: z.string().nullable().optional(),
  /**
   * Only to the participant, before the interview begins: UTF-8 bytes of what would be sent of its text;
   * `null` when it can no longer be read (gone, linked to a process or without a text since the invitation).
   */
  bytes: z.int().min(0).nullable().optional(),
});
export type InterviewDocument = z.infer<typeof InterviewDocument>;
/** An interview is about one process of the model or about documents without one, never both. */
const PROCESS_OR_DOCUMENTS = {
  message: "Choose a process or documents, not both",
  path: ["documents"],
};
const processOrDocuments = (value: {
  readonly process?: unknown;
  readonly documents?: unknown;
}): boolean => value.process == null || value.documents == null;
export const InterviewInvitation = z.object({
  id: z.uuid(),
  userId: z.uuid(),
  department: DepartmentKey,
  status: InterviewStatus,
  invitedBy: z.uuid().nullable(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  expiresAt: IsoDateTime,
  /** Read-only list metadata. Missing on older/create responses; never inferred from updatedAt. */
  lastParticipantActivityAt: IsoDateTime.nullable().optional(),
  departmentName: z.string().nullable().optional(),
  /** The inviter's focus (ADR-0017, 2026-11-17); `null` or left out: the general interview. */
  focus: InterviewFocus.nullable().optional(),
  /** The process of a process interview (ADR-0017, 2026-12-12); `null` or left out: none. */
  process: InterviewProcess.nullable().optional(),
  /**
   * Read-only list metadata: the process's name on `main`; `null` when `main` has it no longer,
   * left out without a process and on create responses.
   */
  processName: z.string().nullable().optional(),
  /** The documents it starts from (ADR-0017, 2026-12-28); left out: none. */
  documents: z.array(InterviewDocument).optional(),
  proposal: z
    .object({
      number: ProposalNumber,
      status: ProposalStatus,
      changesRequested: z.boolean(),
      canRead: z.boolean(),
    })
    .nullable()
    .optional(),
});
export type InterviewInvitation = z.infer<typeof InterviewInvitation>;
export const CreateInterviewInvitationRequest = z
  .strictObject({
    userId: z.uuid(),
    department: DepartmentKey,
    /** Left out or `null`: the general interview. */
    focus: InterviewFocus.nullable().optional(),
    /**
     * A process interview (ADR-0017, 2026-12-12): a process of `department` on `main`, not
     * archived (else 404 `not_found` with the reason of `INTERVIEW_PROCESS_REFUSALS`). Left out or
     * `null`: the department interview.
     */
    process: InterviewProcess.nullable().optional(),
    /** The documents to draft a process from, checked on `main` (`INTERVIEW_DOCUMENT_REFUSALS`). */
    documents: InterviewDocuments.nullable().optional(),
  })
  .refine(processOrDocuments, PROCESS_OR_DOCUMENTS);
export type CreateInterviewInvitationRequest = z.infer<typeof CreateInterviewInvitationRequest>;
/** RFC 5321's limit for a forward path, and so for any address an invitation can wait for. */
export const INTERVIEW_INVITE_EMAIL_MAX = 254;
/**
 * The address a pending invitation waits for (ADR-0017, update 2026-12-10): trimmed and lower
 * case, so it compares with the sign-in's `email` claim regardless of how either was typed.
 */
export const InterviewInviteEmail = z
  .string()
  .trim()
  .toLowerCase()
  .max(INTERVIEW_INVITE_EMAIL_MAX)
  .pipe(z.email());
export type InterviewInviteEmail = z.infer<typeof InterviewInviteEmail>;
/**
 * An invitation for a person who has not signed in yet (ADR-0017, update 2026-12-10): it waits
 * for their address and becomes an ordinary invitation at their first single sign-on whose
 * `email` claim equals it. The address is the person's only identity until then.
 */
export const PendingInterviewInvitation = z.object({
  id: z.uuid(),
  email: InterviewInviteEmail,
  department: DepartmentKey,
  invitedBy: z.uuid().nullable(),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  /** The inviter's focus; `null`: the general interview. */
  focus: InterviewFocus.nullable(),
  /** Read-only list metadata: the department's name on `main`, `null` when it has none. */
  departmentName: z.string().nullable().optional(),
  /** The process of a process interview; `null` or left out: none (ADR-0017, 2026-12-12). */
  process: InterviewProcess.nullable().optional(),
  /** Read-only list metadata: the process's name on `main`, `null` when it has none. */
  processName: z.string().nullable().optional(),
  /** The documents it starts from; left out: none (ADR-0017, 2026-12-28). */
  documents: z.array(InterviewDocument).optional(),
});
export type PendingInterviewInvitation = z.infer<typeof PendingInterviewInvitation>;
export const CreatePendingInterviewInvitationRequest = z
  .strictObject({
    email: InterviewInviteEmail,
    department: DepartmentKey,
    /** Left out or `null`: the general interview. */
    focus: InterviewFocus.nullable().optional(),
    /** A process interview, checked as in `CreateInterviewInvitationRequest`. */
    process: InterviewProcess.nullable().optional(),
    /** The documents to draft a process from, checked as in `CreateInterviewInvitationRequest`. */
    documents: InterviewDocuments.nullable().optional(),
  })
  .refine(processOrDocuments, PROCESS_OR_DOCUMENTS);
export type CreatePendingInterviewInvitationRequest = z.infer<
  typeof CreatePendingInterviewInvitationRequest
>;
/**
 * Why a pending invitation was refused with 409 `conflict`: the address belongs to an account
 * that has signed in (invite that account instead, `userId`), or one already waits for this
 * address and department.
 */
export const PENDING_INVITATION_CONFLICTS = ["known_account", "pending_exists"] as const;
export const PendingInvitationConflict = z.enum(PENDING_INVITATION_CONFLICTS);
export type PendingInvitationConflict = z.infer<typeof PendingInvitationConflict>;
export const PendingInterviewInvitationResponse = z.object({
  invitation: PendingInterviewInvitation,
});
export type PendingInterviewInvitationResponse = z.infer<typeof PendingInterviewInvitationResponse>;
export const PendingInterviewInvitationsResponse = z.object({
  items: z.array(PendingInterviewInvitation).max(200),
  nextCursor: z.uuid().nullable(),
});
export type PendingInterviewInvitationsResponse = z.infer<
  typeof PendingInterviewInvitationsResponse
>;
export const StartOwnInterviewRequest = z.strictObject({
  department: DepartmentKey,
  /**
   * The documents to draft a process from (ADR-0017, 2026-12-28). An open interview of the person in
   * the department is only answered when it reads the same ones, else 409 `open_interview`.
   */
  documents: InterviewDocuments.nullable().optional(),
});
export type StartOwnInterviewRequest = z.infer<typeof StartOwnInterviewRequest>;
/** The documents of a department an interview can start from (#579): about no process, with a text on `main`. */
export const InterviewDocumentChoicesQuery = z.strictObject({ department: DepartmentKey });
export type InterviewDocumentChoicesQuery = z.infer<typeof InterviewDocumentChoicesQuery>;
export const InterviewDocumentChoicesResponse = z.object({
  documents: z.array(
    z.object({
      document: DocumentKeySchema,
      /** UTF-8 bytes of what is sent of the text: pictures count with their description only. */
      bytes: z.int().min(0),
    }),
  ),
});
export type InterviewDocumentChoicesResponse = z.infer<typeof InterviewDocumentChoicesResponse>;
export const InterviewParams = z.strictObject({ id: z.uuid() });
export const InterviewListQuery = z.strictObject({
  cursor: z.uuid().optional(),
  limit: z
    .union([
      z.int(),
      z
        .string()
        .regex(/^[0-9]{1,3}$/)
        .transform(Number),
    ])
    .pipe(z.int().min(1).max(200))
    .optional(),
});
export type InterviewListQuery = z.infer<typeof InterviewListQuery>;
export const InterviewInvitationsResponse = z.object({
  items: z.array(InterviewInvitation).max(200),
  nextCursor: z.uuid().nullable(),
});
export const InterviewInvitationResponse = z.object({
  invitation: InterviewInvitation,
  otherOpenInterviews: z.int().min(0),
});
export const OwnInterviewResponse = InterviewInvitationResponse.extend({ created: z.boolean() });
export const InterviewKnownUsersResponse = z.object({
  users: z
    .array(
      z.object({
        id: z.uuid(),
        displayName: z.string().nullable(),
        /**
         * What tells namesakes apart in the picker: the email from the sign-in, else a local
         * account's user name; never the account id (an OIDC `sub` is no name either).
         */
        login: z.string().nullable(),
      }),
    )
    .max(200),
  nextCursor: z.uuid().nullable(),
});

export type InterviewParams = z.infer<typeof InterviewParams>;
export type InterviewInvitationsResponse = z.infer<typeof InterviewInvitationsResponse>;
export type InterviewInvitationResponse = z.infer<typeof InterviewInvitationResponse>;
export type OwnInterviewResponse = z.infer<typeof OwnInterviewResponse>;
export type InterviewKnownUsersResponse = z.infer<typeof InterviewKnownUsersResponse>;
