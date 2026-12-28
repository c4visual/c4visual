import {
  CorrectInterviewDraftRequest,
  EditFailureSchema,
  type FileChangesLimits,
  type InterviewDocumentPoint,
  type InterviewDraftResponse,
  SetInterviewProcessRequest,
} from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import type { InterviewDraftHost, InterviewDraftOutcome } from "@c4visual/mcp";
import {
  type DocumentKey,
  type DocumentList,
  type EditOperation,
  elementKey,
  type FileSet,
  type InterviewOperation,
  type OrgKey,
  type ProcessDescription,
  type ProcessKey,
  type ProcessOpenPoint,
  type RoleKey,
} from "@c4visual/model";
import { authorizeChange, type Principal } from "../auth/permissions.ts";
import { ApiProblem } from "../errors.ts";
import {
  type CompilePool,
  CompilePoolError,
  type SessionAdmission,
} from "../model/compile-pool.ts";
import type { ModelService } from "../model/model-service.ts";
import {
  DraftRefusalError,
  diagramTarget,
  drawnDiagramRefusal,
  editGeneratedDescription,
  renameLaneLabels,
  roleReferences,
} from "./interview-diagram-sync.ts";
import { isDroppedLine } from "./interview-document-links.ts";
import {
  draftIntentHash,
  InterviewDraftPlanner,
  OUTSIDE_INTERVIEW,
  outsideInterview,
  type PlannedInterviewDraft,
  refuseCalledProcess,
} from "./interview-draft-plan.ts";
import type {
  InterviewSessionStore,
  SessionSnapshot,
  SessionTurnFence,
  SessionWriter,
} from "./session-store.ts";
import type {
  InterviewProcessBinding,
  InterviewReplan,
  InterviewSessionContent,
  InterviewSessionOpenPoint,
} from "./session-types.ts";

/** A plan of the session's content under the turn fence it was read with. */
interface KnownPlan {
  readonly fence: SessionTurnFence;
  readonly planned: PlannedInterviewDraft;
}

/** Private live-login/role/grant callback; a cached request principal is not a valid implementation. */
export interface InterviewDraftActor {
  readonly userId: string;
  /** Exact private login identity captured by authentication, never from a DTO. */
  readonly loginSessionHash: string;
  readonly principal: () => Promise<Principal | null>;
}
/** Shared by the provider loop and draft host: every successful publish advances this capability. */
export interface InterviewTurnCursor {
  fence: SessionTurnFence;
}
export interface InterviewDraftServiceOptions {
  readonly models: Pick<ModelService, "readDocuments" | "readFiles" | "resolve">;
  readonly sessions: InterviewSessionStore;
  readonly pool: CompilePool;
  readonly limits: FileChangesLimits;
  readonly log?: { error(details: object, message: string): void };
}
/**
 * The read-only participant preview's own CompilePool admission key. The writer's trusted
 * tasks (turn tools, the turn-start preview, manual corrections, replan, confirmation and submit
 * replay) keep the plain interview id, so their per-session exclusivity stays; a preview GET from
 * any tab never takes that slot, and a running turn never refuses a preview. The key still counts
 * against the pool's global interview cap, and at most one preview task per session runs at a
 * time: a second preview (another tab, or a refetch right after a cancelled one) waits behind it
 * in the pool instead of being refused with `session_busy`. At most
 * `MAX_WAITING_PER_SESSION` (2) previews wait per session; a further one gets the retryable
 * `session_busy`, so one session's tabs never fill the global cap and refuse the writer's turn.
 */
export function interviewPreviewPoolKey(id: string): string {
  return `${id}:preview`;
}
/** Who a preview's pre-draft compile is admitted for: a participant read, or the writer's turn. */
export type InterviewPreviewAdmission = "reader" | "turn";
export type InterviewDraftChange =
  | { readonly operations: readonly InterviewOperation[] }
  | { readonly description: ProcessDescription }
  /** The agent's `draw_process_diagram`: the generated diagram of a DSL-only process. */
  | { readonly diagram: ProcessKey };
/**
 * What the agent's tools change (2026-11-17): one answer's operations together, with the
 * diagrams kept consistent (`interview-diagram-sync.ts`), and the draft's own open points.
 */
type AgentDraftChange =
  | InterviewDraftChange
  /** `single`: one `draft_operation`, whose refusals name `operation`, not `operations.<n>`. */
  | { readonly batch: readonly InterviewOperation[]; readonly single?: true }
  | { readonly notePoint: ProcessOpenPoint }
  | { readonly resolvePoint: string };
/** Noted open points of one draft (`note_open_point`), beside those of its processes. */
const NOTED_OPEN_POINTS = 64;
/** A participant's manual correction (ADR-0022): at most 50 ordinary operations per request, no
 * free text. Only the agent's draft tools (`bindTurn`) apply the interview vocabulary. */
export type InterviewDraftCorrection =
  { readonly operations: readonly EditOperation[] } | { readonly description: ProcessDescription };
const conflict = (reason: string) =>
  new ApiProblem("conflict", "Interview draft changed", { reason });
/** `error` as the refusal of the batch's operation `index` (`batchIndex`, `DraftRefusalError`). */
function atBatchIndex(error: unknown, index: number): unknown {
  if (error instanceof DraftRefusalError) return new DraftRefusalError(error.refusal, index);
  if (error instanceof ApiProblem)
    return new ApiProblem(error.code, error.message, {
      ...(typeof error.details === "object" && error.details !== null ? error.details : {}),
      batchIndex: index,
    });
  return error;
}
/**
 * A participant's correction (`correct`) never names a step of a process whose diagram was drawn
 * before the interview: its step names are the diagram's labels, and a name in the DSL would win
 * over the drawing from then on (the agent's batches refuse a differing one through
 * `drawnDiagramRefusal`). A diagram this interview generated follows its DSL steps. `before`: the
 * content the correction was planned on, so the refusal's `index` is the operation's place in the
 * intent.
 */
function drawnStepNames(
  operations: readonly InterviewOperation[],
  planned: PlannedInterviewDraft,
  before: InterviewSessionContent,
): void {
  const stored = before.operations.length;
  const generated = new Set(planned.content.draft?.processes.map((binding) => binding.process));
  for (const [index, operation] of operations.entries()) {
    if (operation.op !== "linkStep" || operation.name === undefined) continue;
    const process = planned.compiled.model.elements[operation.process];
    if (
      process?.kind === "process" &&
      process.bpmnFile !== undefined &&
      !generated.has(process.key)
    )
      throw new ApiProblem(
        "invalid_edit",
        "The step names of a process with a diagram are its diagram's labels",
        { index: stored + index, reason: "unsupported_operation", params: { op: "linkStep" } },
      );
  }
}
/**
 * Whether a correction changes what a diagram this interview generated shows: a step's name or
 * performer, a lane's performer, a removed step or the process's name. Links the diagram does
 * not show (systems, data, `manual`) and a performer taken off (`null`) stay plain DSL operations.
 */
function redrawsGenerated(
  operations: readonly InterviewOperation[],
  snapshot: SessionSnapshot,
): boolean {
  const generated = new Set(
    requireSession(snapshot).content.draft?.processes.map((binding) => binding.process),
  );
  return operations.some((operation) => {
    const target = diagramTarget(operation);
    return target !== undefined && generated.has(target) && changesDiagram(operation);
  });
}

function changesDiagram(operation: InterviewOperation): boolean {
  if (operation.op === "linkStep")
    return operation.name !== undefined || (operation.performer ?? null) !== null;
  if (operation.op === "setLanePerformer") return operation.performer !== null;
  return true;
}

/** A `linkStep` that only takes a step's performer off (`null`), changing nothing else. */
function clearsPerformerOnly(operation: InterviewOperation): boolean {
  if (operation.op !== "linkStep") return false;
  const { op: _op, process: _process, step: _step, performer, ...others } = operation;
  // Every other field, also one a later version adds.
  return performer === null && Object.values(others).every((value) => value === undefined);
}

/** Whether `binding` is a drawn segment (`draw_process_diagram`), not a described process. */
const drawnBinding = (content: InterviewSessionContent, binding: InterviewProcessBinding) =>
  content.operations[binding.start]?.op === "setProcessBpmn";
/**
 * `content` without the drawn segment of `binding` (its operations, diagram file and binding):
 * the process is a DSL-only process again, until its diagram is drawn anew.
 */
function withoutDrawnSegment(
  content: InterviewSessionContent,
  binding: InterviewProcessBinding,
): InterviewSessionContent {
  const draft = content.draft;
  if (draft === undefined) return content;
  return {
    ...content,
    operations: [
      ...content.operations.slice(0, binding.start),
      ...content.operations.slice(binding.start + binding.count),
    ],
    generatedBpmn: content.generatedBpmn.filter((file) => file.path !== binding.path),
    draft: {
      ...draft,
      processes: draft.processes
        .filter((item) => item.process !== binding.process)
        .map((item) =>
          item.start > binding.start ? { ...item, start: item.start - binding.count } : item,
        ),
    },
  };
}
/** The session row of a snapshot, with its content or without it (`checkWriter`). */
function requireSession<R>(snapshot: { readonly session: R | null }): R {
  if (snapshot.session === null) throw conflict("session_unavailable");
  return snapshot.session;
}
/** The snapshot with the content a batch has planned so far in place of the stored one. */
function withContent(snapshot: SessionSnapshot, content: InterviewSessionContent): SessionSnapshot {
  const session = requireSession(snapshot);
  return { ...snapshot, session: { ...session, content } };
}
function ended(): InterviewDraftResponse {
  return { revision: 0, stale: false, preview: null, processSummaries: [] };
}
function response(snapshot: SessionSnapshot, main: string | null): InterviewDraftResponse {
  const row = snapshot.session;
  if (row === null) return ended();
  return {
    revision: row.revision,
    stale:
      row.replanState !== "ready" || row.replanIssues.length > 0 || row.acceptedBaseCommit !== main,
    preview: row.content.draft?.preview ?? null,
    processSummaries: [...(row.content.draft?.processSummaries ?? [])],
  };
}
/** One in-flight pre-draft plan of a participant preview, shared by identical previews. */
interface PreviewFlight {
  readonly controller: AbortController;
  readonly plan: Promise<PlannedInterviewDraft>;
  /** Callers still waiting for `plan`; the last one to abort aborts the shared compile. */
  callers: number;
}
export class InterviewDraftService {
  readonly options: InterviewDraftServiceOptions;
  readonly planner: InterviewDraftPlanner;
  /**
   * Participant previews' in-flight pre-draft plans by session, revision, generation, accepted
   * base commit and login: a second tab's preview of an unchanged session awaits the
   * first one's plan instead of computing it again behind it in the pool.
   */
  private readonly previewFlights = new Map<string, PreviewFlight>();
  constructor(options: InterviewDraftServiceOptions) {
    this.options = options;
    this.planner = new InterviewDraftPlanner(options.pool, options.limits);
  }
  private async principal(
    actor: InterviewDraftActor,
    department: OrgKey,
    action: "read" | "propose",
  ): Promise<Principal> {
    if (!/^[0-9a-f]{64}$/.test(actor.loginSessionHash))
      throw new ApiProblem("forbidden", "Live interview login is unavailable");
    const principal = await actor.principal();
    if (principal === null || principal.userId !== actor.userId || principal.tokenId !== null)
      throw new ApiProblem("forbidden", "Live interview login is unavailable");
    const verdict = authorizeChange(principal, {
      action,
      target: "main",
      paths: [`departments/${department.slice(4)}/interview.c4v`],
      transport: "interview",
    });
    if (!verdict.allowed)
      throw new ApiProblem("forbidden", "Live interview access is unavailable", {
        reason: verdict.reason,
      });
    return principal;
  }
  private files(commit: string | null): Promise<FileSet> {
    return commit === null ? Promise.resolve(new Map()) : this.options.models.readFiles(commit);
  }
  private documents(commit: string | null): Promise<DocumentList> {
    return commit === null ? Promise.resolve([]) : this.options.models.readDocuments(commit);
  }
  private async plan(
    snapshot: SessionSnapshot,
    check: () => Promise<Principal>,
    change: InterviewDraftChange | undefined,
    signal: AbortSignal | undefined,
    baseCommit = requireSession(snapshot).acceptedBaseCommit,
    sessionId = snapshot.interview.id,
    admission: SessionAdmission = "refuse",
  ): Promise<PlannedInterviewDraft> {
    const row = requireSession(snapshot);
    const [original, base, baseDocuments] = await Promise.all([
      this.files(row.originalBaseCommit),
      this.files(baseCommit),
      this.documents(baseCommit),
    ]);
    await check();
    return this.planner.plan({
      sessionId,
      admission,
      department: elementKey("org", snapshot.interview.department),
      original,
      base,
      baseDocuments,
      baseCommit,
      content: row.content,
      ...(change === undefined ? {} : { change }),
      ...(signal === undefined ? {} : { signal }),
      check,
    });
  }
  /**
   * Joins the in-flight plan under `key`, or starts it. Each caller's own `signal` only ends its
   * own wait (with the pool's `cancelled`); the shared compile is aborted, and its entry dropped,
   * once every caller has aborted. A settled plan leaves the map, so a later preview plans anew.
   */
  private sharedPreviewPlan(
    key: string,
    start: (signal: AbortSignal) => Promise<PlannedInterviewDraft>,
    signal: AbortSignal | undefined,
  ): Promise<PlannedInterviewDraft> {
    if (signal?.aborted) return Promise.reject(new CompilePoolError("cancelled"));
    let flight = this.previewFlights.get(key);
    if (flight === undefined) {
      const controller = new AbortController();
      const plan: Promise<PlannedInterviewDraft> = start(controller.signal).finally(() => {
        if (this.previewFlights.get(key)?.plan === plan) this.previewFlights.delete(key);
      });
      flight = { controller, plan, callers: 0 };
      this.previewFlights.set(key, flight);
    }
    const joined = flight;
    joined.callers++;
    return new Promise((resolve, reject) => {
      let left = false;
      const leave = () => {
        if (left) return false;
        left = true;
        signal?.removeEventListener("abort", aborted);
        joined.callers--;
        return true;
      };
      const aborted = () => {
        if (!leave()) return;
        if (joined.callers === 0) {
          if (this.previewFlights.get(key) === joined) this.previewFlights.delete(key);
          joined.controller.abort();
        }
        reject(new CompilePoolError("cancelled"));
      };
      signal?.addEventListener("abort", aborted, { once: true });
      joined.plan.then(
        (plan) => {
          if (leave()) resolve(plan);
        },
        (error: unknown) => {
          if (leave()) reject(error);
        },
      );
    });
  }
  /**
   * Dedicated scoped preview; generic session reads continue to exclude files/XML/operations.
   * A pre-draft compile is admitted under `interviewPreviewPoolKey(id)` for a participant read
   * (the default), waiting behind that session's previous preview, and under the
   * interview id only for the writer's own turn start, which never waits. Overlapping
   * participant previews of one unchanged session and login share that plan.
   */
  async preview(
    actor: InterviewDraftActor,
    id: string,
    signal?: AbortSignal,
    admission: InterviewPreviewAdmission = "reader",
  ): Promise<InterviewDraftResponse> {
    let snapshot = await this.options.sessions.readForParticipant(id, actor.userId);
    const department = elementKey("org", snapshot.interview.department);
    await this.principal(actor, department, "read");
    if (snapshot.session === null) return ended();
    const row = snapshot.session;
    // A fence probe: the answer below comes from the locked final read.
    const check = async () => {
      const principal = await this.principal(actor, department, "read");
      const current = await this.options.sessions.probeForParticipant(id, actor.userId);
      if (
        current.session === null ||
        current.session.revision !== row.revision ||
        current.session.generation !== row.generation ||
        current.session.acceptedBaseCommit !== row.acceptedBaseCommit
      )
        throw conflict("revision_changed");
      return principal;
    };
    // Pre-draft sessions have no persisted preview; compute from real original intent off-thread.
    let computed: PlannedInterviewDraft | undefined;
    if (row.content.draft === undefined)
      computed =
        admission === "turn"
          ? await this.plan(snapshot, check, undefined, signal, row.acceptedBaseCommit, id)
          : await this.sharedPreviewPlan(
              JSON.stringify([
                id,
                row.revision,
                row.generation,
                row.acceptedBaseCommit,
                actor.userId,
                actor.loginSessionHash,
              ]),
              (shared) =>
                this.plan(
                  snapshot,
                  check,
                  undefined,
                  shared,
                  row.acceptedBaseCommit,
                  interviewPreviewPoolKey(id),
                  "wait",
                ),
              signal,
            );
    const main = await this.options.models.resolve("main");
    await this.principal(actor, department, "read");
    snapshot = await this.options.sessions.readForAuthenticatedParticipant(
      id,
      actor.userId,
      actor.loginSessionHash,
    );
    if (snapshot.session === null) return ended();
    if (
      snapshot.session.revision !== row.revision ||
      snapshot.session.generation !== row.generation
    )
      throw conflict("revision_changed");
    const result = response(snapshot, main);
    return computed === undefined
      ? result
      : {
          ...result,
          preview: computed.content.draft?.preview ?? null,
          processSummaries: [...(computed.content.draft?.processSummaries ?? [])],
        };
  }
  /** Manual correction uses the same durable turn exclusion, without any provider/budget call.
   * It accepts `CorrectInterviewDraftRequest`'s ordinary 1-50 operations only. */
  async correct(input: {
    readonly actor: InterviewDraftActor;
    readonly id: string;
    readonly writer: SessionWriter;
    readonly revision: number;
    readonly requestId: string;
    readonly change: InterviewDraftCorrection;
    readonly signal?: AbortSignal;
  }): Promise<InterviewDraftResponse> {
    const { actor, id, writer } = input;
    const parsed =
      "operations" in input.change
        ? CorrectInterviewDraftRequest.parse({
            writer,
            revision: input.revision,
            requestId: input.requestId,
            operations: input.change.operations,
          })
        : SetInterviewProcessRequest.parse({
            writer,
            revision: input.revision,
            requestId: input.requestId,
            description: input.change.description,
          });
    const change: InterviewDraftChange =
      "operations" in parsed
        ? { operations: parsed.operations }
        : { description: parsed.description };
    const initial = await this.options.sessions.checkWriter(id, actor.userId, writer);
    const department = elementKey("org", initial.interview.department);
    await this.principal(actor, department, "propose");
    const claimed = await this.options.sessions.claimTurn(id, actor.userId, writer, {
      requestId: parsed.requestId,
      inputHash: draftIntentHash(change),
      revision: parsed.revision,
    });
    if (!claimed.launch || claimed.fence === null) {
      if (claimed.turn.status !== "complete")
        throw conflict(
          claimed.turn.status === "claimed" ? "request_in_progress" : "request_not_completed",
        );
      return this.preview(actor, id, input.signal);
    }
    const cursor: InterviewTurnCursor = { fence: claimed.fence };
    let status: "complete" | "failed" = "failed";
    try {
      await this.mutate(cursor, actor, change, input.signal);
      status = "complete";
    } finally {
      try {
        await this.options.sessions.releaseTurn(cursor.fence, status);
      } catch {
        this.options.log?.error(
          { interviewId: id },
          "Interview turn cleanup failed; durable ownership remains authoritative",
        );
      }
    }
    return this.preview(actor, id, input.signal);
  }
  private async mutate(
    cursor: InterviewTurnCursor,
    actor: InterviewDraftActor,
    change: AgentDraftChange,
    signal?: AbortSignal,
    known?: KnownPlan,
  ): Promise<readonly InterviewDocumentPoint[]> {
    const fence = cursor.fence;
    const snapshot = await this.options.sessions.readTurn(fence);
    const department = elementKey("org", snapshot.interview.department);
    const check = this.turnCheck(actor, department, fence);
    // The tool's own context planned this very session (the same fence, so the same content):
    // the batch's checks start from that plan instead of planning it again.
    const base = known?.fence === fence ? known.planned : undefined;
    const planned =
      "batch" in change
        ? await this.planBatch(snapshot, check, change.batch, department, signal, { base })
        : "notePoint" in change || "resolvePoint" in change
          ? await this.planOpenPoints(snapshot, check, change, signal)
          : "operations" in change && redrawsGenerated(change.operations, snapshot)
            ? await this.planCorrection(snapshot, check, change.operations, department, signal)
            : await this.plan(snapshot, check, change, signal);
    if ("operations" in change)
      drawnStepNames(change.operations, planned, requireSession(snapshot).content);
    await check();
    if (signal?.aborted) throw conflict("interrupted");
    cursor.fence = await this.options.sessions.publishTurn(
      fence,
      planned.content,
      actor.loginSessionHash,
    );
    // The document lines this change dropped (their step or process is gone).
    const before = new Set(
      requireSession(snapshot).content.openPoints.map((point) => draftIntentHash(point)),
    );
    return planned.content.openPoints
      .filter(isDroppedLine)
      .filter((point) => !before.has(draftIntentHash(point)));
  }
  /**
   * A participant's correction that changes what a diagram the interview generated shows: planned
   * as the agent's batches are (`planBatch`), so the diagram is generated again and its saved BPMN
   * matches the DSL (ADR-0025: only diagrams the interview generated). A refusal of the batch
   * path is the correction's `invalid_edit` of that operation.
   */
  private async planCorrection(
    snapshot: SessionSnapshot,
    check: () => Promise<Principal>,
    operations: readonly InterviewOperation[],
    department: OrgKey,
    signal: AbortSignal | undefined,
  ): Promise<PlannedInterviewDraft> {
    const stored = requireSession(snapshot).content.operations.length;
    try {
      return await this.planBatch(snapshot, check, operations, department, signal, {
        correction: true,
      });
    } catch (error) {
      if (!(error instanceof DraftRefusalError)) throw error;
      const index = error.index ?? 0;
      throw new ApiProblem("invalid_edit", error.refusal.reason, {
        index: stored + index,
        reason: "unsupported_operation",
        params: { op: operations[index]?.op ?? "linkStep" },
      });
    }
  }
  /**
   * One answer's operations, planned in order on the session's content and published once by the
   * caller, so they are accepted together or not at all (2026-11-17). Runs of ordinary operations
   * plan as one change; an operation on a process whose diagram the interview generated becomes a
   * change of its description, so the diagram is generated again; one that would let a drawn
   * diagram and the DSL disagree, or remove a role something still performs as, is refused with
   * its reason (`interview-diagram-sync.ts`). `base` is the plan of the session's content as it
   * stands, when the caller already has it. A check plans the operations before it only when they
   * could change what it reads, so a run of steps across several drawn processes plans once
   * instead of once per step and check.
   */
  private async planBatch(
    snapshot: SessionSnapshot,
    check: () => Promise<Principal>,
    operations: readonly InterviewOperation[],
    department: OrgKey,
    signal: AbortSignal | undefined,
    options: {
      /** The plan of the session's content as it stands, when the caller already has it. */
      readonly base?: PlannedInterviewDraft;
      /** A participant's correction (`planCorrection`), not the agent's batch. */
      readonly correction?: boolean;
    } = {},
  ): Promise<PlannedInterviewDraft> {
    const { base, correction = false } = options;
    let content = requireSession(snapshot).content;
    let planned: PlannedInterviewDraft | undefined = base;
    let pending: { readonly start: number; readonly operations: InterviewOperation[] } | undefined;
    const run = (change: InterviewDraftChange | undefined) =>
      this.plan(withContent(snapshot, content), check, change, signal);
    const flush = async () => {
      if (pending === undefined) return;
      const { start, operations: chunk } = pending;
      pending = undefined;
      const stored = content.operations.length;
      try {
        planned = await run({ operations: chunk });
      } catch (error) {
        // The planner counts the whole intent; the agent reads the index within its own call.
        if (
          error instanceof ApiProblem &&
          typeof error.details === "object" &&
          error.details !== null
        ) {
          const index = Reflect.get(error.details, "index");
          if (typeof index === "number" && index >= stored)
            throw new ApiProblem(error.code, error.message, {
              ...error.details,
              batchIndex: start + index - stored,
            });
        }
        throw error;
      }
      content = planned.content;
    };
    const model = async () => {
      await flush();
      planned ??= await run(undefined);
      return planned.compiled.model;
    };
    /**
     * The compile a drawn diagram's check of `process` reads: its element (whether it is drawn, its
     * steps' ids and names). The operations of `diagramTarget` each change only the process they
     * name, so pending ones on other processes leave that element as it is and need no plan
     * first; any other pending operation (one that adds a process or points it at a diagram, or
     * changes a role) is planned before the check, as `model` does.
     */
    const compiledOf = async (process: ProcessKey) => {
      if (
        pending?.operations.some((operation) => {
          const target = diagramTarget(operation);
          return target === undefined || target === process;
        })
      )
        await flush();
      planned ??= await run(undefined);
      return planned.compiled;
    };
    const describe = async (description: ProcessDescription, index: number) => {
      try {
        planned = await run({ description });
      } catch (error) {
        throw atBatchIndex(error, index);
      }
      content = planned.content;
    };
    /**
     * A drawn diagram (`draw_process_diagram`) follows the DSL steps it was derived from: its
     * segment goes, the operations change the DSL process, and its diagram is drawn again once
     * the batch's operations are planned (`redraws`: process → the batch index that asked).
     * Describing it again would declare the process a second time.
     */
    const redraws = new Map<ProcessKey, number>();
    /** The drawn bindings of the batch's undrawn processes: their lanes, for `setLanePerformer`. */
    const undrawn = new Map<ProcessKey, InterviewProcessBinding>();
    /**
     * The performer each lane of an undrawn process has after the batch's reassignments so far
     * (`<process> <lane>`), so a lane reassigned twice moves its steps from the performer it has
     * now, not from the one it was drawn with.
     */
    const lanePerformers = new Map<string, string | null>();
    const undraw = async (binding: InterviewProcessBinding, index: number) => {
      if (undrawn.has(binding.process)) return;
      await flush();
      const current = content.draft?.processes.find((item) => item.process === binding.process);
      if (current === undefined) return;
      content = withoutDrawnSegment(content, current);
      planned = undefined;
      undrawn.set(current.process, current);
      redraws.set(current.process, index);
    };
    // Before any routing: the redraw of a generated diagram would drop the field silently.
    const stored = content.operations.length;
    for (const [index, operation] of operations.entries())
      refuseCalledProcess(operation, stored + index, index);
    for (const [index, operation] of operations.entries()) {
      const target = diagramTarget(operation);
      const binding =
        target === undefined
          ? undefined
          : content.draft?.processes.find((item) => item.process === target);
      const drawn =
        target === undefined
          ? undefined
          : (undrawn.get(target) ??
            (binding !== undefined && drawnBinding(content, binding) ? binding : undefined));
      // A drawn diagram's step links stay in the DSL operations it was drawn from, and so do the
      // links of a participant's correction (each routed independently, even when a sibling
      // operation needs a redraw). The agent's link edit of a described process changes its
      // description instead: a plain operation after the generated segment would win over a
      // later description and keep a step the description no longer has. Taking a performer
      // off alone leaves the description as it is (the lane stays drawn).
      if (
        (drawn !== undefined ||
          (binding !== undefined && (correction || clearsPerformerOnly(operation)))) &&
        !changesDiagram(operation)
      ) {
        if (pending === undefined) pending = { start: index, operations: [] };
        pending.operations.push(operation);
        continue;
      }
      if (drawn !== undefined) {
        await undraw(drawn, index);
        if (operation.op !== "setLanePerformer") {
          if (pending === undefined) pending = { start: index, operations: [] };
          pending.operations.push(operation);
          continue;
        }
        // A lane of a drawn diagram is the lane of its steps' performer: every step the lane's
        // performer performs gets the new one. A lane the DSL declares itself (`lane` with its
        // performer, authored before the diagram was drawn) takes the new performer as well, so
        // the redrawn diagram keeps that one lane instead of adding a second.
        const lane = drawn.description.lanes.find((item) => item.id === operation.lane);
        const process = (await model()).elements[operation.process];
        const declared =
          process?.kind === "process"
            ? process.lanes.find((item) => item.id === operation.lane)
            : undefined;
        const authored = declared !== undefined;
        const laneKey = `${operation.process} ${operation.lane}`;
        const current =
          declared?.performer ??
          (lanePerformers.has(laneKey) ? lanePerformers.get(laneKey) : lane?.performer);
        const steps =
          lane === undefined || process?.kind !== "process" || current == null
            ? []
            : process.steps.filter((step) => step.performer === current);
        if (lane === undefined || (steps.length === 0 && !authored))
          throw new DraftRefusalError(
            {
              field: "operation.lane",
              reason: `No lane with steps of this id in the process's diagram; its lanes: ${drawn.description.lanes.map((item) => item.id).join(", ")}`,
            },
            index,
          );
        try {
          planned = await run({
            operations: [
              ...(authored ? [operation] : []),
              ...steps.map(
                (step): InterviewOperation => ({
                  op: "linkStep",
                  process: operation.process,
                  step: step.id,
                  performer: operation.performer,
                }),
              ),
            ],
          });
        } catch (error) {
          throw atBatchIndex(error, index);
        }
        content = planned.content;
        lanePerformers.set(laneKey, operation.performer);
        continue;
      }
      if (binding !== undefined) {
        const removePerformer = operation.op === "linkStep" && operation.performer === null;
        const diagramEdit = removePerformer ? { ...operation, performer: undefined } : operation;
        const edited = editGeneratedDescription(binding.description, diagramEdit, await model());
        if ("field" in edited) throw new DraftRefusalError(edited, index);
        await describe(edited, index);
        // A combined edit changes the generated name and clears the separate DSL performer.
        if (removePerformer) {
          pending = {
            start: index,
            operations: [
              {
                op: "linkStep",
                process: operation.process,
                step: operation.step,
                performer: null,
              },
            ],
          };
        }
        continue;
      }
      if (target !== undefined) {
        const compiled = await compiledOf(target);
        const refusal = drawnDiagramRefusal(
          operation,
          compiled.model,
          (process) =>
            compiled.bpmnCoverage.find((coverage) => coverage.process === process)?.unmapped ?? [],
        );
        if (refusal) throw new DraftRefusalError(refusal, index);
      }
      if (operation.op === "removeDeclaration" && operation.element.startsWith("role:")) {
        const refusal = roleReferences(await model(), operation.element as RoleKey, department);
        if (refusal) throw new DraftRefusalError(refusal, index);
      }
      if (operation.op === "updateRole" && operation.name !== undefined) {
        // Lanes the interview drew show the role's name: they follow its rename.
        const before = (await model()).elements[operation.role]?.name;
        pending = { start: index, operations: [operation] };
        await flush();
        for (const binding of content.draft?.processes ?? []) {
          const renamed =
            before === undefined
              ? undefined
              : renameLaneLabels(binding.description, operation.role, before, operation.name);
          if (renamed === undefined) continue;
          // A drawn diagram's lanes take the role's new name when it is drawn again.
          if (drawnBinding(content, binding)) await undraw(binding, index);
          else await describe(renamed, index);
        }
        continue;
      }
      if (pending === undefined) pending = { start: index, operations: [] };
      pending.operations.push(operation);
    }
    await flush();
    for (const [process, index] of redraws) {
      // A process the batch removed has no diagram to draw.
      if ((await model()).elements[process]?.kind !== "process") continue;
      try {
        planned = await run({ diagram: process });
      } catch (error) {
        throw atBatchIndex(error, index);
      }
      content = planned.content;
    }
    return planned ?? run(undefined);
  }
  /** `note_open_point` and `resolve_open_point`: the draft's own open points, nothing else. */
  private async planOpenPoints(
    snapshot: SessionSnapshot,
    check: () => Promise<Principal>,
    change: { readonly notePoint: ProcessOpenPoint } | { readonly resolvePoint: string },
    signal: AbortSignal | undefined,
  ): Promise<PlannedInterviewDraft> {
    const content = requireSession(snapshot).content;
    const same = (point: InterviewSessionOpenPoint, statement: string) =>
      point.kind === "unsupported" && point.statement === statement;
    if ("notePoint" in change) {
      const point = { kind: "unsupported" as const, ...change.notePoint };
      if (content.openPoints.some((item) => same(item, point.statement)))
        throw new DraftRefusalError({
          field: "statement",
          reason: "This open point is listed already",
        });
      const owned = new Set(
        content.draft?.processSummaries.flatMap((summary) =>
          summary.openPoints.map((item) => draftIntentHash(item)),
        ) ?? [],
      );
      const noted = content.openPoints.filter((item) => !owned.has(draftIntentHash(item)));
      if (noted.length >= NOTED_OPEN_POINTS)
        throw new DraftRefusalError({
          field: "statement",
          reason: `At most ${NOTED_OPEN_POINTS} open points can be noted; resolve settled ones first`,
        });
      return this.plan(
        withContent(snapshot, { ...content, openPoints: [...content.openPoints, point] }),
        check,
        undefined,
        signal,
      );
    }
    const statement = change.resolvePoint;
    const binding = content.draft?.processes.find((item) =>
      item.description.openPoints.some((point) => point.statement === statement),
    );
    if (binding !== undefined)
      return this.plan(
        snapshot,
        check,
        {
          description: {
            ...binding.description,
            openPoints: binding.description.openPoints.filter(
              (point) => point.statement !== statement,
            ),
          },
        },
        signal,
      );
    const index = content.openPoints.findIndex((point) => same(point, statement));
    if (index === -1)
      throw new DraftRefusalError({
        field: "statement",
        reason:
          "No open point with exactly this statement; give it as currentDepartment.openPoints lists it (points of a failed check or replay are retired by the server)",
      });
    return this.plan(
      withContent(snapshot, {
        ...content,
        openPoints: content.openPoints.filter((_, at) => at !== index),
      }),
      check,
      undefined,
      signal,
    );
  }
  /** The check around a turn's worker waits: the live principal, then a fence probe of
   * the turn. The publication itself (`publishTurn`) rechecks the fence and the exact login under
   * its locks. */
  private turnCheck(
    actor: InterviewDraftActor,
    department: OrgKey,
    fence: SessionTurnFence,
  ): () => Promise<Principal> {
    return async () => {
      const principal = await this.principal(actor, department, "propose");
      await this.options.sessions.probeTurn(fence);
      return principal;
    };
  }
  /** Authenticated history publication of a turn: keeps the accepted architecture fields untouched,
   * locks the exact login in the write transaction and advances the shared cursor once. The
   * accepted fields come from the locked row of the publication itself; the fence probe
   * before it only fails early and names the department for the principal check. */
  async publishHistory(input: {
    readonly cursor: InterviewTurnCursor;
    readonly actor: InterviewDraftActor;
    readonly transcript: InterviewSessionContent["transcript"];
    readonly providerHistory: InterviewSessionContent["providerHistory"];
    /** With the first call of an interview that reads documents: which texts those are. */
    readonly documents?: InterviewSessionContent["documents"];
    readonly signal?: AbortSignal;
  }): Promise<void> {
    const { cursor, actor } = input;
    const fence = cursor.fence;
    const probe = await this.options.sessions.probeTurn(fence);
    await this.principal(actor, elementKey("org", probe.interview.department), "propose");
    if (input.signal?.aborted) throw conflict("interrupted");
    cursor.fence = await this.options.sessions.publishTurn(
      fence,
      (current) => ({
        ...current,
        transcript: input.transcript,
        providerHistory: input.providerHistory,
        ...(input.documents === undefined ? {} : { documents: input.documents }),
      }),
      actor.loginSessionHash,
    );
  }

  /** The turn loop binds here. Both sides publish through the same trusted fence cursor. */
  async bindTurn(input: {
    readonly cursor: InterviewTurnCursor;
    readonly actor: InterviewDraftActor;
    readonly locale: Locale;
    readonly signal?: AbortSignal;
    /** The documents the interview starts from: only with them the tools place documents. */
    readonly documents?: readonly DocumentKey[];
  }): Promise<InterviewDraftHost> {
    const { cursor, actor, locale, signal, documents = [] } = input;
    const first = await this.options.sessions.probeTurn(cursor.fence);
    const department = elementKey("org", first.interview.department);
    await this.principal(actor, department, "propose");
    // The last context a tool planned, under the fence it read: every publication replaces the
    // fence, so a plan of an older content is never used.
    let known: KnownPlan | undefined;
    const outcome = async (change: AgentDraftChange): Promise<InterviewDraftOutcome> => {
      try {
        const dropped = await this.mutate(cursor, actor, change, signal, known);
        return {
          ok: true,
          ...(dropped.length === 0
            ? {}
            : {
                droppedLinks: dropped.map(({ document, process, step }) => ({
                  document,
                  ...(process === undefined ? {} : { process }),
                  ...(step === undefined ? {} : { step }),
                })),
              }),
        };
      } catch (error) {
        if (error instanceof CompilePoolError) return { ok: false, code: "service_unavailable" };
        if (error instanceof DraftRefusalError)
          return {
            ok: false,
            refused: error.refusal,
            ...("batch" in change && !change.single && error.index !== undefined
              ? { index: error.index }
              : {}),
          };
        if (outsideInterview(error)) {
          // An operation the interview may not plan, in the server's fixed words: the agent
          // corrects or drops it. Only a bare `forbidden` is the live permission's.
          const index = Reflect.get(error.details as object, "batchIndex");
          return {
            ok: false,
            refused: { field: "operation", reason: error.message },
            ...("batch" in change && !change.single && typeof index === "number" ? { index } : {}),
          };
        }
        if (error instanceof ApiProblem) {
          if (error.code === "invalid_edit") {
            const details = error.details;
            if (typeof details === "object" && details !== null) {
              const failure = EditFailureSchema.safeParse({
                reason: Reflect.get(details, "reason"),
                params: Reflect.get(details, "params"),
              });
              const index = Reflect.get(details, "batchIndex");
              if (failure.success)
                return {
                  ok: false,
                  failure: failure.data,
                  ...("batch" in change && !change.single && typeof index === "number"
                    ? { index }
                    : {}),
                };
            }
          }
          if (
            error.code === "compile_errors" ||
            error.code === "ref_changed" ||
            error.code === "forbidden" ||
            error.code === "service_unavailable" ||
            error.code === "payload_too_large" ||
            error.code === "conflict"
          )
            return { ok: false, code: error.code };
        }
        throw error;
      }
    };
    return {
      department,
      locale,
      ...(documents.length === 0 ? {} : { documents }),
      authorize: async () => {
        try {
          await this.principal(actor, department, "propose");
          await this.options.sessions.probeTurn(cursor.fence);
          return !signal?.aborted;
        } catch {
          return false;
        }
      },
      snapshot: async () => {
        const fence = cursor.fence;
        const snapshot = await this.options.sessions.readTurn(fence);
        const check = this.turnCheck(actor, department, fence);
        const planned = await this.plan(snapshot, check, undefined, signal);
        known = { fence, planned };
        return { files: planned.files, compiled: { ref: "interview", result: planned.compiled } };
      },
      // The draft the last snapshot returned: the tool's scope check planned on its files.
      plannedDeclarations: async (operations) => {
        if (known === undefined) throw new Error("plannedDeclarations needs a snapshot first");
        try {
          return await this.options.pool.planInterviewDeclarations(
            first.interview.id,
            known.planned.files,
            operations,
            department,
            signal,
          );
        } catch (error) {
          // As `outcome`: no capacity leaves the draft as it was and is retryable.
          if (error instanceof CompilePoolError) return { ok: false, code: "service_unavailable" };
          throw error;
        }
      },
      // A single operation takes the batch's path too, so diagrams stay consistent.
      applyOperation: (operation) => outcome({ batch: [operation], single: true }),
      applyOperations: (operations) => outcome({ batch: operations }),
      setProcess: (description) => outcome({ description }),
      drawProcessDiagram: (process) => outcome({ diagram: process }),
      noteOpenPoint: (point) => outcome({ notePoint: point }),
      resolveOpenPoint: (statement) => outcome({ resolvePoint: statement }),
    };
  }
  /** Real pinned-main replay for the durable claim/finish coordinator of the session lifecycle. */
  replan(actor: InterviewDraftActor, writer: SessionWriter): InterviewReplan {
    return async (input, signal) => {
      const department = elementKey("org", input.department.slice(4));
      const check = async () => {
        const principal = await this.principal(actor, department, "propose");
        const snapshot = await this.options.sessions.checkWriter(
          input.interviewId,
          actor.userId,
          writer,
        );
        const row = requireSession(snapshot);
        if (
          row.replanState !== "replanning" ||
          row.revision !== input.revision ||
          row.generation !== input.generation ||
          row.candidateMainCommit !== input.candidateMainCommit ||
          snapshot.interview.department !== department.slice(4)
        )
          throw conflict("replan_changed");
        return principal;
      };
      try {
        await check();
        const snapshot = await this.options.sessions.readForWriter(
          input.interviewId,
          actor.userId,
          writer,
        );
        const current = requireSession(snapshot);
        if (
          current.originalBaseCommit !== input.originalBaseCommit ||
          current.acceptedBaseCommit !== input.acceptedBaseCommit ||
          draftIntentHash(current.content) !== draftIntentHash(input.content)
        )
          throw conflict("replan_changed");
        // A stored operation main no longer accepts (its process archived meanwhile, say) would
        // refuse every replay, and the interview could then never be answered, corrected or
        // sent (#421): it is dropped and recorded as an open point, and the rest replays.
        let replayed = snapshot;
        for (let attempt = 0; ; attempt++) {
          try {
            const planned = await this.plan(
              replayed,
              check,
              undefined,
              signal,
              input.candidateMainCommit,
            );
            await check();
            return { ok: true, content: planned.content };
          } catch (error) {
            const content = requireSession(replayed).content;
            const failed = refusedOperation(error);
            const dropped =
              failed === undefined || attempt >= content.operations.length || signal.aborted
                ? undefined
                : withoutOperation(content, failed.index, failed.reason);
            if (dropped === undefined) throw error;
            replayed = {
              ...replayed,
              session: { ...requireSession(replayed), content: dropped },
            } as typeof replayed;
          }
        }
      } catch (error) {
        const issues: InterviewSessionOpenPoint[] = [];
        if (outsideInterview(error)) {
          const index = Reflect.get(error.details as object, "index");
          issues.push({
            kind: "planner",
            reason: OUTSIDE_INTERVIEW,
            ...(typeof index === "number" && Number.isSafeInteger(index) && index >= 0
              ? { operationIndex: index }
              : {}),
          });
        } else if (
          error instanceof ApiProblem &&
          error.code === "invalid_edit" &&
          typeof error.details === "object" &&
          error.details !== null
        ) {
          const failure = EditFailureSchema.safeParse({
            reason: Reflect.get(error.details, "reason"),
            params: Reflect.get(error.details, "params"),
          });
          const index = Reflect.get(error.details, "index");
          if (
            failure.success &&
            typeof index === "number" &&
            Number.isSafeInteger(index) &&
            index >= 0
          )
            issues.push({ kind: "planner", operationIndex: index, reason: failure.data.reason });
        }
        if (issues.length === 0)
          issues.push({
            kind: "replan",
            reason: signal.aborted
              ? "interrupted"
              : error instanceof ApiProblem
                ? error.code
                : "unavailable",
          });
        return { ok: false, issues };
      }
    };
  }
}

/** The stored operation an invalid edit names, with the edit failure's reason. */
function refusedOperation(error: unknown): { index: number; reason: string } | undefined {
  if (
    !(error instanceof ApiProblem) ||
    error.code !== "invalid_edit" ||
    typeof error.details !== "object" ||
    error.details === null
  )
    return undefined;
  const failure = EditFailureSchema.safeParse({
    reason: Reflect.get(error.details, "reason"),
    params: Reflect.get(error.details, "params"),
  });
  const index = Reflect.get(error.details, "index");
  return failure.success && typeof index === "number" && Number.isSafeInteger(index) && index >= 0
    ? { index, reason: failure.data.reason }
    : undefined;
}

/**
 * `content` without its operation at `index`, the refusal kept as an open point (#421); the
 * operations of a generated process are never dropped one by one (`undefined`), and the
 * processes drawn after it keep their own operations.
 */
export function withoutOperation(
  content: InterviewSessionContent,
  index: number,
  reason: string,
): InterviewSessionContent | undefined {
  if (index >= content.operations.length) return undefined;
  const bindings = content.draft?.processes ?? [];
  if (bindings.some((binding) => binding.start <= index && index < binding.start + binding.count))
    return undefined;
  return {
    ...content,
    operations: content.operations.filter((_, at) => at !== index),
    openPoints: [...content.openPoints, { kind: "replan", reason }],
    ...(content.draft === undefined
      ? {}
      : {
          draft: {
            ...content.draft,
            processes: bindings.map((binding) =>
              binding.start > index ? { ...binding, start: binding.start - 1 } : binding,
            ),
          },
        }),
  };
}
