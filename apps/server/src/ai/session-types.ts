import type { InterviewDocumentPoint, InterviewDraftPreview } from "@c4visual/api-contract";
import type {
  DocumentKey,
  DocumentTarget,
  InterviewOperation,
  OperationSummary,
  ProcessDescription,
  ProcessDraftOpenPoint,
  ProcessDraftSummary,
  ProcessKey,
} from "@c4visual/model";
import type { BudgetJson } from "./budget-request.ts";

export { SESSION_REPLAN_STATES, type SessionReplanState } from "@c4visual/api-contract";
export const SESSION_TURN_STATES = ["claimed", "complete", "aborted", "failed"] as const;
export type SessionTurnState = (typeof SESSION_TURN_STATES)[number];
/**
 * The stop reasons a failed turn keeps, so a repeated request id answers with the original stop.
 * Only the turn-start preview's stops change what the participant may do: the text was
 * never published, so it is sent again as a new request. `draft_queue_timeout` is the preview's
 * queue wait running out (InterviewStates G); `draft_unavailable` every other pool refusal
 * (state F).
 */
export const SESSION_TURN_STOP_REASONS = [
  "draft_unavailable",
  "draft_queue_timeout",
  "refusal",
] as const;
export type SessionTurnStopReason = (typeof SESSION_TURN_STOP_REASONS)[number];
export interface InterviewSessionMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly createdAt: string;
  readonly complete: boolean;
}
export type InterviewSessionOpenPoint =
  | ProcessDraftOpenPoint
  | InterviewDocumentPoint
  | {
      readonly kind: "planner" | "compiler" | "replan";
      readonly operationIndex?: number;
      readonly reason: string;
      readonly path?: string;
    };
/** Server-produced binding of an active generated segment; never an overlay ownership guess. */
export interface InterviewProcessBinding {
  readonly process: ProcessKey;
  readonly path: string;
  readonly start: number;
  readonly count: number;
  readonly operationsHash: string;
  readonly description: ProcessDescription;
}
export interface InterviewDraftState {
  readonly preview: InterviewDraftPreview;
  readonly processes: readonly InterviewProcessBinding[];
  readonly processSummaries: readonly ProcessDraftSummary[];
}
/** A document whose text the conversation reads (`interview-documents.ts`). */
export interface InterviewReadDocument {
  readonly document: DocumentKey;
  readonly name: string;
  /** The content id of the text the conversation reads (`ModelDocument.content`). */
  readonly content: string;
}
/**
 * Where the interview puts a document, without the lines `main` has: those come from `main` with every plan, so what
 * somebody else adds or removes meanwhile stays theirs.
 */
export interface InterviewDocumentPlaces {
  readonly document: DocumentKey;
  readonly places: readonly DocumentTarget[];
}
/** Pending intent only. Architecture remains in Git; a stale snapshot is never a current preview. */
export interface InterviewSessionContent {
  readonly operations: readonly InterviewOperation[];
  readonly generatedBpmn: readonly { readonly path: string; readonly content: string }[];
  readonly summaries: readonly OperationSummary[];
  readonly openPoints: readonly InterviewSessionOpenPoint[];
  readonly transcript: readonly InterviewSessionMessage[];
  /**
   * Server-only complete provider blocks, wired by the turn loop; never returned by a session read.
   */
  readonly providerHistory: readonly BudgetJson[];
  readonly planHash: string | null;
  /**
   * The documents whose texts the conversation reads (ADR-0017, 2026-12-28), written with its first call
   * and never changed: the interview may put exactly these at processes and steps. Absent: none.
   */
  readonly documents?: readonly InterviewReadDocument[];
  /** With `documents`: the places the interview gave them, sorted by document; one without any is left out. */
  readonly documentPlaces?: readonly InterviewDocumentPlaces[];
  /** Optional for pre-draft sessions; opaque ownership bindings are never public DTO fields. */
  readonly draft?: InterviewDraftState;
}
export function emptySessionContent(): InterviewSessionContent {
  return {
    operations: [],
    generatedBpmn: [],
    summaries: [],
    openPoints: [],
    transcript: [],
    providerHistory: [],
    planHash: null,
  };
}
export interface InterviewReplanRequest {
  readonly interviewId: string;
  readonly department: `org:${string}`;
  readonly originalBaseCommit: string | null;
  readonly acceptedBaseCommit: string | null;
  readonly candidateMainCommit: string | null;
  readonly revision: number;
  readonly generation: number;
  readonly content: InterviewSessionContent;
}
export type InterviewReplanResult =
  | { readonly ok: true; readonly content: InterviewSessionContent }
  | { readonly ok: false; readonly issues: readonly InterviewSessionOpenPoint[] };
/** The real worker, path and gate replay. A missing port means blocked, never mock success. */
export type InterviewReplan = (
  input: InterviewReplanRequest,
  signal: AbortSignal,
) => Promise<InterviewReplanResult>;
