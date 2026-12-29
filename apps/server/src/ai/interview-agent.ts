import { createHash } from "node:crypto";
import type {
  MessageCreateParamsStreaming,
  ToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/messages";
import type { AiProviderFailure, AiSettings, InterviewStreamTool } from "@c4visual/api-contract";
import type { CompileResult } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import { createInterviewDraftTools, type InterviewToolResult } from "@c4visual/mcp";
import { type CompanyModel, type DocumentKey, elementKey } from "@c4visual/model";
import { z } from "zod";
import { authorizeChange } from "../auth/permissions.ts";
import { hashToken } from "../auth/sessions.ts";
import type { Database } from "../db/client.ts";
import { ApiProblem } from "../errors.ts";
import { CompilePoolError } from "../model/compile-pool.ts";
import type { DiagramNodesFunction } from "../model/diagram-nodes.ts";
import type { ModelService } from "../model/model-service.ts";
import { readBriefingForInterview } from "./briefing.ts";
import { runBudgetedCall } from "./budget.ts";
import { freezeBudgetRequest } from "./budget-request.ts";
import { interviewBudgetState } from "./budget-state.ts";
import {
  type InterviewAnthropic,
  InterviewAnthropicError,
  type InterviewAnthropicProblem,
  isProviderFailure,
} from "./interview-anthropic.ts";
import { documentsOf, readInterviewDocuments } from "./interview-documents.ts";
import { draftIntentHash } from "./interview-draft-plan.ts";
import type {
  InterviewDraftActor,
  InterviewDraftService,
  InterviewTurnCursor,
} from "./interview-drafts.ts";
import {
  appendInterviewCall,
  appendInterviewMessage,
  INTERVIEW_AGENT_LIMITS,
  InterviewHistoryError,
  interruptInterviewTools,
  readInterviewHistory,
  startInterviewHistory,
  withoutInterviewTurn,
} from "./interview-history.ts";
import { bpmnTaskNames, interviewProcessContext } from "./interview-process-context.ts";
import {
  interviewPromptPrefix,
  interviewUserMessage,
  sentInterviewContext,
} from "./interview-prompt.ts";
import { focusOf, processOf } from "./invitations.ts";
import type { InterviewSessionStore, SessionWriter } from "./session-store.ts";
import type { SessionTurnStopReason } from "./session-types.ts";

export type InterviewAgentStop =
  | InterviewAnthropicProblem
  | "ai_disabled"
  | "budget_exhausted"
  | "count_failed"
  | "policy_changed"
  | "accounting_unavailable"
  | "usage_unknown"
  | "interrupted"
  | "turn_limit"
  | "context_limit"
  | "invalid_history"
  | "request_in_progress"
  | "request_not_completed"
  | SessionTurnStopReason;
export interface InterviewAgentResult {
  readonly kind: "complete" | "stopped" | "duplicate";
  readonly turnId: string;
  readonly revision: number;
  readonly reason?: InterviewAgentStop;
  /** Only the actual denied reservation identifies this cap; retries may have no carrier. */
  readonly budgetScope?: "interview" | "month";
}
/** Safe transport notifications only. No tool input/result or native provider blocks. */
export type InterviewAgentObservation =
  | { readonly type: "started"; readonly turnId: string; readonly revision: number }
  | {
      readonly type: "tool";
      readonly turnId: string;
      readonly revision: number;
      readonly tool: InterviewStreamTool;
      readonly phase: "started" | "completed" | "refused";
    }
  | { readonly type: "draft"; readonly turnId: string; readonly revision: number };
export interface InterviewAgentOptions {
  readonly db: Database;
  readonly sessions: InterviewSessionStore;
  readonly drafts: InterviewDraftService;
  readonly anthropic: InterviewAnthropic | null;
  /** Private lower-only delivery bound; a sink can never hold a turn beyond five seconds. */
  readonly textDeliveryTimeoutMs?: number;
  readonly now?: () => Date;
  readonly log?: {
    error(details: object, message: string): void;
    /** A stopped turn's reason and counts (2026-11-17): no answer, draft or provider content. */
    warn?(details: object, message: string): void;
  };
  /**
   * A provider call of a turn failed with this class, after its retries: for the admin
   * page's "last failure". The class and the time only, never the turn or its participant.
   */
  readonly providerFailed?: (reason: AiProviderFailure, at: Date) => void;
  /**
   * The compile of a commit (`ModelService.compiledCommit`): a process interview's first call
   * reads its process there (ADR-0017, 2026-12-12). Without it a process interview's prefix
   * carries no process.
   */
  readonly compiledCommit?: (commit: string) => Promise<CompileResult>;
  /**
   * The flow nodes of a BPMN file of a commit (`ModelService.diagramNodes`), `null` without a
   * readable one: a process interview takes the labels of the tasks without a step from them
   * (#426). Without it they go by id.
   */
  readonly diagramNodes?: (commit: string, path: string) => ReturnType<DiagramNodesFunction>;
  /**
   * The texts of blobs by their content ids (`ModelService.readBlobs`): the first call of an interview that
   * starts from documents reads them there (ADR-0017, 2026-12-28).
   */
  readonly readBlobs?: ModelService["readBlobs"];
}
const TurnInput = z
  .strictObject({
    id: z.uuid(),
    requestId: z.uuid(),
    revision: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
    locale: z.enum(["de", "en"]),
    text: z
      .string()
      .min(1)
      .max(INTERVIEW_AGENT_LIMITS.textBytes)
      .refine(
        (text) =>
          text.trim().length > 0 &&
          // PostgreSQL's `jsonb` session content holds no NUL character.
          !text.includes("\u0000") &&
          Buffer.byteLength(text, "utf8") <= INTERVIEW_AGENT_LIMITS.textBytes,
      )
      .optional(),
    /** The assistant's opening reply after "Interview beginnen": no participant text. */
    opening: z.literal(true).optional(),
  })
  .refine((input) => (input.text === undefined) === (input.opening === true));
/** Application-defined UUIDv8: one immutable billing identity for a durable turn/ordinal. */
export function interviewCallId(turnId: string, ordinal: number): string {
  if (
    !z.uuid().safeParse(turnId).success ||
    !Number.isInteger(ordinal) ||
    ordinal < 0 ||
    ordinal >= INTERVIEW_AGENT_LIMITS.callsPerTurn
  )
    throw new Error("Invalid interview call identity");
  const bytes = createHash("sha256")
    .update(`c4visual/interview-call/v1/${turnId}/${ordinal}`)
    .digest();
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x80;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
const interrupted = () =>
  new ApiProblem("conflict", "Interview state changed", { reason: "interrupted" });

class TextDeliveryError extends Error {
  readonly reason: "interrupted" | "timeout" | "text_delivery_failed";
  constructor(reason: "interrupted" | "timeout" | "text_delivery_failed") {
    super("Interview text delivery stopped");
    this.reason = reason;
  }
}
/** Abort cannot undo a sink side effect: the sink must check this signal after its own awaits. */
async function deliverText(
  turnSignal: AbortSignal,
  timeoutMs: number,
  run: (signal: AbortSignal) => Promise<void>,
): Promise<void> {
  const deadline = new AbortController();
  const signal = AbortSignal.any([turnSignal, deadline.signal]);
  let expired = false;
  const timer = setTimeout(() => {
    expired = true;
    deadline.abort();
  }, timeoutMs);
  const failure = () =>
    new TextDeliveryError(
      turnSignal.aborted ? "interrupted" : expired ? "timeout" : "text_delivery_failed",
    );
  let abort: () => void = () => {};
  try {
    await new Promise<void>((resolve, reject) => {
      abort = () => reject(failure());
      signal.addEventListener("abort", abort, { once: true });
      // Install cancellation before invocation, including synchronous throws and already-ended turns.
      Promise.resolve()
        .then(async () => {
          if (signal.aborted) throw failure();
          await run(signal);
          if (signal.aborted) throw failure();
        })
        .then(resolve, reject);
    });
    if (signal.aborted) throw failure();
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
    // Fence a losing asynchronous sink even when it ignores rejection of the enclosing race.
    deadline.abort();
  }
}

/** Concrete Anthropic interview coordinator. SQL claims/fences, not this map, are authoritative. */
export class InterviewAgent {
  private readonly options: InterviewAgentOptions;
  private readonly textDeliveryTimeoutMs: number;
  private readonly active = new Map<string, Map<string, AbortController>>();
  constructor(options: InterviewAgentOptions) {
    this.options = options;
    const timeoutMs = options.textDeliveryTimeoutMs ?? 5000;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 5000)
      throw new Error("Invalid interview text delivery timeout");
    this.textDeliveryTimeoutMs = timeoutMs;
  }
  cancel(id: string): void {
    for (const controller of this.active.get(id)?.values() ?? []) controller.abort();
  }
  cancelTurns(turnIds: readonly string[]): void {
    const ended = new Set(turnIds);
    for (const group of this.active.values())
      for (const [turnId, controller] of group) if (ended.has(turnId)) controller.abort();
  }
  cancelAll(): void {
    for (const id of this.active.keys()) this.cancel(id);
  }
  /**
   * A process interview's process at `commit` (the session's accepted base, `main` when the
   * interview began), `null` for a department interview; `found: false` when the commit has it no
   * longer in the interview's `department`, archived or moved included (ADR-0017, update
   * 2026-12-12; #426).
   */
  private async processContext(
    process: ReturnType<typeof processOf>,
    department: string,
    commit: string | null,
    compiled: () => Promise<CompileResult>,
    locale: Locale,
  ) {
    if (process === null || this.options.compiledCommit === undefined) return null;
    if (commit === null) return { key: process, found: false };
    const result = await compiled();
    const element = result.model.elements[process];
    const bpmnFile = element?.kind === "process" ? element.bpmnFile : undefined;
    const taskNames =
      bpmnFile === undefined || this.options.diagramNodes === undefined
        ? {}
        : bpmnTaskNames(await this.options.diagramNodes(commit, bpmnFile));
    return interviewProcessContext(
      result,
      process,
      elementKey("org", department),
      locale,
      undefined,
      taskNames,
    );
  }
  /**
   * The org structure the briefing's org notes follow (ADR-0017, update 2026-12-12): the model
   * at `commit`, `main` when the interview began. `null` without one or when it cannot be
   * compiled: the interview then receives the department's own note only, never fails for it.
   */
  private async orgModel(
    commit: string | null,
    compiled: () => Promise<CompileResult>,
  ): Promise<CompanyModel | null> {
    if (commit === null || this.options.compiledCommit === undefined) return null;
    try {
      return (await compiled()).model;
    } catch {
      return null;
    }
  }
  /** The texts an interview starts from, on its accepted base; an interview without them never gets here. */
  private async documentTexts(
    documents: readonly DocumentKey[],
    department: string,
    compiled: () => Promise<CompileResult>,
  ) {
    const { readBlobs } = this.options;
    if (readBlobs === undefined) throw new Error("No reader for the interview's documents");
    const { model } = await compiled();
    return readInterviewDocuments({ readBlobs }, model, elementKey("org", department), documents);
  }
  private now(): Date {
    return this.options.now?.() ?? new Date();
  }
  private track(id: string, turnId: string, controller: AbortController): () => void {
    const group = this.active.get(id) ?? new Map<string, AbortController>();
    group.set(turnId, controller);
    this.active.set(id, group);
    return () => {
      group.delete(turnId);
      if (!group.size) this.active.delete(id);
    };
  }
  /**
   * A private integration port for the AI routes; no HTTP route or client-selected provider is
   * added here.
   */
  async turn(input: {
    readonly id: string;
    readonly actor: InterviewDraftActor;
    readonly writer: SessionWriter;
    readonly revision: number;
    readonly requestId: string;
    readonly locale: Locale;
    /** The participant's answer; absent with `opening`. */
    readonly text?: string;
    /** The opening reply: only while the conversation is empty (the participant just began). */
    readonly opening?: true;
    readonly signal?: AbortSignal;
    /** Check the delivery signal again after asynchronous work and immediately before emission. */
    readonly onText?: (delta: string, signal: AbortSignal) => void | Promise<void>;
    readonly observe?: (
      event: InterviewAgentObservation,
      signal: AbortSignal,
    ) => void | Promise<void>;
  }): Promise<InterviewAgentResult> {
    const parsed = TurnInput.safeParse({
      id: input.id,
      requestId: input.requestId,
      revision: input.revision,
      locale: input.locale,
      text: input.text,
      opening: input.opening,
    });
    if (!parsed.success) throw new ApiProblem("bad_request", "Invalid interview turn");
    const { actor, writer } = input;
    const { id, requestId, revision, locale, text, opening } = parsed.data;
    const initial = await this.options.sessions.checkWriter(id, actor.userId, writer);
    const department = elementKey("org", initial.interview.department);
    const principal = await actor.principal();
    if (
      !principal ||
      principal.userId !== actor.userId ||
      principal.tokenId !== null ||
      !authorizeChange(principal, {
        action: "propose",
        transport: "interview",
        target: "main",
        paths: [`departments/${initial.interview.department}/interview.c4v`],
      }).allowed
    )
      throw new ApiProblem("forbidden", "Interview permission ended");
    const anthropic = this.options.anthropic;
    if (!anthropic)
      throw new ApiProblem("service_unavailable", "Interview AI is unavailable", {
        reason: "missing_key",
      });
    const claimed = await this.options.sessions.claimTurn(id, actor.userId, writer, {
      requestId,
      revision,
      inputHash: draftIntentHash(opening ? { opening, locale } : { text, locale }),
    });
    if (!claimed.launch || claimed.fence === null)
      return {
        kind: "duplicate",
        turnId: claimed.turn.id,
        revision: claimed.turn.revision,
        ...(claimed.turn.status === "complete"
          ? {}
          : {
              // A repeat names the stop if the text was never published or was removed,
              // so a lost first response still lets the participant send the text again.
              reason:
                claimed.turn.status === "claimed"
                  ? ("request_in_progress" as const)
                  : claimed.turn.status === "failed" && claimed.turn.stopReason !== null
                    ? claimed.turn.stopReason
                    : ("request_not_completed" as const),
            }),
      };
    const cursor: InterviewTurnCursor = { fence: claimed.fence };
    const controller = new AbortController();
    const signal = input.signal
      ? AbortSignal.any([controller.signal, input.signal])
      : controller.signal;
    const release = this.track(id, cursor.fence.turnId, controller);
    let finish: "complete" | "aborted" | "failed" = "failed";
    let durableStop: SessionTurnStopReason | null = null;
    let poll: ReturnType<typeof setInterval> | undefined;
    let polling = false;
    let calls = 0;
    let toolCount = 0;
    const stopped = (
      reason: InterviewAgentStop,
      budgetScope?: "interview" | "month",
    ): InterviewAgentResult => {
      // The live run of 2026-11-17 ended a long answer with no reason in the log: the
      // reason and the counts are logged, never the answer, the draft or provider content.
      if (reason !== "interrupted")
        this.options.log?.warn?.(
          { dependency: "interview_agent", interviewId: id, reason, calls, tools: toolCount },
          "Interview turn stopped",
        );
      return {
        kind: "stopped",
        turnId: cursor.fence.turnId,
        revision: cursor.fence.revision,
        reason,
        ...(reason === "budget_exhausted" && budgetScope !== undefined ? { budgetScope } : {}),
      };
    };
    try {
      const documents = documentsOf(initial.interview);
      const host = await this.options.drafts.bindTurn({
        cursor,
        actor,
        locale,
        signal,
        documents,
      });
      const tools = createInterviewDraftTools(host);
      // Revision is deliberately NOT a polling predicate: this same turn advances it during tools.
      // Every publication still uses the exact cursor revision under the canonical SQL lock.
      // Each check reads everything again, nothing is cached across checks: the
      // principal (grants, then roles and exact login), then ONE plain read of the policy, the
      // exact login and the session row (`readLive`). It returns the policy it checked, so a
      // call starts with the policy of its own last check.
      const assertLive = async (): Promise<AiSettings> => {
        if (signal.aborted) throw interrupted();
        const principal = await actor.principal();
        if (
          !principal ||
          principal.userId !== actor.userId ||
          principal.tokenId !== null ||
          !authorizeChange(principal, {
            action: "propose",
            transport: "interview",
            target: "main",
            paths: [`departments/${initial.interview.department}/interview.c4v`],
          }).allowed
        )
          throw interrupted();
        const current = await this.options.sessions.readLive(
          id,
          actor.userId,
          actor.loginSessionHash,
        );
        if (current === null) throw interrupted();
        const row = current.session;
        if (
          !current.policy.enabled ||
          (documents.length > 0 && !current.policy.processDraftsEnabled) ||
          current.interview.status !== "active" ||
          row.replanState !== "ready" ||
          row.generation !== cursor.fence.generation ||
          row.activeTurnId !== cursor.fence.turnId ||
          row.leaseHash !== hashToken(writer.token) ||
          row.leaseExpiresAt === null ||
          row.leaseExpiresAt.getTime() <= this.now().getTime() ||
          signal.aborted
        )
          throw interrupted();
        return current.policy;
      };
      // Cross-process policy/logout/takeover cancellation is best effort; SQL publication rechecks all fences.
      poll = setInterval(() => {
        if (polling || signal.aborted) return;
        polling = true;
        void assertLive()
          .catch(() => controller.abort())
          .finally(() => {
            polling = false;
          });
      }, 500);
      poll.unref();
      const observe = async (event: InterviewAgentObservation) => {
        if (!input.observe) return;
        const sink = input.observe;
        await deliverText(signal, this.textDeliveryTimeoutMs, async (deliverySignal) => {
          await assertLive();
          if (deliverySignal.aborted) throw interrupted();
          await sink(event, deliverySignal);
        });
      };
      const startPolicy = await assertLive();
      await observe({
        type: "started",
        turnId: cursor.fence.turnId,
        revision: cursor.fence.revision,
      });
      let snapshot = await this.options.sessions.readTurn(cursor.fence);
      if (!snapshot.session) throw interrupted();
      const base = snapshot.session.acceptedBaseCommit;
      let baseCompile: Promise<CompileResult> | undefined;
      // One compile of the base for the org notes and the process (the cache shares it anyway).
      const compiledBase = () => {
        const compile = this.options.compiledCommit;
        if (base === null || compile === undefined) throw new Error("No base commit to compile");
        baseCompile ??= compile(base);
        return baseCompile;
      };
      // The first call of an interview that starts from documents reads their texts: they are frozen in the
      // history's prefix, and which texts they were in the content, published with it.
      const texts =
        documents.length > 0 && snapshot.session.content.providerHistory.length === 0
          ? await this.documentTexts(documents, initial.interview.department, compiledBase)
          : undefined;
      let history = snapshot.session.content.providerHistory.length
        ? readInterviewHistory(snapshot.session.content.providerHistory)
        : startInterviewHistory(
            // The first call (the opening reply or the first answer) freezes the briefing with
            // its org notes, the focus and a process interview's process into the history's
            // prefix; its token count, and so admission, includes them.
            interviewPromptPrefix(tools, {
              briefing: await readBriefingForInterview(
                this.options.db,
                initial.interview.department,
                await this.orgModel(base, compiledBase),
              ),
              focus: focusOf(initial.interview),
              process: await this.processContext(
                processOf(initial.interview),
                initial.interview.department,
                base,
                compiledBase,
                locale,
              ),
              ...(texts === undefined ? {} : { documents: texts.texts }),
            }),
          );
      let transcript = snapshot.session.content.transcript;
      const publish = async () => {
        await this.options.drafts.publishHistory({
          cursor,
          actor,
          transcript,
          providerHistory: history.records,
          ...(texts === undefined ? {} : { documents: texts.read }),
          signal,
        });
      };
      if (history.pendingTools.length) {
        // Native pending IDs came from the most recent assistant message, never a newly invented use.
        if (!history.pendingCall) throw new InterviewHistoryError("invalid_history");
        history = interruptInterviewTools(history, history.pendingCall);
        await publish();
      }
      if (history.participantTurns >= INTERVIEW_AGENT_LIMITS.participantTurns)
        return stopped("turn_limit");
      // The opening reply belongs to an empty conversation only: a reload or a second tab
      // never greets twice.
      if (opening && (snapshot.session.content.providerHistory.length > 0 || transcript.length > 0))
        throw new ApiProblem("conflict", "Interview already opened", { reason: "not_ready" });
      // A turn whose first call cannot fit is refused here, from the database alone: before the
      // turn-start draft check, before the answer is published and before any provider request
      // (the count included). The reservation of each call stays the authoritative check.
      const budget = await interviewBudgetState(this.options.db, id, startPolicy, this.now());
      if (budget.blocked !== null) return stopped("budget_exhausted", budget.blocked);
      // The writer's own turn-start preview keeps the session's pool slot. A refusal there
      // (capacity, deadline) ends the turn before the participant's text is published, so the
      // session stays resumable with a fresh answer instead of failing as a generic 503.
      // A wait in the queue that ran out is named apart (InterviewStates G); every other
      // pool error is the refusal of state F.
      let draft: Awaited<ReturnType<InterviewDraftService["preview"]>>;
      try {
        draft = await this.options.drafts.preview(actor, id, signal, "turn");
      } catch (error) {
        if (error instanceof CompilePoolError && !signal.aborted) {
          durableStop =
            error.reason === "queue_timeout" ? "draft_queue_timeout" : "draft_unavailable";
          return stopped(durableStop);
        }
        throw error;
      }
      if (!draft.preview) throw interrupted();
      snapshot = await this.options.sessions.readTurn(cursor.fence);
      if (!snapshot.session) throw interrupted();
      history = appendInterviewMessage(
        history,
        interviewUserMessage({
          department,
          locale,
          ...(text === undefined ? {} : { text }),
          preview: draft.preview,
          openPoints: snapshot.session.content.openPoints,
          stale: draft.stale,
          replanIssues: snapshot.session.replanIssues,
          sent: sentInterviewContext(history.messages),
        }),
        { turnId: cursor.fence.turnId, callId: null },
      );
      if (text !== undefined)
        transcript = [
          ...transcript,
          {
            id: cursor.fence.turnId,
            role: "user",
            text,
            createdAt: this.now().toISOString(),
            complete: true,
          },
        ];
      await publish();
      // The admin page's "last failure": a reporting side channel that never stops a turn.
      const providerFailed = (problem: string | undefined) => {
        if (!isProviderFailure(problem) || signal.aborted) return;
        try {
          this.options.providerFailed?.(problem, this.now());
        } catch {
          // The turn's own stop stands.
        }
      };
      for (let ordinal = 0; ordinal < INTERVIEW_AGENT_LIMITS.callsPerTurn; ordinal++) {
        // An AI disable seen here is an interruption, as at every other event; the
        // budget still refuses a call whose policy changed after this check (`policy_changed`).
        const policy = await assertLive();
        // The turn's last call, or one after its tool limit, may not use tools: it answers with
        // what is drafted, so a long answer ends with a reply instead of an incomplete turn.
        const final =
          ordinal === INTERVIEW_AGENT_LIMITS.callsPerTurn - 1 ||
          toolCount >= INTERVIEW_AGENT_LIMITS.toolsPerTurn;
        const request: MessageCreateParamsStreaming = {
          ...history.prefix,
          ...(final ? { tool_choice: { type: "none" as const } } : {}),
          model: policy.model,
          max_tokens: policy.maxOutputTokens,
          output_config: { effort: policy.effort },
          // Automatic tail + fixed system marker; preserve all earlier native message bytes.
          cache_control: { type: "ephemeral" },
          stream: true,
          messages: [...history.messages],
        };
        let frozen: ReturnType<typeof freezeBudgetRequest>;
        try {
          frozen = freezeBudgetRequest(request);
        } catch {
          // A history no request can be built from stops the turn (the draft stays and can be
          // submitted) instead of failing it as unavailable before any provider call.
          throw new InterviewHistoryError("invalid_history");
        }
        const callId = interviewCallId(cursor.fence.turnId, ordinal);
        calls = ordinal + 1;
        history = appendInterviewCall(history, {
          turnId: cursor.fence.turnId,
          ordinal,
          id: callId,
          requestHash: frozen.hash,
        });
        await publish();
        // Coalesce adjacent text deltas before live SQL disclosure checks. The first chunk is
        // immediate; later chunks flush at 128 characters / 100 ms, with a final complete flush.
        // This bounds database traffic independently of a provider's token/delta fragmentation.
        let pendingText = "";
        let lastTextFlush = Number.NEGATIVE_INFINITY;
        const flushText = async (force: boolean) => {
          if (!pendingText || !input.onText) return;
          if (!force && pendingText.length < 128 && performance.now() - lastTextFlush < 100) return;
          const sink = input.onText;
          await deliverText(signal, this.textDeliveryTimeoutMs, async (deliverySignal) => {
            await assertLive();
            if (deliverySignal.aborted) throw interrupted();
            const text = pendingText;
            pendingText = "";
            lastTextFlush = performance.now();
            try {
              await sink(text, deliverySignal);
            } catch {
              throw new TextDeliveryError("text_delivery_failed");
            }
          });
        };
        const outcome = await runBudgetedCall(this.options.db, {
          callId,
          interviewId: id,
          request: frozen.request,
          count: async (body) => {
            await assertLive();
            try {
              return await anthropic.countTokens(body, signal);
            } catch (error) {
              // The participant's stop stays `count_failed`; the class is for the admin only.
              if (error instanceof InterviewAnthropicError) providerFailed(error.problem);
              throw error;
            }
          },
          generate: async (body) => {
            await assertLive();
            const value = await anthropic.generate(body, {
              signal,
              ...(input.onText
                ? {
                    onText: async (delta: string) => {
                      pendingText += delta;
                      await flushText(false);
                    },
                  }
                : {}),
            });
            providerFailed(value.problem);
            // Settle complete usage EVEN if the generation lost its permission/lease at the last instant.
            return { value, ...(value.usage ? { usage: value.usage } : {}) };
          },
          ...(this.options.now ? { now: this.options.now } : {}),
        });
        // A refused call takes its turn out of the conversation: the refused content is never
        // sent again. Nothing of a refused first call was taken, so its answer leaves the
        // transcript too and the participant gets it back to send again or change; after a tool
        // round the turn's draft changes stand and the next answer carries the draft.
        const dropRefusedTurn = async () => {
          history = withoutInterviewTurn(history, cursor.fence.turnId);
          if (ordinal === 0)
            transcript = transcript.filter(
              (entry) => entry.role !== "user" || entry.id !== cursor.fence.turnId,
            );
          await publish();
          // Only a first-call refusal rolls back the answer, making a fresh submission safe.
          if (ordinal === 0 && text !== undefined) durableStop = "refusal";
        };
        if (outcome.kind !== "completed") {
          const reason: InterviewAgentStop =
            outcome.kind === "budget_exhausted"
              ? "budget_exhausted"
              : outcome.kind === "ai_disabled"
                ? "ai_disabled"
                : outcome.kind === "count_failed"
                  ? "count_failed"
                  : outcome.kind === "policy_changed"
                    ? "policy_changed"
                    : outcome.kind === "usage_unknown"
                      ? (outcome.value.problem ?? "usage_unknown")
                      : signal.aborted
                        ? "interrupted"
                        : "accounting_unavailable";
          if (reason === "refusal") await dropRefusedTurn();
          // An interview's call is refused by the interview's or the month's limit only.
          return stopped(
            reason,
            outcome.kind !== "budget_exhausted"
              ? undefined
              : outcome.scope === "interview"
                ? "interview"
                : "month",
          );
        }
        const result = outcome.value;
        if (result.problem === "refusal") await dropRefusedTurn();
        if (result.problem || result.message === null)
          return stopped(result.problem ?? "invalid_response");
        // Accounting is already settled here. A failed final flush cannot discard known usage.
        await flushText(true);
        await assertLive();
        const native = result.message;
        const nextHistory = appendInterviewMessage(
          history,
          { role: "assistant", content: native.content },
          { turnId: cursor.fence.turnId, callId },
        );
        const assistantText = native.content
          .filter((block) => block.type === "text")
          .map((block) => block.text)
          .join("\n");
        history = nextHistory;
        if (assistantText)
          transcript = [
            ...transcript,
            {
              id: callId,
              role: "assistant",
              text: assistantText,
              createdAt: this.now().toISOString(),
              complete: true,
            },
          ];
        await publish();
        if (native.stop_reason === "end_turn") {
          finish = "complete";
          return { kind: "complete", turnId: cursor.fence.turnId, revision: cursor.fence.revision };
        }
        if (native.stop_reason !== "tool_use") return stopped("unsupported_stop");
        if (final) {
          history = interruptInterviewTools(history, { turnId: cursor.fence.turnId, callId });
          await publish();
          return stopped("turn_limit");
        }
        const results: ToolResultBlockParam[] = [];
        /** Answers of calls that were planned with the one before them, by the id of the use. */
        const together = new Map<string, InterviewToolResult>();
        for (const [at, use] of history.pendingTools.entries()) {
          if (toolCount >= INTERVIEW_AGENT_LIMITS.toolsPerTurn) {
            // Past the limit a use is answered, not run; the next call replies without tools.
            results.push({
              type: "tool_result",
              tool_use_id: use.id,
              is_error: true,
              content: JSON.stringify({
                ok: false,
                error: {
                  code: "limit_reached",
                  message:
                    "Not run: this answer's tool limit is reached. Reply now: say in one plain sentence what is not recorded yet and ask the participant to continue with it.",
                },
              }),
            });
            continue;
          }
          await assertLive();
          const tool = tools.find((candidate) => candidate.name === use.name);
          const remaining = INTERVIEW_AGENT_LIMITS.toolsPerTurn - toolCount;
          toolCount++;
          const safeTool = tool?.name ?? "unknown";
          const beforeRevision = cursor.fence.revision;
          await observe({
            type: "tool",
            tool: safeTool,
            phase: "started",
            turnId: cursor.fence.turnId,
            revision: beforeRevision,
          });
          if (tool?.runTogether !== undefined && !together.has(use.id)) {
            // The calls of the same tool that follow without another in between, within the turn's limit.
            const following = history.pendingTools.slice(at, at + remaining);
            const end = following.findIndex(({ name }) => name !== use.name);
            const calls = end === -1 ? following : following.slice(0, end);
            const answers =
              calls.length > 1 ? await tool.runTogether(calls.map(({ input }) => input)) : [];
            for (const [index, answer] of answers.entries()) {
              const call = calls[index];
              if (call !== undefined) together.set(call.id, answer);
            }
          }
          const result = tool
            ? (together.get(use.id) ?? (await tool.run(use.input)))
            : {
                ok: false,
                error: {
                  code: "invalid_input",
                  issues: [
                    {
                      field: "tool",
                      reason: "Use an advertised interview tool",
                      allowedValues: tools.map((t) => t.name),
                    },
                  ],
                },
              };
          await observe({
            type: "tool",
            tool: safeTool,
            phase: result.ok ? "completed" : "refused",
            turnId: cursor.fence.turnId,
            revision: cursor.fence.revision,
          });
          if (cursor.fence.revision !== beforeRevision)
            await observe({
              type: "draft",
              turnId: cursor.fence.turnId,
              revision: cursor.fence.revision,
            });
          results.push({
            type: "tool_result",
            tool_use_id: use.id,
            content: JSON.stringify(result),
            ...(!result.ok ? { is_error: true } : {}),
          });
        }
        history = appendInterviewMessage(
          history,
          { role: "user", content: results },
          { turnId: cursor.fence.turnId, callId },
        );
        await publish();
      }
      return stopped("turn_limit");
    } catch (error) {
      if (signal.aborted) {
        finish = "aborted";
        return stopped("interrupted");
      }
      if (error instanceof TextDeliveryError) return stopped(error.reason);
      if (error instanceof InterviewHistoryError) return stopped(error.reason);
      if (error instanceof ApiProblem) throw error;
      this.options.log?.error({ dependency: "interview_agent" }, "Interview turn failed");
      throw new ApiProblem("service_unavailable", "Interview turn is unavailable");
    } finally {
      if (poll) clearInterval(poll);
      if (signal.aborted && durableStop === null) finish = "aborted";
      controller.abort();
      release();
      try {
        await this.options.sessions.releaseTurn(cursor.fence, finish, durableStop);
      } catch {
        this.options.log?.error(
          { dependency: "interview_storage" },
          "Interview turn cleanup failed",
        );
      }
    }
  }
}
