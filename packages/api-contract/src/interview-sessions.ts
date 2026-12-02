import { z } from "zod";
import { AiDataNotice, INTERVIEW_NOTICE_VERSION, InterviewBudgetState } from "./ai-settings";
import { OperationSummarySchema } from "./edit-summaries";
import { InterviewInvitation } from "./interviews";
import { CommitId, IsoDateTime } from "./primitives";
import { ProcessDraftOpenPointSchema, ProcessDraftSummarySchema } from "./process-draft-summary";

export const SESSION_REPLAN_STATES = ["ready", "replan_required", "replanning", "refused"] as const;
export const SessionReplanState = z.enum(SESSION_REPLAN_STATES);
export type SessionReplanState = z.infer<typeof SessionReplanState>;
export const InterviewWriter = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  generation: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
});
export type InterviewWriter = z.infer<typeof InterviewWriter>;
/** Begins an invited interview, or accepts the current notice again for an existing session. */
export const BeginInterviewRequest = z.strictObject({
  noticeVersion: z.literal(INTERVIEW_NOTICE_VERSION),
  /**
   * The participant's choice beside the data notice (ADR-0036): a mail when a reviewer asks a
   * Rückfrage on the interview's proposal. Left out or `false`: no mail (the default); a later
   * begin that leaves it out keeps what was chosen.
   */
  mailNotifications: z.boolean().optional(),
});
export const AcquireInterviewWriterRequest = z.strictObject({
  takeover: z.boolean(),
  writer: InterviewWriter.optional(),
});
export const InterviewWriterRequest = z.strictObject({ writer: InterviewWriter });
export const InterviewWriterResponse = z.object({
  writable: z.boolean(),
  writer: InterviewWriter.nullable(),
  leaseExpiresAt: IsoDateTime,
});
export const InterviewHeartbeatResponse = z.object({ leaseExpiresAt: IsoDateTime });
const SessionIssue = z.strictObject({
  kind: z.enum(["planner", "compiler", "replan"]),
  operationIndex: z.int().min(0).optional(),
  reason: z.string(),
  path: z.string().optional(),
});
export const InterviewSessionOpenPoint = z.union([SessionIssue, ProcessDraftOpenPointSchema]);
export const InterviewSessionResponse = z.object({
  invitation: InterviewInvitation,
  aiAvailable: z.boolean(),
  dataNotice: AiDataNotice,
  session: z
    .object({
      firstStartedAt: IsoDateTime,
      lastParticipantActivityAt: IsoDateTime,
      revision: z.int().min(0),
      generation: z.int().min(0),
      leaseExpiresAt: IsoDateTime.nullable(),
      turnRunning: z.boolean(),
      replanState: SessionReplanState,
      needsReconfirmation: z.boolean(),
      /** False while the session's accepted notice is older than INTERVIEW_NOTICE_VERSION. */
      noticeAccepted: z.boolean(),
      originalBaseCommit: CommitId.nullable(),
      acceptedBaseCommit: CommitId.nullable(),
      candidateMainCommit: CommitId.nullable(),
      contentPrunedAt: IsoDateTime.nullable(),
      transcript: z.array(
        z.object({
          id: z.uuid(),
          role: z.enum(["user", "assistant"]),
          text: z.string(),
          createdAt: IsoDateTime,
          complete: z.boolean(),
        }),
      ),
      summaries: z.array(OperationSummarySchema),
      openPoints: z.array(InterviewSessionOpenPoint),
      replanIssues: z.array(InterviewSessionOpenPoint),
      processSummaries: z.array(ProcessDraftSummarySchema).optional(),
      /** Token use of this interview; left out by older servers. */
      budget: InterviewBudgetState.optional(),
      /**
       * The assistant may open the conversation (a turn with `opening`): the notice is accepted
       * and nothing was sent to the provider yet. Left out by older servers.
       */
      canOpen: z.boolean().optional(),
    })
    .nullable(),
});
export type InterviewSessionResponse = z.infer<typeof InterviewSessionResponse>;
