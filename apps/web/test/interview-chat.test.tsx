import {
  CorrectInterviewDraftRequest,
  type InterviewBudgetState,
  InterviewConfirmation,
  type InterviewDraftPreview,
  type InterviewInvitation,
  type InterviewSessionResponse,
  type InterviewStreamEvent,
  type InterviewTurnRequest,
} from "@c4visual/api-contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { retryPreviewOnce } from "../src/features/interviews/chat-workspace";
import { participantKey } from "../src/features/interviews/participant-queries";
import { interviewReviewProblem } from "../src/features/interviews/use-review";
import { ApiRequestError } from "../src/lib/api";
import { json, renderApp, session } from "./helpers";
import {
  CHAT_APPLIED,
  CHAT_OPEN_POINTS,
  CHAT_OPERATIONS,
  CHAT_PREVIEW,
  CHAT_PROCESS_SUMMARIES,
  CHAT_STREAM_APPLIED,
  CHAT_STREAM_PREVIEW,
  CHAT_TEXT,
} from "./interview-chat-fixture";
import { INTERVIEW_NOTICE, INTERVIEW_STARTED } from "./interview-fixtures";
import { macrotask } from "./settle";

// These controls mount the real route with an actual compiled draft and intercepted lifecycle
// responses. They prove browser consent/recovery, not real Git/SQL submit or provider quality.
const ID = "00000000-0000-4000-8000-000000000010";
const USER = "00000000-0000-4000-8000-000000000001";
const AT = "2026-11-09T00:00:00.000Z";
const PREFIX = `/api/v1/interviews/${ID}`;
const TEXT = CHAT_TEXT;
const OPERATIONS = CHAT_OPERATIONS;
const applied = CHAT_APPLIED;
const PREVIEW = CHAT_PREVIEW;
type Mode = "sent" | "lost" | "changed" | "refused";
async function setup(
  options: {
    mode?: Mode;
    ai?: boolean;
    busy?: boolean;
    stream?: boolean;
    stopReason?: "budget_exhausted" | "count_failed" | "refusal";
    role?: "keyuser";
    locale?: "de" | "en";
    initiallyPending?: boolean;
    workerProblem?: "overloaded" | "execution_timeout";
    correctionProblem?: "refused" | "lost" | "compile";
    /** Answers of the first preview reads, before the real preview. */
    previewFailures?: readonly ("retryable" | "forbidden")[];
    /** An empty conversation the assistant may open. */
    opening?: boolean;
    budget?: InterviewBudgetState;
    /** The turn is refused at admission by the budget, before its text is saved. */
    admissionBudget?: boolean;
    /** The preview lists the processes whose diagram the interview generated. */
    generated?: InterviewDraftPreview["generated"];
    /** The heartbeat is refused: another tab took the interview over (#394). */
    heartbeatRefused?: boolean;
    /** A participant without a role loses the draft with the send: the grant ends (#421). */
    grantEndsOnSend?: boolean;
    /** The draft reads stale because main moved on; the replan itself is ready (#421). */
    staleBase?: boolean;
  } = {},
) {
  const requests: { path: string; method: string; body: unknown }[] = [];
  let row: InterviewInvitation = {
    id: ID,
    userId: USER,
    department: "org:sales",
    departmentName: "Sales",
    status: options.initiallyPending ? "submitting" : "active",
    invitedBy: null,
    createdAt: AT,
    updatedAt: AT,
    expiresAt: "2026-12-01T00:00:00.000Z",
    lastParticipantActivityAt: AT,
    proposal: null,
  };
  let state: NonNullable<InterviewSessionResponse["session"]> = {
    ...INTERVIEW_STARTED,
    revision: 0,
    generation: 1,
    turnRunning: options.busy ?? false,
    summaries: [...applied.summaries],
    processSummaries: CHAT_PROCESS_SUMMARIES,
    openPoints: [...CHAT_OPEN_POINTS],
    transcript: options.opening
      ? []
      : [
          {
            id: ID,
            role: "user",
            text: "Historische Antwort auf Deutsch",
            createdAt: AT,
            complete: true,
          },
        ],
    ...(options.opening ? { canOpen: true } : {}),
    ...(options.budget ? { budget: options.budget } : {}),
  };
  let preview: InterviewDraftPreview = {
    ...structuredClone(PREVIEW),
    ...(options.generated ? { generated: options.generated } : {}),
  };
  let denied = false;
  const previewFailures = [...(options.previewFailures ?? [])];
  let frozen: InterviewConfirmation | null = null;
  let refusedOnce = false;
  let submissions = 0;
  let finishStream = () => {};
  const corrections = new Map<
    string,
    {
      revision: number;
      stale: boolean;
      preview: InterviewDraftPreview;
      processSummaries: typeof CHAT_PROCESS_SUMMARIES;
    }
  >();
  const receipt = {
    state: "submitted" as const,
    attemptId: "00000000-0000-4000-8000-000000000012",
    proposalNumber: 7,
    commit: "c".repeat(40),
  };
  const sent = () => {
    row = {
      ...row,
      status: "submitted",
      proposal: { number: 7, status: "open", changesRequested: false, canRead: true },
    };
  };
  const app = await renderApp({
    url: `/interviews/${ID}`,
    locale: options.locale ?? "en",
    session: session({
      user: { id: USER, displayName: "Alex" },
      role: options.role ?? null,
      departments: options.role ? ["org:sales"] : [],
      aiAvailable: options.ai ?? true,
    }),
    routes: async (request) => {
      const path = new URL(request.url, "http://local").pathname;
      requests.push({ path, method: request.method, body: request.body });
      const snapshot = () => ({
        invitation: row,
        session: ["submitted", "submitting", "cancelled", "expired", "abandoned"].includes(
          row.status,
        )
          ? null
          : state,
        aiAvailable: options.ai ?? true,
        dataNotice: INTERVIEW_NOTICE,
      });
      if (path === "/api/v1/interviews") return json(200, { items: [row], nextCursor: null });
      if (path === `${PREFIX}/participation`) return json(200, row);
      if (path === PREFIX && request.method === "GET")
        return denied
          ? json(403, { code: "forbidden", message: "PRIVATE_SESSION_CANARY" })
          : json(200, snapshot());
      if (path === `${PREFIX}/writer` || path === `${PREFIX}/review/writer`)
        return json(200, {
          writable: true,
          writer: { token: "a".repeat(43), generation: state.generation },
          leaseExpiresAt: "2026-12-01T00:00:00.000Z",
        });
      // Refused once, while the review is open: the renewals when the workspace arms succeed.
      if (path === `${PREFIX}/heartbeat` && options.heartbeatRefused && frozen && !refusedOnce) {
        refusedOnce = true;
        return json(409, {
          code: "conflict",
          message: "PRIVATE_LEASE_CANARY",
          details: { reason: "writer_lost" },
        });
      }
      if (path === `${PREFIX}/resume` || path === `${PREFIX}/heartbeat`)
        return path.endsWith("heartbeat")
          ? json(200, { leaseExpiresAt: "2026-12-01T00:00:00.000Z" })
          : json(200, snapshot());
      if (path === `${PREFIX}/draft` && request.method === "GET" && previewFailures.length > 0)
        return previewFailures.shift() === "forbidden"
          ? json(403, { code: "forbidden", message: "PRIVATE_PREVIEW_CANARY" })
          : json(503, {
              code: "service_unavailable",
              message: "PRIVATE_POOL_CANARY",
              details: { dependency: "compile_pool", reason: "session_busy", retryable: true },
            });
      if (path === `${PREFIX}/draft` && request.method === "GET")
        return denied || (options.grantEndsOnSend && row.status === "submitted")
          ? json(403, { code: "forbidden", message: "PRIVATE_PREVIEW_CANARY" })
          : json(200, {
              revision: state.revision,
              stale: options.staleBase ?? false,
              preview,
              processSummaries: CHAT_PROCESS_SUMMARIES,
            });
      if (path === `${PREFIX}/draft` && request.method === "POST") {
        const body = CorrectInterviewDraftRequest.parse(request.body);
        const prior = corrections.get(body.requestId);
        if (prior) return json(200, prior);
        if (options.correctionProblem === "compile")
          return json(422, {
            code: "compile_errors",
            message: "PRIVATE_COMPILE_CANARY",
            details: { introduced: [] },
          });
        if (options.correctionProblem === "refused")
          return json(422, {
            code: "invalid_edit",
            message: "PRIVATE_REFUSAL_CANARY",
            details: {
              index: state.summaries.length,
              reason: "not_found",
              params: { element: "element:erp" },
            },
          });
        for (const operation of body.operations)
          if (operation.op === "updateRole")
            preview = {
              ...preview,
              elements: preview.elements.map((element) =>
                element.kind === "role" && element.key === operation.role
                  ? {
                      ...element,
                      ...(operation.name === undefined ? {} : { name: operation.name }),
                      ...(typeof operation.count === "number" ? { count: operation.count } : {}),
                    }
                  : element,
              ),
            };
        state = { ...state, revision: state.revision + 1 };
        const saved = {
          revision: state.revision,
          stale: false,
          preview,
          processSummaries: CHAT_PROCESS_SUMMARIES,
        };
        corrections.set(body.requestId, saved);
        if (options.correctionProblem === "lost")
          throw new TypeError("Fictional lost correction response");
        return json(200, saved);
      }
      if (path === `${PREFIX}/turn` && (request.body as InterviewTurnRequest).opening) {
        const body = request.body as InterviewTurnRequest;
        const turnId = "00000000-0000-4000-8000-000000000017";
        const identity = { interviewId: ID, requestId: body.requestId, turnId };
        const frame = (event: InterviewStreamEvent) =>
          `event: ${event.type}
data: ${JSON.stringify(event)}

`;
        state = {
          ...state,
          revision: state.revision + 1,
          canOpen: false,
          transcript: [
            {
              id: "00000000-0000-4000-8000-000000000018",
              role: "assistant",
              text: "**Guten Tag.** Der Vertrieb hat schon *eine* Rolle. Wer erstellt Angebote?",
              createdAt: AT,
              complete: true,
            },
          ],
        };
        return new Response(
          frame({ ...identity, type: "started", sequence: 0, revision: body.revision }) +
            frame({
              ...identity,
              type: "complete",
              sequence: 1,
              revision: state.revision,
              turnRevision: state.revision,
              outcome: "complete",
            }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      if (path === `${PREFIX}/turn` && options.admissionBudget) {
        const body = request.body as InterviewTurnRequest;
        const identity = {
          interviewId: ID,
          requestId: body.requestId,
          turnId: "00000000-0000-4000-8000-000000000019",
        };
        const frame = (event: InterviewStreamEvent) =>
          `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
        state = {
          ...state,
          budget: { usedTokens: 990, limitTokens: 1000, nextCallTokens: 100, blocked: "interview" },
        };
        return new Response(
          frame({ ...identity, type: "started", sequence: 0, revision: body.revision }) +
            frame({
              ...identity,
              type: "complete",
              sequence: 1,
              revision: state.revision,
              turnRevision: state.revision,
              outcome: "stopped",
              reason: "budget_exhausted",
              budgetScope: "interview",
            }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      if (path === `${PREFIX}/turn` && options.stopReason) {
        const body = request.body as InterviewTurnRequest;
        const turnId = "00000000-0000-4000-8000-000000000015";
        const identity = { interviewId: ID, requestId: body.requestId, turnId };
        const frame = (event: InterviewStreamEvent) =>
          `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
        state = {
          ...state,
          revision: state.revision + 1,
          transcript: [
            ...state.transcript,
            { id: turnId, role: "user", text: body.text ?? "", createdAt: AT, complete: true },
          ],
        };
        return new Response(
          frame({ ...identity, type: "started", sequence: 0, revision: body.revision }) +
            frame({
              ...identity,
              type: "complete",
              sequence: 1,
              revision: state.revision,
              turnRevision: state.revision,
              outcome: "stopped",
              reason: options.stopReason,
              ...(options.stopReason === "budget_exhausted"
                ? { budgetScope: "month" as const }
                : {}),
            }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      if (path === `${PREFIX}/turn` && options.stream) {
        const body = request.body as InterviewTurnRequest;
        const turnId = "00000000-0000-4000-8000-000000000015",
          assistantId = "00000000-0000-4000-8000-000000000016";
        const identity = { interviewId: ID, requestId: body.requestId, turnId };
        const frame = (event: InterviewStreamEvent) =>
          new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
        preview = structuredClone(CHAT_STREAM_PREVIEW);
        state = {
          ...state,
          revision: state.revision + 1,
          turnRunning: true,
          summaries: [...CHAT_STREAM_APPLIED.summaries],
          transcript: [
            ...state.transcript,
            { id: turnId, role: "user", text: body.text ?? "", createdAt: AT, complete: true },
          ],
        };
        const signal = app.fetchMock.mock.calls.at(-1)?.[1]?.signal;
        let removeAbort = () => {};
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              const abort = () => {
                state = { ...state, turnRunning: false };
                try {
                  controller.error(new DOMException("Stopped", "AbortError"));
                } catch {}
              };
              signal?.addEventListener("abort", abort, { once: true });
              removeAbort = () => signal?.removeEventListener("abort", abort);
              controller.enqueue(
                frame({ ...identity, sequence: 0, revision: body.revision, type: "started" }),
              );
              controller.enqueue(
                frame({
                  ...identity,
                  sequence: 1,
                  revision: state.revision,
                  type: "draft",
                  stale: false,
                  previewAvailable: true,
                }),
              );
              controller.enqueue(
                frame({
                  ...identity,
                  sequence: 2,
                  revision: state.revision,
                  type: "text",
                  text: "Who approves the order?",
                }),
              );
              finishStream = () => {
                removeAbort();
                state = {
                  ...state,
                  turnRunning: false,
                  transcript: [
                    ...state.transcript,
                    {
                      id: assistantId,
                      role: "assistant",
                      text: "Who approves the order?",
                      createdAt: AT,
                      complete: true,
                    },
                  ],
                };
                controller.enqueue(
                  frame({
                    ...identity,
                    sequence: 3,
                    revision: state.revision,
                    turnRevision: state.revision,
                    type: "complete",
                    outcome: "complete",
                  }),
                );
                controller.close();
              };
            },
            cancel() {
              removeAbort();
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      if (path === `${PREFIX}/confirmation/prepare`) {
        if (options.workerProblem)
          return json(503, {
            code: "service_unavailable",
            message: "PRIVATE_WORKER_CANARY",
            details: { dependency: "compile_pool", reason: options.workerProblem, retryable: true },
          });
        state = { ...state, revision: state.revision + 1 };
        frozen = InterviewConfirmation.parse({
          id: "00000000-0000-4000-8000-000000000011",
          revision: state.revision,
          baseCommit: "a".repeat(40),
          planHash: preview.planHash,
          confirmationHash: "b".repeat(64),
          createdAt: AT,
          confirmedAt: null,
          summaries: state.summaries,
          openPoints: [
            {
              kind: "unsupported",
              reason: "loop",
              statement: "Returns repeat until the customer agrees.",
            },
          ],
          processSummaries: CHAT_PROCESS_SUMMARIES,
          freeText: [{ operationIndex: 2, operation: OPERATIONS[2] }],
          preview,
        });
        return json(200, frozen);
      }
      if (path === `${PREFIX}/confirmation`) {
        expect(request.body).toMatchObject({
          accepted: true,
          confirmationId: frozen?.id,
          confirmationHash: frozen?.confirmationHash,
        });
        if (!frozen) throw new Error("No actual prepared fixture review");
        row = { ...row, status: "confirmed" };
        frozen = { ...frozen, confirmedAt: AT };
        return json(200, frozen);
      }
      if (path === `${PREFIX}/confirmation/reopen`) {
        row = { ...row, status: "active" };
        state = { ...state, revision: state.revision + 1 };
        return new Response(null, { status: 204 });
      }
      if (path === `${PREFIX}/submit`) {
        submissions++;
        if (options.mode === "changed" && submissions === 1 && frozen) {
          state = { ...state, revision: state.revision + 1 };
          row = { ...row, status: "active" };
          frozen = {
            ...frozen,
            id: "00000000-0000-4000-8000-000000000013",
            revision: state.revision,
            confirmationHash: "d".repeat(64),
            confirmedAt: null,
          };
          return json(200, { state: "reconfirmation_required", confirmation: frozen });
        }
        if (options.mode === "refused") {
          row = { ...row, status: "active" };
          state = {
            ...state,
            replanIssues: [
              {
                kind: "unsupported",
                reason: "loop",
                statement: "Returns repeat until the customer agrees.",
              },
            ],
          };
          return json(200, { state: "refused", openPoints: state.replanIssues });
        }
        if (options.mode === "lost") {
          row = { ...row, status: "submitting" };
          throw new TypeError("Fictional lost HTTP response");
        }
        sent();
        return json(200, receipt);
      }
      if (path === `${PREFIX}/submission`) {
        sent();
        return json(200, receipt);
      }
      return undefined;
    },
  });
  const own = async () => {
    await app.user.click(
      await screen.findByRole("button", {
        name: options.locale === "de" ? "Fortsetzen" : "Continue",
      }),
    );
    await waitFor(() =>
      expect(
        (
          screen.getByRole("button", {
            name: options.locale === "de" ? "Zusammenfassung prüfen" : "Review summary",
          }) as HTMLButtonElement
        ).disabled,
      ).toBe(options.busy ?? false),
    );
  };
  const review = async () => {
    await own();
    await app.user.click(
      screen.getByRole("button", {
        name: options.locale === "de" ? "Zusammenfassung prüfen" : "Review summary",
      }),
    );
    return await screen.findByRole("checkbox");
  };
  return {
    ...app,
    requests,
    own,
    review,
    submissions: () => submissions,
    finishTurn: () => finishStream(),
    deny: () => {
      denied = true;
    },
    generation: () => {
      state = { ...state, generation: state.generation + 1 };
    },
    /** A resume replanned the draft on a newer main: the revision moves on (#421). */
    replanned: () => {
      state = { ...state, revision: state.revision + 1 };
    },
    /** An administrator raised the limit: the session's budget no longer blocks. */
    raiseBudget: () => {
      state = {
        ...state,
        budget: { usedTokens: 990, limitTokens: 5000, nextCallTokens: 100, blocked: null },
      };
    },
    corrections: () =>
      requests.filter((request) => request.path === `${PREFIX}/draft` && request.method === "POST"),
  };
}

test.each([undefined, "keyuser"] as const)(
  "actual frozen summary needs human consent and one submit (%s)",
  async (role) => {
    const app = await setup({ role });
    const consent = await app.review();
    expect(
      (screen.getByRole("button", { name: "Send proposal" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    expect(
      screen.getByText("Returns repeat until the customer agrees.", { exact: false }),
    ).toBeTruthy();
    await app.user.click(screen.getByText("Read the actual technical text"));
    expect(document.querySelector("pre")?.textContent).toBe(TEXT);
    expect(document.querySelector("pre script")).toBeNull();
    await app.user.click(consent);
    await app.user.dblClick(screen.getByRole("button", { name: "Send proposal" }));
    await screen.findByRole("link", { name: "Proposal conversation" });
    expect(screen.getByRole("heading", { name: "Proposal sent" })).toBeTruthy();
    expect(app.submissions()).toBe(1);
    expect(
      app.requests.filter((request) => request.path === `${PREFIX}/confirmation`),
    ).toHaveLength(1);
    expect(app.requests.filter((request) => request.path.endsWith("/turn"))).toHaveLength(0);
    if (!role)
      expect(
        app.requests.filter((request) => /\/refs\/|\/workspace|\/model$/.test(request.path)),
      ).toHaveLength(0);
  },
);

test("the consent, Back and Send stand in one bar at the foot of the window, with a hint until the box is ticked (#394)", async () => {
  const app = await setup();
  const consent = await app.review();
  const bar = screen.getByRole("region", { name: "Confirm and send" });
  expect(bar.dataset.interviewSendBar).toBe("");
  expect(bar.className).toContain("sticky");
  expect(bar.className).toContain("bottom-0");
  expect(within(bar).getByRole("checkbox")).toBe(consent);
  expect(within(bar).getByRole("button", { name: "Back to conversation" })).toBeTruthy();
  const send = within(bar).getByRole("button", { name: "Send proposal" }) as HTMLButtonElement;
  expect(send.disabled).toBe(true);
  const hint = within(bar).getByText("Tick the box first, then you can send.");
  expect(send.getAttribute("aria-describedby")).toBe(hint.id);
  await app.user.click(consent);
  expect(send.disabled).toBe(false);
  expect(screen.queryByText("Tick the box first, then you can send.")).toBeNull();
  expect(send.getAttribute("aria-describedby")).toBeNull();
  // The bar comes after the whole summary, so it is the one that stays in view.
  const summary = screen.getByRole("heading", { name: "What will be sent as a proposal" });
  expect(summary.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("„Zusammenfassung prüfen“ stays at the foot of the draft column (#394)", async () => {
  const app = await setup({ locale: "de" });
  await app.own();
  const review = screen.getByRole("button", { name: "Zusammenfassung prüfen" });
  const panel = review.closest("[data-interview-review-action]");
  expect(panel?.className).toContain("lg:sticky");
  expect(panel?.className).toContain("lg:bottom-0");
  expect(panel?.parentElement?.dataset.interviewPane).toBe("draft");
});

test.each(["de", "en"] as const)(
  "a read-only tab says why beside the consent box and continues there with the confirmation kept (%s, #394)",
  async (locale) => {
    const app = await setup({ locale, heartbeatRefused: true });
    await app.review();
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    const bar = screen.getByRole("region", { name: app.i18n.t("interview.confirmation.sendBar") });
    await within(bar).findByText(app.i18n.t("interview.participant.otherTab"));
    expect((within(bar).getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
    expect(
      within(bar).getByRole("button", { name: app.i18n.t("interview.participant.takeover") }),
    ).toBeTruthy();
    // The locked box needs no tick hint: the reason above it says what to do.
    expect(within(bar).queryByText(app.i18n.t("interview.confirmation.consentFirst"))).toBeNull();
    const writers = () => app.requests.filter((request) => request.path === `${PREFIX}/writer`);
    const before = writers().length;
    await app.user.click(
      within(bar).getByRole("button", { name: app.i18n.t("interview.participant.continue") }),
    );
    await waitFor(() =>
      expect((within(bar).getByRole("checkbox") as HTMLInputElement).disabled).toBe(false),
    );
    expect(writers()).toHaveLength(before + 1);
    expect(writers().at(-1)?.body).toMatchObject({
      takeover: false,
      writer: { token: "a".repeat(43), generation: 1 },
    });
    expect(within(bar).queryByText(app.i18n.t("interview.participant.otherTab"))).toBeNull();
    expect(
      screen.getByRole("heading", { name: app.i18n.t("interview.confirmation.title") }),
    ).toBeTruthy();
  },
);

test("changed main clears consent and requires another explicit send", async () => {
  const app = await setup({ mode: "changed" });
  await app.user.click(await app.review());
  await app.user.click(screen.getByRole("button", { name: "Send proposal" }));
  await screen.findByText(/proposed result was recalculated/);
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(false);
  expect(app.submissions()).toBe(1);
  await app.user.click(screen.getByRole("checkbox"));
  await app.user.click(screen.getByRole("button", { name: "Send proposal" }));
  await screen.findByRole("link", { name: "Proposal conversation" });
  expect(screen.getByRole("heading", { name: "Proposal sent" })).toBeTruthy();
  expect(app.submissions()).toBe(2);
});

test("lost submit response and reload inspect the canonical attempt without another POST", async () => {
  const app = await setup({ mode: "lost" });
  await app.user.click(await app.review());
  await app.user.click(screen.getByRole("button", { name: "Send proposal" }));
  await screen.findByText("Submission has not finished yet.");
  const check = screen.getByRole("button", { name: "Check status" });
  expect(check.isConnected).toBe(true);
  expect(screen.queryByRole("button", { name: "Send proposal" })).toBeNull();
  expect((check as HTMLButtonElement).disabled).toBe(false);
  await app.user.click(check);
  expect(app.requests.filter((request) => request.path === `${PREFIX}/submission`)).toHaveLength(1);
  await screen.findByRole("link", { name: "Proposal conversation" });
  expect(screen.getByRole("heading", { name: "Proposal sent" })).toBeTruthy();
  expect(app.submissions()).toBe(1);
  expect(app.requests.filter((request) => request.path === `${PREFIX}/submission`)).toHaveLength(1);
});

test("a refused replay returns to conversation and retained open points", async () => {
  const app = await setup({ mode: "refused" });
  await app.user.click(await app.review());
  await app.user.click(screen.getByRole("button", { name: "Send proposal" }));
  await screen.findByRole("textbox", { name: "Your answer" });
  expect(screen.getByText(/draft needs clarification/)).toBeTruthy();
  expect(app.submissions()).toBe(1);
});

test("AI-off human review uses its dedicated writer and no provider route", async () => {
  const app = await setup({ ai: false });
  await app.review();
  expect(app.requests.filter((request) => request.path.endsWith("/review/writer"))).toHaveLength(1);
  expect(
    app.requests.filter(
      (request) =>
        request.path === `${PREFIX}/writer` ||
        request.path.endsWith("/resume") ||
        request.path.endsWith("/turn"),
    ),
  ).toHaveLength(0);
});

test("role correction sends semantic fields and refreshes the real preview route", async () => {
  const app = await setup();
  await app.own();
  const panel = screen.getByRole("heading", { name: "Who works here" }).closest("section");
  if (!panel) throw new Error("No actual role panel");
  await app.user.click(within(panel).getByRole("button", { name: "Edit Clerk" }));
  const dialog = await screen.findByRole("dialog", { name: "Correct draft entry" });
  const name = within(dialog).getByRole("textbox", { name: "Name" });
  await app.user.clear(name);
  await app.user.type(name, "Corrected clerk");
  await app.user.click(within(dialog).getByRole("button", { name: "Check and apply correction" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await screen.findByRole("heading", { name: "Corrected clerk" });
  expect(
    app.requests.find((request) => request.path === `${PREFIX}/draft` && request.method === "POST")
      ?.body,
  ).toMatchObject({
    revision: 0,
    operations: [{ op: "updateRole", role: "role:sales.clerk", name: "Corrected clerk", count: 2 }],
  });
  expect(app.requests.filter((request) => request.path.endsWith("/turn"))).toHaveLength(0);
});

test("preview permission withdrawal masks contents and clears private draft cache", async () => {
  const app = await setup();
  await app.own();
  app.deny();
  await act(() =>
    app.queryClient.invalidateQueries({ queryKey: [...participantKey(USER, ID), "draft"] }),
  );
  await screen.findByRole("heading", { name: /Your access has changed/ });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(document.body.textContent).not.toContain("Historische Antwort auf Deutsch");
  expect(document.body.textContent).not.toContain("PRIVATE_PREVIEW_CANARY");
  expect(app.queryClient.getQueryData([...participantKey(USER, ID), "draft"])).toBeUndefined();
});

// A retryable compile-pool refusal of the preview is retried once after a short wait.
const previewReads = (app: { requests: { path: string; method: string }[] }) =>
  app.requests.filter((request) => request.path === `${PREFIX}/draft` && request.method === "GET")
    .length;

test("one retryable 503 of the preview, then a success, shows the draft without the error panel", async () => {
  const app = await setup({ previewFailures: ["retryable"] });
  await screen.findByRole("heading", { name: "Clerk" }, { timeout: 5000 });
  expect(previewReads(app)).toBe(2);
  expect(screen.queryByRole("button", { name: "Reload draft" })).toBeNull();
  expect(screen.queryByText(/draft checker is busy/)).toBeNull();
});

test("two retryable 503s of the preview in a row show the error panel", async () => {
  const app = await setup({ previewFailures: ["retryable", "retryable"] });
  await screen.findByRole("button", { name: "Reload draft" }, { timeout: 5000 });
  expect(screen.getByText(/draft checker is busy/)).toBeTruthy();
  expect(previewReads(app)).toBe(2);
  expect(screen.queryByRole("heading", { name: "Clerk" })).toBeNull();
  expect(document.body.textContent).not.toContain("PRIVATE_POOL_CANARY");
  await app.user.click(screen.getByRole("button", { name: "Reload draft" }));
  await screen.findByRole("heading", { name: "Clerk" });
});

test("a 403 of the preview calls onForbidden without a retry", async () => {
  const app = await setup({ previewFailures: ["forbidden"] });
  await screen.findByRole("heading", { name: /Your access has changed/ });
  expect(previewReads(app)).toBe(1);
  expect(document.body.textContent).not.toContain("PRIVATE_PREVIEW_CANARY");
});

test("only a 503 that says retryable is retried, and only once", () => {
  const refusal = (status: number, details?: unknown) =>
    new ApiRequestError("service_unavailable", status, "refused", details);
  const busy = { dependency: "compile_pool", reason: "overloaded", retryable: true };
  expect(retryPreviewOnce(0, refusal(503, busy))).toBe(true);
  expect(retryPreviewOnce(1, refusal(503, busy))).toBe(false);
  expect(retryPreviewOnce(0, refusal(503, { ...busy, reason: "queue_timeout" }))).toBe(true);
  expect(retryPreviewOnce(0, refusal(503, { ...busy, reason: "session_busy" }))).toBe(true);
  expect(retryPreviewOnce(0, refusal(503, { ...busy, retryable: false }))).toBe(false);
  expect(retryPreviewOnce(0, refusal(503, { ...busy, reason: "execution_timeout" }))).toBe(false);
  expect(retryPreviewOnce(0, refusal(503))).toBe(false);
  expect(retryPreviewOnce(0, refusal(403, busy))).toBe(false);
  expect(retryPreviewOnce(0, refusal(401, busy))).toBe(false);
  expect(retryPreviewOnce(0, refusal(500, busy))).toBe(false);
  expect(retryPreviewOnce(0, new TypeError("lost"))).toBe(false);
});

test("another writer locks a visible old confirmation and says so beside the box (#421)", async () => {
  const app = await setup();
  await app.review();
  app.generation();
  await act(() =>
    app.queryClient.invalidateQueries({ queryKey: [...participantKey(USER, ID), "session"] }),
  );
  const bar = screen.getByRole("region", { name: "Confirm and send" });
  await within(bar).findByText(app.i18n.t("interview.participant.otherTab"));
  expect((within(bar).getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
  expect(
    (within(bar).getByRole("button", { name: "Send proposal" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(within(bar).getByRole("button", { name: "Take over here" })).toBeTruthy();
  // And it stays: the writer lost to the other tab does not take the review with it.
  await act(macrotask);
  expect(bar.isConnected).toBe(true);
  expect(within(bar).getByText(app.i18n.t("interview.participant.otherTab"))).toBeTruthy();
  expect(app.submissions()).toBe(0);
});

test("narrow section controls support arrows and preserve historical answer language", async () => {
  const app = await setup();
  const draft = await screen.findByRole("tab", { name: "Draft" });
  draft.focus();
  await app.user.keyboard("{ArrowRight}");
  expect(screen.getByRole("tab", { name: "Open points" }).getAttribute("aria-selected")).toBe(
    "true",
  );
  expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Open points" }));
  expect(screen.getByText("Historische Antwort auf Deutsch")).toBeTruthy();
});

test("a reloaded pending interview needs no writer or new submission to recover its receipt", async () => {
  const app = await setup({ initiallyPending: true });
  await screen.findByText("Submission has not finished yet.");
  await app.user.click(screen.getByRole("button", { name: "Check status" }));
  await screen.findByRole("link", { name: "Proposal conversation" });
  expect(screen.getByRole("heading", { name: "Proposal sent" })).toBeTruthy();
  expect(app.requests.filter((request) => request.method === "POST")).toHaveLength(0);
  expect(app.requests.filter((request) => request.path === `${PREFIX}/submission`)).toHaveLength(1);
  expect(screen.queryByRole("textbox")).toBeNull();
});

test.each(["overloaded", "execution_timeout"] as const)(
  "%s leaves the accepted draft and conversation available",
  async (workerProblem) => {
    const app = await setup({ workerProblem });
    await app.own();
    await app.user.click(screen.getByRole("button", { name: "Review summary" }));
    await screen.findByText(
      workerProblem === "overloaded" ? /draft checker is busy/ : /Checking took too long/,
    );
    expect(screen.getByRole("heading", { name: "Clerk" })).toBeTruthy();
    expect(screen.getByText("Historische Antwort auf Deutsch")).toBeTruthy();
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Review summary" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
    expect(
      app.requests.filter(
        (request) => request.path.endsWith("/turn") || request.path.endsWith("/submit"),
      ),
    ).toHaveLength(0);
    expect(document.body.textContent).not.toContain("PRIVATE_WORKER_CANARY");
  },
);

test("a running turn disables corrections, another send and consent without hiding the accepted model", async () => {
  const app = await setup({ busy: true });
  await app.own();
  await waitFor(() =>
    expect((screen.getByRole("button", { name: "Pause" }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  expect(
    (screen.getByRole("button", { name: "Review summary" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect((screen.getByRole("button", { name: "Edit Clerk" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  const field = screen.getByRole("textbox", { name: "Your answer" }) as HTMLTextAreaElement;
  expect(field.readOnly).toBe(true);
  await app.user.click(field);
  await app.user.keyboard("{Control>}{Enter}{/Control}");
  expect(app.requests.filter((request) => request.path.endsWith("/turn"))).toHaveLength(0);
  const local = screen.getByRole("heading", { name: "Local tools" }).closest("section");
  if (!local) throw new Error("No actual local-tool panel");
  expect(within(local).getByRole("heading", { name: "Sales sheet" })).toBeTruthy();
});

test("unsent local answers must be resolved before reviewing the frozen summary", async () => {
  const app = await setup();
  await app.own();
  const field = screen.getByRole("textbox", { name: "Your answer" });
  await app.user.type(field, "Unsent local answer");
  expect(
    (screen.getByRole("button", { name: "Review summary" }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(
    app.requests.filter((request) => request.path.endsWith("/confirmation/prepare")),
  ).toHaveLength(0);
});

test("a planner refusal stays beside the actual system field without replacing the accepted preview", async () => {
  const app = await setup({ correctionProblem: "refused" });
  await app.own();
  // A usage: the refusal names its system, and only a changed field is sent.
  await app.user.click(screen.getByRole("button", { name: "Edit Clerk · ERP" }));
  const dialog = await screen.findByRole("dialog", { name: "Correct draft entry" });
  const system = within(dialog).getByRole("combobox", { name: "System" });
  const purpose = within(dialog).getByRole("textbox", { name: "What is it used for?" });
  await app.user.clear(purpose);
  await app.user.type(purpose, "Proposed purpose");
  await app.user.click(within(dialog).getByRole("button", { name: "Check and apply correction" }));
  await within(dialog).findByRole("alert");
  expect(system.getAttribute("aria-invalid")).toBe("true");
  expect((purpose as HTMLInputElement).value).toBe("Proposed purpose");
  expect(screen.getByRole("heading", { name: "Clerk", hidden: true })).toBeTruthy();
  expect(document.body.textContent).not.toContain("PRIVATE_REFUSAL_CANARY");
});

test("an unknown correction retries the same immutable UUID and never generates an answer", async () => {
  const app = await setup({ correctionProblem: "lost" });
  await app.own();
  await app.user.click(screen.getByRole("button", { name: "Edit Clerk" }));
  const dialog = await screen.findByRole("dialog", { name: "Correct draft entry" });
  const field = within(dialog).getByRole("textbox", { name: "Name" });
  await app.user.clear(field);
  await app.user.type(field, "Saved once");
  await app.user.click(within(dialog).getByRole("button", { name: "Check and apply correction" }));
  await within(dialog).findByText(/correction response was interrupted/);
  expect(field.matches(":disabled")).toBe(true);
  await app.user.click(within(dialog).getByRole("button", { name: "Retry the same request" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const posted = app.requests.filter(
    (request) => request.path === `${PREFIX}/draft` && request.method === "POST",
  );
  expect(posted).toHaveLength(2);
  expect(posted[1]?.body).toEqual(posted[0]?.body);
  await screen.findByRole("heading", { name: "Saved once" });
  expect(app.requests.filter((request) => request.path.endsWith("/turn"))).toHaveLength(0);
});

// A draft read during the turn's tools meets a moving revision (409): the draft marker refreshes
// the session only, and the draft is read again once the turn has ended.
test("a validated draft marker refreshes the real preview once the held turn finishes", async () => {
  const app = await setup({ stream: true });
  await app.own();
  const draftReads = () =>
    app.requests.filter((request) => request.path.endsWith("/draft") && request.method === "GET")
      .length;
  const field = screen.getByRole("textbox", { name: "Your answer" }) as HTMLTextAreaElement;
  await app.user.type(field, "We added a role while discussing the order.");
  const before = draftReads();
  await app.user.click(screen.getByRole("button", { name: "Send" }));
  await screen.findByRole("button", { name: "Stop response" });
  // The text streams after the draft marker: the marker has been handled.
  await screen.findByText("Who approves the order?");
  expect(field.readOnly).toBe(true);
  expect((screen.getByRole("button", { name: "Edit Clerk" }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  expect(screen.queryByRole("heading", { name: "Accepted during turn" })).toBeNull();
  expect(draftReads()).toBe(before);
  await act(() => app.finishTurn());
  await screen.findByRole("heading", { name: "Accepted during turn" });
  await waitFor(() => expect(field.value).toBe(""));
  expect(app.requests.filter((request) => request.path.endsWith("/turn"))).toHaveLength(1);
  expect(screen.getByText("Who approves the order?")).toBeTruthy();
});

test.each([
  ["count_failed", /Your text may already have been sent to Anthropic for counting/],
  ["refusal", /You can describe your point differently/],
  ["budget_exhausted", /Further AI responses are currently unavailable/],
] as const)(
  "a %s outcome preserves accepted work and never resends automatically",
  async (stopReason, message) => {
    const app = await setup({ stopReason });
    await app.own();
    const field = screen.getByRole("textbox", { name: "Your answer" });
    await app.user.type(field, "Keep this accepted answer.");
    await app.user.click(screen.getByRole("button", { name: /^Send$/ }));
    await screen.findByText(message);
    await screen.findByText(/Your answer is saved in the conversation/);
    expect(screen.getByRole("heading", { name: "Clerk" })).toBeTruthy();
    expect(screen.getByText("Historische Antwort auf Deutsch")).toBeTruthy();
    expect(app.requests.filter((request) => request.path.endsWith("/turn"))).toHaveLength(1);
    expect(app.requests.filter((request) => request.path.endsWith("/submit"))).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "Retry the same request" })).toBeNull();
  },
);

test("the assistant opens an empty interview once, without participant text, in Markdown", async () => {
  const app = await setup({ opening: true });
  await app.own();
  const greeting = await screen.findByText("Guten Tag.");
  expect(greeting.tagName).toBe("STRONG");
  expect(screen.getByText("eine").tagName).toBe("EM");
  const turns = app.requests.filter((request) => request.path.endsWith("/turn"));
  expect(turns).toHaveLength(1);
  expect(turns[0]?.body).toMatchObject({ opening: true });
  expect(turns[0]?.body).not.toHaveProperty("text");
  // The greeting is no participant row, and the field is free for the first answer.
  expect(screen.queryByRole("heading", { name: "Alex" })).toBeNull();
  const field = screen.getByRole("textbox", { name: "Your answer" }) as HTMLTextAreaElement;
  await waitFor(() => expect(field.readOnly).toBe(false));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(app.requests.filter((request) => request.path.endsWith("/turn"))).toHaveLength(1);
});

test("an interview without canOpen sends no opening", async () => {
  const app = await setup();
  await app.own();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(app.requests.filter((request) => request.path.endsWith("/turn"))).toHaveLength(0);
});

test.each(["de", "en"] as const)(
  "%s: from 80 %% of its limit the participant reads that the budget is almost used up",
  async (locale) => {
    const app = await setup({
      locale,
      budget: { usedTokens: 850, limitTokens: 1000, nextCallTokens: 100, blocked: null },
    });
    await app.own();
    expect(
      await screen.findByText(
        locale === "de" ? "Budget fast aufgebraucht." : "Budget almost used up.",
      ),
    ).toBeTruthy();
    expect(screen.getByText(/85 %/)).toBeTruthy();
  },
);

test("a budget that refuses the next answer says so and sends nothing", async () => {
  const app = await setup({
    budget: { usedTokens: 990, limitTokens: 1000, nextCallTokens: 100, blocked: "interview" },
  });
  await app.own();
  await screen.findByRole("heading", { name: "This interview has reached its usage limit" });
  expect(screen.getByText(/raise the per-interview limit under Administration/)).toBeTruthy();
  const field = screen.getByRole("textbox", { name: "Your answer" });
  await app.user.type(field, "One more answer.");
  expect((screen.getByRole("button", { name: /^Send$/ }) as HTMLButtonElement).disabled).toBe(true);
  await app.user.keyboard("{Control>}{Enter}{/Control}");
  expect(app.requests.filter((request) => request.path.endsWith("/turn"))).toHaveLength(0);
  expect(screen.queryByText("Budget almost used up.")).toBeNull();
});

test("a step of a process with a diagram sends only the changed system, never its drawn label", async () => {
  const app = await setup();
  await app.own();
  await app.user.click(screen.getByRole("button", { name: "Edit Capture order" }));
  const dialog = await screen.findByRole("dialog", { name: "Correct draft entry" });
  const name = within(dialog).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
  expect(name.value).toBe("Capture order");
  expect(name.readOnly).toBe(true);
  expect(name.getAttribute("aria-describedby")).toBeTruthy();
  expect(within(dialog).getByText(/name comes from the process diagram/)).toBeTruthy();
  await app.user.selectOptions(within(dialog).getByRole("combobox", { name: "System" }), "");
  await app.user.click(within(dialog).getByRole("button", { name: "Check and apply correction" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(app.corrections().map((request) => request.body)).toMatchObject([
    {
      operations: [{ op: "linkStep", process: "process:fulfil", step: "Capture", system: null }],
    },
  ]);
  const [operation] =
    (app.corrections()[0]?.body as { operations: object[] } | undefined)?.operations ?? [];
  expect(Object.keys(operation ?? {}).sort()).toEqual(["op", "process", "step", "system"]);
});

test("a step of a diagram the interview generated can be renamed, never cleared", async () => {
  const app = await setup({ generated: ["process:fulfil"] });
  await app.own();
  await app.user.click(screen.getByRole("button", { name: "Edit Capture order" }));
  const dialog = await screen.findByRole("dialog", { name: "Correct draft entry" });
  const name = within(dialog).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
  expect(name.readOnly).toBe(false);
  expect(within(dialog).queryByText(/name comes from the process diagram/)).toBeNull();
  await app.user.clear(name);
  await app.user.click(within(dialog).getByRole("button", { name: "Check and apply correction" }));
  expect(name.getAttribute("aria-invalid")).toBe("true");
  expect(app.corrections()).toHaveLength(0);
  await app.user.type(name, "Record the order");
  await app.user.click(within(dialog).getByRole("button", { name: "Check and apply correction" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(app.corrections().map((request) => request.body)).toMatchObject([
    {
      operations: [
        { op: "linkStep", process: "process:fulfil", step: "Capture", name: "Record the order" },
      ],
    },
  ]);
  const [operation] =
    (app.corrections()[0]?.body as { operations: object[] } | undefined)?.operations ?? [];
  expect(Object.keys(operation ?? {}).sort()).toEqual(["name", "op", "process", "step"]);
});

test("a step without a diagram sends its new name alone; a cleared name is marked, not sent", async () => {
  const app = await setup();
  await app.own();
  await app.user.click(screen.getByRole("button", { name: "Edit Capture" }));
  const dialog = await screen.findByRole("dialog", { name: "Correct draft entry" });
  const name = within(dialog).getByRole("textbox", { name: "Name" }) as HTMLInputElement;
  expect(name.readOnly).toBe(false);
  await app.user.clear(name);
  await app.user.click(within(dialog).getByRole("button", { name: "Check and apply correction" }));
  expect((await within(dialog).findByRole("alert")).textContent).toBe(
    "Check the highlighted fields.",
  );
  expect(name.getAttribute("aria-invalid")).toBe("true");
  expect(app.corrections()).toHaveLength(0);
  await app.user.type(name, "Capture items");
  await app.user.click(within(dialog).getByRole("button", { name: "Check and apply correction" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(app.corrections().map((request) => request.body)).toMatchObject([
    {
      operations: [
        { op: "linkStep", process: "process:check", step: "capture", name: "Capture items" },
      ],
    },
  ]);
  const [operation] =
    (app.corrections()[0]?.body as { operations: object[] } | undefined)?.operations ?? [];
  expect(Object.keys(operation ?? {}).sort()).toEqual(["name", "op", "process", "step"]);
});

test("Check and apply without a change says so and marks no field", async () => {
  const app = await setup();
  await app.own();
  for (const entry of ["Edit Clerk", "Edit Capture order"]) {
    await app.user.click(screen.getByRole("button", { name: entry }));
    const dialog = await screen.findByRole("dialog", { name: "Correct draft entry" });
    await app.user.click(
      within(dialog).getByRole("button", { name: "Check and apply correction" }),
    );
    expect((await within(dialog).findByRole("status")).textContent).toBe(
      "You have not changed anything. Change a field or close the form.",
    );
    expect(within(dialog).queryByRole("alert")).toBeNull();
    expect(dialog.querySelector('[aria-invalid="true"]')).toBeNull();
    await app.user.click(within(dialog).getByRole("button", { name: "Back" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  }
  expect(app.corrections()).toHaveLength(0);
});

test("a correction refused for new errors says so instead of a generic failure", async () => {
  const app = await setup({ correctionProblem: "compile" });
  await app.own();
  await app.user.click(screen.getByRole("button", { name: "Edit Capture order" }));
  const dialog = await screen.findByRole("dialog", { name: "Correct draft entry" });
  await app.user.selectOptions(within(dialog).getByRole("combobox", { name: "System" }), "");
  await app.user.click(within(dialog).getByRole("button", { name: "Check and apply correction" }));
  expect((await within(dialog).findByRole("alert")).textContent).toBe(
    "The change brings new errors and is not accepted like this.",
  );
  expect(document.body.textContent).not.toContain("PRIVATE_COMPILE_CANARY");
});

test("with AI off the draft offers no corrections and says why", async () => {
  const app = await setup({ ai: false });
  await app.own();
  await screen.findByRole("heading", { name: "Clerk" });
  expect(screen.queryByRole("button", { name: "Edit Clerk" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit Capture order" })).toBeNull();
  expect(
    screen.getByText(
      "Corrections to the draft are possible only in a running interview while the AI assistant is available.",
    ),
  ).toBeTruthy();
});

test("a correction refused because the assistant is off names that", () => {
  for (const reason of ["disabled", "missing_key"])
    expect(
      interviewReviewProblem(
        new ApiRequestError("service_unavailable", 503, "unavailable", { reason }),
      ),
    ).toBe("interview.participant.unavailable");
  expect(
    interviewReviewProblem(
      new ApiRequestError("service_unavailable", 503, "unavailable", { reason: "overloaded" }),
    ),
  ).toBe("interview.confirmation.overloaded");
});

test("another writer during a reconfirmation keeps it locked until this tab takes over, then returns to the conversation", async () => {
  const app = await setup({ mode: "changed" });
  await app.user.click(await app.review());
  await app.user.click(screen.getByRole("button", { name: "Send proposal" }));
  await screen.findByText(/proposed result was recalculated/);
  app.generation();
  await act(() =>
    app.queryClient.invalidateQueries({ queryKey: [...participantKey(USER, ID), "session"] }),
  );
  const bar = screen.getByRole("region", { name: "Confirm and send" });
  await within(bar).findByText(app.i18n.t("interview.participant.otherTab"));
  expect((within(bar).getByRole("checkbox") as HTMLInputElement).disabled).toBe(true);
  // Taking over is a new writer: the review made with the old one goes.
  await app.user.click(within(bar).getByRole("button", { name: "Take over here" }));
  const dialog = await screen.findByRole("dialog");
  await app.user.click(within(dialog).getByRole("button", { name: "Take over here" }));
  await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
  expect(screen.getByText("Historische Antwort auf Deutsch")).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Clerk" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Review summary" })).toBeTruthy();
  expect(app.submissions()).toBe(1);
});

test("a send that ends the grant shows the sent proposal, never a lost access (#421)", async () => {
  const app = await setup({ grantEndsOnSend: true });
  await app.user.click(await app.review());
  await app.user.click(screen.getByRole("button", { name: "Send proposal" }));
  await screen.findByRole("link", { name: "Proposal conversation" });
  expect(screen.getByRole("heading", { name: "Proposal sent" })).toBeTruthy();
  await act(macrotask);
  expect(
    screen.queryByRole("heading", { name: app.i18n.t("interview.participant.accessLost") }),
  ).toBeNull();
  expect(screen.getByRole("link", { name: "Proposal conversation" })).toBeTruthy();
});

test.each([true, false])(
  "a draft stale only because main moved can still be reviewed (AI %s, #421)",
  async (ai) => {
    const app = await setup({ staleBase: true, ai });
    await app.own();
    expect(app.requests.some((request) => request.path === `${PREFIX}/resume`)).toBe(ai);
    await app.user.click(screen.getByRole("button", { name: "Review summary" }));
    await screen.findByRole("checkbox");
    expect(
      app.requests.filter((request) => request.path === `${PREFIX}/confirmation/prepare`),
    ).toHaveLength(1);
  },
);

test("a review whose draft moved on under it goes, with the reason (#421)", async () => {
  const app = await setup();
  await app.review();
  app.replanned();
  await act(() =>
    app.queryClient.invalidateQueries({ queryKey: [...participantKey(USER, ID), "session"] }),
  );
  await waitFor(() => expect(screen.queryByRole("checkbox")).toBeNull());
  expect(screen.getByText(app.i18n.t("interview.confirmation.changed"))).toBeTruthy();
  expect(screen.getByRole("button", { name: "Review summary" })).toBeTruthy();
});

test("a budget stop before the text was saved ends once a later read finds the limit raised", async () => {
  const app = await setup({ admissionBudget: true });
  await app.own();
  const field = screen.getByRole("textbox", { name: "Your answer" }) as HTMLTextAreaElement;
  await app.user.type(field, "One more answer.");
  await app.user.click(screen.getByRole("button", { name: /^Send$/ }));
  await screen.findByRole("heading", { name: "This interview has reached its usage limit" });
  await waitFor(() => expect(field.value).toBe("One more answer."));
  expect((screen.getByRole("button", { name: /^Send$/ }) as HTMLButtonElement).disabled).toBe(true);
  app.raiseBudget();
  await act(() =>
    app.queryClient.invalidateQueries({ queryKey: [...participantKey(USER, ID), "session"] }),
  );
  await waitFor(() =>
    expect(
      screen.queryByRole("heading", { name: "This interview has reached its usage limit" }),
    ).toBeNull(),
  );
  expect((screen.getByRole("button", { name: /^Send$/ }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(field.value).toBe("One more answer.");
});
