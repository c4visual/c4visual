import { isElementKey, type ProcessKey } from "@c4visual/model";
import { z } from "zod";
import { EDIT_LIMITS, EditOperationSchema, InterviewOperationSchema } from "./edits";
import { InterviewWriter } from "./interview-sessions";
import { ModelElementSchema, StepSequencesSchema } from "./payloads";
import {
  CommitId,
  DiagnosticCodeSchema,
  DocumentKeySchema,
  ElementKeySchema,
  OrgKeySchema,
  SafeRelativePath,
  SeveritySchema,
} from "./primitives";
import { ProcessDescriptionSchema } from "./process-description";
import { ProcessDraftSummarySchema } from "./process-draft-summary";

/** Trusted interview whole-history bound (the stored draft history and the confirmed submit
 * replay, ADR-0022); every other request, including a participant's manual correction, stays at
 * EDIT_LIMITS.operations (50). */
export const INTERVIEW_DRAFT_MAX_OPERATIONS = 200;
export const InterviewOperationsSchema = z
  .array(InterviewOperationSchema)
  .min(1)
  .max(INTERVIEW_DRAFT_MAX_OPERATIONS)
  .readonly();
const ProcessKeySchema = z.custom<ProcessKey>((value) => isElementKey(value, "process"));
/** Scoped findings use real diagnostic identities/deltas. Only safe domain messages carry params;
 * technical or out-of-scope details remain an explicit generic finding, never guessed prose. */
const InterviewFinding = z.strictObject({
  code: DiagnosticCodeSchema,
  severity: SeveritySchema,
  params: z
    .record(z.string(), z.union([z.string(), z.number(), z.array(z.string()).readonly()]))
    .readonly()
    .optional(),
  target: ElementKeySchema.optional(),
});
export const InterviewFindingsSchema = z.strictObject({
  current: z.array(InterviewFinding),
  introduced: z.array(InterviewFinding),
  resolved: z.array(InterviewFinding),
  names: z.record(z.string(), z.string()),
  steps: z.record(z.string(), z.record(z.string(), z.string())),
});
/**
 * Actual compiled own elements, catalog names only (plus the key/kind/name of another department's
 * role an own step or lane performs, ADR-0017 2026-11-11, and the key/kind/name and aliases of
 * other departments' KPIs, ADR-0017 2026-11-28, and the key/kind/name and stages of other
 * departments' processes, ADR-0017 2026-12-06), and rendered diagrams; never a company-wide
 * model. The catalog's fields are those of the data the department maintains or writes.
 */
export const InterviewDraftPreview = z.strictObject({
  baseCommit: CommitId.nullable(),
  planHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  department: OrgKeySchema,
  elements: z.array(ModelElementSchema),
  catalog: z.array(
    z.strictObject({
      key: ElementKeySchema,
      kind: z.string(),
      name: z.string(),
      /** Another department's KPI only: its other names (C4V-KPI-008 compares them). */
      aliases: z.array(z.string()).optional(),
      /** Another department's process only: the stages it sits on (ADR-0043). */
      stages: z.array(ElementKeySchema).optional(),
    }),
  ),
  stepSequences: StepSequencesSchema,
  diagnostics: z.array(
    z.strictObject({
      code: DiagnosticCodeSchema,
      severity: SeveritySchema,
      path: SafeRelativePath.optional(),
    }),
  ),
  findings: InterviewFindingsSchema.optional(),
  /**
   * The base names of own elements the draft renames, by key: the confirmation says "the role
   * „Einkäufer/in“ is now called …". Absent when nothing is renamed and in older stored drafts.
   */
  previousNames: z.record(z.string(), z.string()).optional(),
  /**
   * The own processes whose diagram this interview generated, sorted: a correction may rename
   * their steps (the diagram is generated again), never those of a diagram drawn before the
   * interview. Absent when there is none and in older stored drafts.
   */
  generated: z.array(ProcessKeySchema).optional(),
  /**
   * The documents this interview reads (ADR-0017, 2026-12-28), sorted by key, and what each is about in
   * the draft. Absent in an interview without documents; one `main` no longer has is left out.
   */
  documents: z
    .array(
      z.strictObject({
        document: DocumentKeySchema,
        name: z.string(),
        describes: z.array(
          z.strictObject({ process: ProcessKeySchema, step: z.string().optional() }),
        ),
      }),
    )
    .optional(),
  bpmn: z.array(
    z.strictObject({ process: ProcessKeySchema, path: SafeRelativePath, content: z.string() }),
  ),
});
export type InterviewDraftPreview = z.infer<typeof InterviewDraftPreview>;
export const InterviewDraftResponse = z.strictObject({
  revision: z.int().min(0),
  stale: z.boolean(),
  preview: InterviewDraftPreview.nullable(),
  processSummaries: z.array(ProcessDraftSummarySchema),
});
export type InterviewDraftResponse = z.infer<typeof InterviewDraftResponse>;
const Correction = {
  writer: InterviewWriter,
  revision: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  requestId: z.uuid(),
};
/** A participant's manual correction (ADR-0022): 1 to `EDIT_LIMITS.operations` ordinary
 * operations. No `writeDepartmentText`: free text comes only from the interview's draft tools. */
export const CorrectInterviewDraftRequest = z.strictObject({
  ...Correction,
  operations: z.array(EditOperationSchema).min(1).max(EDIT_LIMITS.operations).readonly(),
});
export const SetInterviewProcessRequest = z.strictObject({
  ...Correction,
  description: ProcessDescriptionSchema,
});
