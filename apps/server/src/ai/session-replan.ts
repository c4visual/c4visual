import type { InterviewSessionStore, SessionWriter } from "./session-store.ts";
import type { InterviewReplan, InterviewReplanResult } from "./session-types.ts";

/** The pinned SHA is supplied by ModelService, not a client ref or a second resolve. */
export async function resumeInterviewSession(options: {
  readonly store: InterviewSessionStore;
  readonly interviewId: string;
  readonly userId: string;
  readonly writer: SessionWriter;
  readonly pinnedMain: string | null;
  readonly signal: AbortSignal;
  readonly replan?: InterviewReplan;
  /** Private exact login captured by the authenticated route; never a client payload. */
  readonly loginSessionHash?: string;
}) {
  const { store, interviewId, userId, writer, pinnedMain, signal, replan } = options;
  const snapshot = await store.resume(
    interviewId,
    userId,
    writer,
    pinnedMain,
    options.loginSessionHash,
  );
  // No fake successful nonempty replay: the caller provides the real worker, path and gate adapter.
  if (snapshot.session.replanState === "ready" || replan === undefined || signal.aborted)
    return snapshot;
  const claim = await store.claimReplan(interviewId, userId, writer, options.loginSessionHash);
  let result: InterviewReplanResult;
  try {
    result = await replan(claim.input, signal);
    if (signal.aborted) result = { ok: false, issues: [{ kind: "replan", reason: "interrupted" }] };
  } catch {
    // Never persist arbitrary exception text that can contain foreign source or provider data.
    result = {
      ok: false,
      issues: [{ kind: "replan", reason: signal.aborted ? "interrupted" : "unavailable" }],
    };
  }
  await store.finishReplan(
    interviewId,
    userId,
    writer,
    { ...claim, candidateMainCommit: pinnedMain },
    result,
    options.loginSessionHash,
  );
  return store.read(interviewId, userId);
}
