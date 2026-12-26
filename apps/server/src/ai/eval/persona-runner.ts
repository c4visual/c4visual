import { randomUUID } from "node:crypto";
import {
  AiSettings,
  AiSettingsResponse,
  ROUTES as API,
  INTERVIEW_NOTICE_VERSION,
  InterviewConfirmation,
  type InterviewFocusArea,
  InterviewHeartbeatResponse,
  InterviewInvitationResponse,
  InterviewStreamEvent,
  InterviewSubmission,
  InterviewWriterResponse,
} from "@c4visual/api-contract";
import { parseBpmnFiles } from "@c4visual/bpmn";
import { allElements, type FileSet } from "@c4visual/model";
import { defaultAiSettings } from "../defaults.ts";
import { readInterviewHistory } from "../interview-history.ts";
import { applyD4, INTERVIEW_D4_VERSION } from "./interview-d4.ts";
import { scoreInterview } from "./interview-score.ts";
import { type PersonaModelCall, personaModelCalls } from "./persona-calls.ts";
import { controlledPersonaBase, type DepartmentPersona, fixtureHash } from "./persona-fixture.ts";
import { PERSONA_REPETITIONS, PERSONA_REPORT_VERSION, PersonaOptions } from "./persona-options.ts";
import { type PersonaRun, personaBaselineDiff, summarizePersonaRuns } from "./persona-report.ts";
import { evaluationHash as hash, type PersonaResume } from "./persona-resume.ts";
import type { PersonaHttp, PersonaHttpRequest, PersonaRuntime } from "./persona-runtime.ts";
import { workflowAccounting } from "./workflow-accounting.ts";

class EvalStopped extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}
function body(response: { statusCode: number; body: string }): unknown {
  if (response.statusCode < 200 || response.statusCode >= 300)
    throw new EvalStopped(`http_${response.statusCode}`);
  try {
    return JSON.parse(response.body);
  } catch {
    throw new EvalStopped("invalid_json_response");
  }
}
export function readPersonaStream(
  response: { statusCode: number; body: string },
  interviewId: string,
  requestId: string,
) {
  if (response.statusCode !== 200) throw new EvalStopped(`http_${response.statusCode}`);
  if (Buffer.byteLength(response.body, "utf8") > 4_000_000)
    throw new EvalStopped("stream_capacity");
  const frames = response.body.split("\n\n").filter(Boolean);
  if (frames.length > 16_384) throw new EvalStopped("stream_capacity");
  let previous = -1;
  const events = frames.map((frame) => {
    const line = frame.split("\n").find((part) => part.startsWith("data: "));
    if (!line) throw new EvalStopped("invalid_stream");
    const event = InterviewStreamEvent.parse(JSON.parse(line.slice(6)));
    if (
      event.interviewId !== interviewId ||
      event.requestId !== requestId ||
      event.sequence <= previous
    )
      throw new EvalStopped("stream_identity_changed");
    previous = event.sequence;
    return event;
  });
  const terminal = events.at(-1);
  if (terminal?.type !== "complete" || terminal.outcome === "stopped" || terminal.reason)
    throw new EvalStopped(
      terminal && "reason" in terminal
        ? (terminal.reason ?? "incomplete_stream")
        : "incomplete_stream",
    );
  return terminal;
}
export interface PersonaBatchInput {
  readonly runtime: PersonaRuntime;
  readonly golden: FileSet;
  readonly personas: readonly DepartmentPersona[];
  /** The quality gates need three runs of each of these; defaults to the selected personas. */
  readonly requiredDepartments?: readonly string[];
  readonly settings: PersonaOptions;
  /** The focus areas every invitation sets (ADR-0017); absent or empty: the general interview. */
  readonly focus?: readonly InterviewFocusArea[];
  readonly signal: AbortSignal;
  readonly versions: Readonly<Record<string, string>>;
  readonly providerMode: "live_anthropic" | "scripted_owned_http";
  readonly baseline?: unknown;
  /** Private actual-transport seam for a deliberately lost response; never a provider override. */
  readonly http?: PersonaHttp;
  readonly progress?: (report: PersonaBatchReport) => void | Promise<void>;
  /** The ended runs of an earlier state of this batch (`--resume`); only `not_run` slots run. */
  readonly resume?: PersonaResume;
}
export type PersonaBatchReport = ReturnType<typeof batchSnapshot>;
function baselineContext(input: PersonaBatchInput, goldenHash: string) {
  const before = input.baseline;
  if (typeof before !== "object" || before === null) return { status: "not_run" as const };
  const equal = (old: unknown, current: string) =>
    typeof old === "string" ? (old === current ? "same" : "different") : "unknown";
  const oldSettings = PersonaOptions.safeParse(Reflect.get(before, "settings"));
  const oldVersions = Reflect.get(before, "versions");
  const oldPersonas = Reflect.get(before, "personaHashes");
  return {
    status: "compared" as const,
    fixture: equal(Reflect.get(before, "goldenHash"), goldenHash),
    model: equal(Reflect.get(before, "requestedModel"), input.settings.model),
    // A report before interview-personas/5 ran the general interview.
    focus:
      hash(Reflect.get(before, "focus") ?? []) === hash(input.focus ?? []) ? "same" : "different",
    settings: oldSettings.success ? equal(hash(oldSettings.data), hash(input.settings)) : "unknown",
    source: equal(
      typeof oldVersions === "object" && oldVersions !== null
        ? Reflect.get(oldVersions, "sourceCommit")
        : undefined,
      input.versions.sourceCommit ?? "unavailable",
    ),
    personas: Object.fromEntries(
      input.personas.map((p) => [
        p.department,
        equal(
          typeof oldPersonas === "object" && oldPersonas !== null
            ? Reflect.get(oldPersonas, p.department)
            : undefined,
          hash(p),
        ),
      ]),
    ),
    interpretation:
      "Metric deltas remain raw; changed fixture/persona/configuration must not be mistaken for a directly comparable quality improvement.",
  };
}
function batchSnapshot(
  input: PersonaBatchInput,
  runs: readonly PersonaRun[],
  controls: readonly unknown[],
  goldenHash: string,
) {
  const summary = summarizePersonaRuns(runs);
  return {
    version: PERSONA_REPORT_VERSION,
    createdAt: new Date().toISOString(),
    mode: "opt_in_real_workflow" as const,
    providerMode: input.providerMode,
    bootstrap: input.runtime.bootstrap,
    requestedModel: input.settings.model,
    settings: input.settings,
    focus: input.focus ?? [],
    versions: input.versions,
    goldenHash,
    personaHashes: Object.fromEntries(input.personas.map((p) => [p.department, hash(p)])),
    answerStrategy: "independently_authored_business_cards_in_fixed_order" as const,
    limitations: [
      "Scripted consent is a benchmark action, not human acceptance of the interview.",
      "PGlite is a serial disposable fixture, not cross-process PostgreSQL evidence.",
      "Token admission limits and conservative unknown charges are not a provider invoice.",
      `Quality gates (${INTERVIEW_D4_VERSION}) are independent, without weights or a combined grade; the Freitext padding review stays manual and no acceptance of the interview is inferred.`,
    ],
    controls,
    summary,
    d4: applyD4({
      runs,
      requiredDepartments: input.requiredDepartments ?? input.personas.map((p) => p.department),
      focus: input.focus ?? [],
    }),
    ...(input.resume
      ? {
          resumed: {
            keptRuns: input.resume.runs.length,
            priorTokens: String(input.resume.priorTokens),
            interruptedTokens: String(input.resume.interruptedTokens),
            interrupted: input.resume.interrupted,
          },
        }
      : {}),
    baselineContext: baselineContext(input, goldenHash),
    baseline:
      input.baseline === undefined
        ? { status: "not_run" as const, reason: "no_baseline" }
        : personaBaselineDiff(summary, input.baseline),
  };
}
export async function runPersonaBatch(input: PersonaBatchInput): Promise<PersonaBatchReport> {
  const settings = PersonaOptions.parse(input.settings),
    golden = new Map(input.golden),
    goldenHash = fixtureHash(golden);
  if (
    input.personas.length === 0 ||
    new Set(input.personas.map((p) => p.department)).size !== input.personas.length
  )
    throw new Error("Invalid persona batch");
  const kept = (department: string, repetition: number) =>
    input.resume?.runs.find((r) => r.department === department && r.repetition === repetition);
  const runs: PersonaRun[] = input.personas.flatMap((p) =>
    Array.from(
      { length: PERSONA_REPETITIONS },
      (_, i): PersonaRun =>
        kept(p.department, i + 1) ?? {
          department: p.department,
          repetition: i + 1,
          state: "not_run",
          reason: "pending",
          turns: 0,
          recoveries: 0,
          promptHashes: [],
          resolvedModels: [],
        },
    ),
  );
  const controls: unknown[] = [...(input.resume?.controls ?? [])],
    http = input.http ?? input.runtime.http;
  const progress = async () => {
    if (fixtureHash(golden) !== goldenHash || fixtureHash(input.golden) !== goldenHash)
      throw new Error("Golden fixture changed during evaluation");
    await input.progress?.(batchSnapshot(input, runs, controls, goldenHash));
  };
  // The installed base and the compiles of the golden and the base, once per persona.
  const preparePersona = async (persona: DepartmentPersona) => {
    const controlled = controlledPersonaBase(golden, persona),
      baseCommit = await input.runtime.installBase(controlled.files);
    const gitBase = await input.runtime.workspace.readFiles(baseCommit);
    const expected = await input.runtime.pool.compileInterview(
        `persona-golden-${persona.department}`,
        golden,
        undefined,
        input.signal,
      ),
      base = await input.runtime.pool.compileInterview(
        `persona-base-${persona.department}`,
        gitBase,
        undefined,
        input.signal,
      );
    const paths = (model: typeof expected.model) =>
      allElements(model).flatMap((e) =>
        e.kind === "process" && e.department === persona.department && e.bpmnFile
          ? [e.bpmnFile]
          : [],
      );
    const baselineScoring = scoreInterview({
      department: persona.department,
      expected: { compiled: expected, bpmn: await parseBpmnFiles(golden, paths(expected.model)) },
      actual: { compiled: base, bpmn: await parseBpmnFiles(gitBase, paths(base.model)) },
      activeOperations: [],
    });
    controls.push({
      department: persona.department,
      removed: controlled.removed,
      scaffold: controlled.scaffold,
      goldenHash: controlled.goldenHash,
      baseInputHash: controlled.baseHash,
      baseGitFilesHash: fixtureHash(gitBase),
      control: controlled.control,
      retainedContext: controlled.retainedContext,
      baseCommit,
      baselineDiagnostics: base.diagnostics,
      preexistingTargetFacts: baselineScoring,
      expectedDiagnostics: expected.diagnostics,
    });
    return baseCommit;
  };
  await progress();
  for (const persona of input.personas) {
    if (input.signal.aborted) {
      for (let i = 0; i < runs.length; i++) {
        const r = runs[i];
        if (r?.state === "not_run" && r.reason === "pending")
          runs[i] = { ...r, reason: "batch_cancelled" };
      }
      break;
    }
    // A resumed batch prepares only the personas with a run still to do.
    const open = (repetition: number) =>
      runs.find((r) => r.department === persona.department && r.repetition === repetition)
        ?.state === "not_run";
    if (!Array.from({ length: PERSONA_REPETITIONS }, (_, i) => open(i + 1)).some(Boolean)) continue;
    let baseCommit: Awaited<ReturnType<typeof preparePersona>>;
    try {
      baseCommit = await preparePersona(persona);
    } catch (error) {
      // An abort (the time limit, SIGINT) while the persona is prepared cancels the batch as one
      // before it does: its remaining runs are batch_cancelled and the final report is written.
      if (input.signal.aborted) break;
      throw error;
    }
    for (let repetition = 1; repetition <= PERSONA_REPETITIONS; repetition++) {
      const index = runs.findIndex(
        (r) => r.department === persona.department && r.repetition === repetition,
      );
      if (!open(repetition)) continue;
      if (input.signal.aborted) {
        const pending = runs[index];
        if (pending) runs[index] = { ...pending, state: "not_run", reason: "batch_cancelled" };
        continue;
      }

      let appliedSettings: PersonaRun["appliedSettings"];
      let id: string | undefined,
        turns = 0,
        recoveries = 0,
        heartbeatTimer: ReturnType<typeof setTimeout> | undefined,
        heartbeatPending: Promise<void> | undefined;
      const local = new AbortController(),
        signal = AbortSignal.any([input.signal, local.signal]),
        observationStart = input.runtime.observations.length;
      const send = async (request: PersonaHttpRequest) => {
        if (signal.aborted)
          throw new EvalStopped(input.signal.aborted ? "batch_cancelled" : "writer_lost");
        return http({ ...request, signal });
      };
      const retry = async (request: PersonaHttpRequest) => {
        try {
          return await send(request);
        } catch (error) {
          if (signal.aborted || error instanceof EvalStopped) throw error;
          recoveries++;
          return send(request);
        }
      };
      const runResult = async (
        state: PersonaRun["state"],
        reason?: string,
        workflow?: PersonaRun["workflow"],
      ): Promise<PersonaRun> => {
        const accounting = id ? await workflowAccounting(input.runtime.db, id) : undefined;
        const row = id ? await input.runtime.optionalSession(id) : undefined;
        let promptHashes: string[] = [],
          modelCalls: PersonaModelCall[] = [];
        if (row?.content.providerHistory.length) {
          try {
            promptHashes = [hash(readInterviewHistory(row.content.providerHistory).prefix)];
            modelCalls = personaModelCalls(row.content.providerHistory);
          } catch {
            promptHashes = [];
            modelCalls = [];
          }
        }
        return {
          department: persona.department,
          repetition,
          state,
          ...(reason ? { reason } : {}),
          ...(workflow ? { workflow } : {}),
          ...(accounting ? { accounting } : {}),
          turns: accounting?.turnRecords.length ?? turns,
          completedTurns: turns,
          draftOpenPoints: row?.content.openPoints ?? [],
          ...(appliedSettings ? { appliedSettings } : {}),
          recoveries,
          promptHashes,
          modelCalls,
          resolvedModels: [
            ...new Set(
              input.runtime.observations
                .slice(observationStart)
                .flatMap((o) => (o.model ? [o.model] : [])),
            ),
          ].sort(),
          ...(accounting
            ? {
                usage: {
                  chargedTokens: accounting.totals.chargedTokens,
                  reservedTokens: accounting.totals.outstandingReservedTokens,
                  unknownCalls: accounting.totals.unknownCalls,
                  callsWithoutKnownUsage: accounting.totals.callsWithoutKnownUsage,
                  completeUsage: accounting.totals.completeUsage,
                },
              }
            : {}),
        };
      };
      try {
        const remaining =
          BigInt(settings.totalTokens) -
          (input.resume?.priorTokens ?? 0n) -
          (await input.runtime.chargedAndReserved());
        if (remaining < BigInt(settings.maxOutputTokens)) {
          runs[index] = await runResult("not_run", "batch_budget_exhausted");
          continue;
        }
        const interviewTokenLimit = Number(
          remaining < BigInt(settings.interviewTokens)
            ? remaining
            : BigInt(settings.interviewTokens),
        );
        appliedSettings = AiSettingsResponse.parse(
          body(
            await send({
              method: "PUT",
              url: API.updateAiSettings.path,
              cookie: input.runtime.admin.cookie,
              payload: AiSettings.parse({
                ...defaultAiSettings(settings.model),
                enabled: true,
                model: settings.model,
                effort: settings.effort,
                interviewTokenLimit,
                monthlyTokenLimit: settings.totalTokens,
                maxOutputTokens: settings.maxOutputTokens,
              }),
            }),
          ),
        ).settings;
        const owner = await input.runtime.identity(false);
        const invitation = InterviewInvitationResponse.parse(
          body(
            await send({
              method: "POST",
              url: "/api/v1/interview-invitations",
              cookie: input.runtime.admin.cookie,
              payload: {
                userId: owner.userId,
                department: persona.department,
                ...(input.focus?.length ? { focus: { areas: input.focus, note: "" } } : {}),
              },
            }),
          ),
        );
        id = invitation.invitation.id;
        if (typeof id !== "string") throw new EvalStopped("invalid_invitation");
        const url = `/api/v1/interviews/${id}`;
        body(
          await send({
            method: "POST",
            url: `${url}/begin`,
            cookie: owner.cookie,
            payload: { noticeVersion: INTERVIEW_NOTICE_VERSION },
          }),
        );
        const lease = InterviewWriterResponse.parse(
          body(
            await send({
              method: "POST",
              url: `${url}/writer`,
              cookie: owner.cookie,
              payload: { takeover: false },
            }),
          ),
        );
        const writer = lease.writer;
        if (!lease.writable || !writer) throw new EvalStopped("writer_unavailable");
        let heartbeatsEnabled = true,
          leaseExpiresAt = new Date(lease.leaseExpiresAt).getTime();
        const heartbeat = () => {
          if (!heartbeatsEnabled) return;
          heartbeatTimer = setTimeout(
            () => {
              heartbeatPending = (async () => {
                try {
                  const renewed = InterviewHeartbeatResponse.parse(
                    body(
                      await send({
                        method: "POST",
                        url: `${url}/heartbeat`,
                        cookie: owner.cookie,
                        payload: { writer },
                      }),
                    ),
                  );
                  leaseExpiresAt = new Date(renewed.leaseExpiresAt).getTime();
                  if (!signal.aborted && heartbeatsEnabled) heartbeat();
                } catch {
                  local.abort();
                }
              })();
            },
            Math.max(500, Math.min(15_000, (leaseExpiresAt - Date.now()) / 3)),
          );
          heartbeatTimer.unref();
        };
        heartbeat();
        for (const answer of persona.answers) {
          if (turns >= settings.maxTurns) throw new EvalStopped("participant_turn_cap");
          const requestId = randomUUID(),
            revision = (await input.runtime.session(id)).revision;
          const response = await retry({
            method: "POST",
            url: `${url}/turn`,
            cookie: owner.cookie,
            payload: { writer, revision, requestId, locale: persona.locale, text: answer },
          });
          readPersonaStream(response, id, requestId);
          turns++;
        }
        const revision = (await input.runtime.session(id)).revision;
        const confirmation = InterviewConfirmation.parse(
          body(
            await send({
              method: "POST",
              url: `${url}/confirmation/prepare`,
              cookie: owner.cookie,
              payload: { writer, revision },
            }),
          ),
        );
        const consent = {
          writer,
          revision: confirmation.revision,
          confirmationId: confirmation.id,
          confirmationHash: confirmation.confirmationHash,
        };
        body(
          await send({
            method: "POST",
            url: `${url}/confirmation`,
            cookie: owner.cookie,
            payload: { ...consent, accepted: true },
          }),
        );
        // Submit ends propose authority; do not mistake its heartbeat refusal for a lost result.
        heartbeatsEnabled = false;
        clearTimeout(heartbeatTimer);
        await heartbeatPending;
        const submission = InterviewSubmission.parse(
          body(
            await retry({
              method: "POST",
              url: `${url}/submit`,
              cookie: owner.cookie,
              payload: consent,
            }),
          ),
        );
        if (submission.state !== "submitted")
          throw new EvalStopped(`submission_${submission.state}`);
        const receipt = InterviewSubmission.parse(
          body(await send({ method: "GET", url: `${url}/submission`, cookie: owner.cookie })),
        );
        if (
          receipt.state !== "submitted" ||
          receipt.attemptId !== submission.attemptId ||
          receipt.commit !== submission.commit ||
          receipt.proposalNumber !== submission.proposalNumber
        )
          throw new EvalStopped("submission_receipt_changed");
        const workflow = await input.runtime.evaluator.evaluate({
          interviewId: id,
          ownerId: owner.userId,
          department: persona.department,
          expectedFiles: golden,
          signal,
        });
        runs[index] = await runResult(
          workflow.status === "measured" ? "measured" : "stopped",
          workflow.reason,
          workflow,
        );
      } catch (error) {
        runs[index] = await runResult(
          "stopped",
          error instanceof EvalStopped
            ? error.reason
            : signal.aborted
              ? "batch_cancelled"
              : "workflow_unavailable",
        );
      } finally {
        clearTimeout(heartbeatTimer);
        local.abort();
        await heartbeatPending;
      }
      if ((await input.runtime.workspace.resolve("main")) !== baseCommit)
        throw new Error("Eval main changed outside controlled base installation");
      await progress();
    }
  }
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (r?.state === "not_run" && r.reason === "pending")
      runs[i] = { ...r, reason: input.signal.aborted ? "batch_cancelled" : "not_executed" };
  }
  await progress();
  return batchSnapshot(input, runs, controls, goldenHash);
}
