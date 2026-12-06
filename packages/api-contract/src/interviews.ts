import { z } from "zod";
import { IsoDateTime } from "./primitives";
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
export const CreateInterviewInvitationRequest = z.strictObject({
  userId: z.uuid(),
  department: DepartmentKey,
  /** Left out or `null`: the general interview. */
  focus: InterviewFocus.nullable().optional(),
});
export type CreateInterviewInvitationRequest = z.infer<typeof CreateInterviewInvitationRequest>;
export const StartOwnInterviewRequest = z.strictObject({ department: DepartmentKey });
export type StartOwnInterviewRequest = z.infer<typeof StartOwnInterviewRequest>;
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
