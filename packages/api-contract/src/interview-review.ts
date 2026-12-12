import { z } from "zod";
import { InterviewProposalEvidenceRecord } from "./interview-submit";
import { InterviewFocus, InterviewProcess } from "./interviews";
import { CommitId, IsoDateTime, SafeRelativePath } from "./primitives";
import { ElementNames, ElementParents, StepNames } from "./upload";

/** Architecture comes from the immutable initial proposal; private conversation is separately gated. */
export const InterviewProposalReview = z.strictObject({
  initialCommit: CommitId.nullable(),
  /** The inviter's focus of the interview (ADR-0017, 2026-11-17); left out by older servers. */
  focus: InterviewFocus.nullable().optional(),
  /**
   * The process of a process interview (ADR-0017, 2026-12-12), its name in `names`; `null` or
   * left out: a department interview. The review marks operations on other processes.
   */
  process: InterviewProcess.nullable().optional(),
  evidence: InterviewProposalEvidenceRecord.nullable(),
  names: ElementNames,
  parents: ElementParents,
  steps: StepNames,
  freeTextFiles: z
    .array(
      z.strictObject({
        path: SafeRelativePath,
        text: z.string().max(64000).nullable(),
        truncated: z.boolean(),
      }),
    )
    .max(200),
  transcript: z.discriminatedUnion("state", [
    z.strictObject({
      state: z.literal("available"),
      messages: z
        .array(
          z.strictObject({
            id: z.uuid(),
            role: z.enum(["user", "assistant"]),
            text: z.string().max(10000),
            createdAt: IsoDateTime,
            complete: z.boolean(),
            truncated: z.boolean(),
          }),
        )
        .max(100),
      omitted: z.int().min(0),
    }),
    z.strictObject({ state: z.enum(["restricted", "pruned", "retention_ended"]) }),
  ]),
});
export type InterviewProposalReview = z.infer<typeof InterviewProposalReview>;
