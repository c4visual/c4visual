import { randomUUID } from "node:crypto";
import { InterviewConfirmation } from "@c4visual/api-contract";
import { ApiProblem } from "../errors.ts";
import { draftIntentHash } from "./interview-draft-plan.ts";
import type {
  InterviewConfirmationSnapshot,
  InterviewFrozenIntent,
} from "./interview-submit-types.ts";
import type { InterviewSessionContent } from "./session-types.ts";

const changed = () =>
  new ApiProblem("conflict", "Interview confirmation changed", { reason: "confirmation_changed" });
/** Select architecture fields explicitly; adding a provider journal later cannot copy it into consent. */
export function freezeInterviewIntent(content: InterviewSessionContent): InterviewFrozenIntent {
  return structuredClone({
    operations: content.operations,
    generatedBpmn: content.generatedBpmn,
    summaries: content.summaries,
    openPoints: content.openPoints,
    planHash: content.planHash,
    ...(content.draft === undefined ? {} : { draft: content.draft }),
    ...(content.documents === undefined ? {} : { documents: content.documents }),
  });
}
/** An unrelated main SHA alone is not a different proposed change. Carried evidence still is. */
export function interviewResultHash(intent: InterviewFrozenIntent): string {
  return draftIntentHash({
    planHash: intent.planHash,
    summaries: intent.summaries,
    openPoints: intent.openPoints,
    processSummaries: intent.draft?.processSummaries ?? [],
    // Preserve hashes of older frozen consents. New findings displayed to the person are part
    // of their reviewed result, so a changed comparison requires renewed confirmation.
    ...(intent.draft?.preview.findings === undefined
      ? {}
      : { findings: intent.draft.preview.findings }),
  });
}
export function interviewConfirmationHash(
  snapshot: Omit<InterviewConfirmationSnapshot, "confirmationHash">,
): string {
  return draftIntentHash({
    id: snapshot.id,
    revision: snapshot.revision,
    generation: snapshot.generation,
    originalBaseCommit: snapshot.originalBaseCommit,
    baseCommit: snapshot.baseCommit,
    planHash: snapshot.planHash,
    resultHash: snapshot.resultHash,
    createdAt: snapshot.createdAt,
    intent: snapshot.intent,
  });
}
export function prepareInterviewSnapshot(input: {
  readonly revision: number;
  readonly generation: number;
  readonly originalBaseCommit: string | null;
  readonly baseCommit: string;
  readonly content: InterviewSessionContent;
  readonly now: Date;
}): InterviewConfirmationSnapshot {
  const intent = freezeInterviewIntent(input.content);
  if (intent.planHash === null || intent.operations.length === 0 || intent.draft === undefined)
    throw changed();
  const snapshot = {
    id: randomUUID(),
    revision: input.revision,
    generation: input.generation,
    originalBaseCommit: input.originalBaseCommit,
    baseCommit: input.baseCommit,
    planHash: intent.planHash,
    resultHash: interviewResultHash(intent),
    createdAt: input.now.toISOString(),
    confirmedAt: null,
    intent,
  };
  return { ...snapshot, confirmationHash: interviewConfirmationHash(snapshot) };
}
/** Reject tampered/stale stored evidence before it can be confirmed, committed or recovered. */
export function requireInterviewSnapshot(snapshot: InterviewConfirmationSnapshot): void {
  if (
    snapshot.planHash !== snapshot.intent.planHash ||
    snapshot.resultHash !== interviewResultHash(snapshot.intent) ||
    snapshot.confirmationHash !== interviewConfirmationHash(snapshot)
  )
    throw changed();
  confirmationView(snapshot); // Shared strict output schemas also pin complete typed evidence.
}
export function confirmationView(snapshot: InterviewConfirmationSnapshot): InterviewConfirmation {
  const preview = snapshot.intent.draft?.preview;
  if (preview === undefined) throw changed();
  return InterviewConfirmation.parse({
    id: snapshot.id,
    revision: snapshot.revision,
    baseCommit: snapshot.baseCommit,
    planHash: snapshot.planHash,
    confirmationHash: snapshot.confirmationHash,
    createdAt: snapshot.createdAt,
    confirmedAt: snapshot.confirmedAt,
    summaries: snapshot.intent.summaries,
    openPoints: snapshot.intent.openPoints,
    processSummaries: snapshot.intent.draft?.processSummaries ?? [],
    freeText: snapshot.intent.operations.flatMap((operation, operationIndex) =>
      operation.op === "writeDepartmentText" ? [{ operationIndex, operation }] : [],
    ),
    preview,
  });
}
