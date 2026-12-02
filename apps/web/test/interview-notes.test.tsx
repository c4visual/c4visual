import type {
  InterviewInvitation,
  InterviewSessionResponse,
  InterviewStreamEvent,
  InterviewTurnRequest,
} from "@c4visual/api-contract";
import { act, screen, waitFor, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { initials } from "../src/components/shell/user-avatar";
import { unsavedStreamText } from "../src/features/interviews/answer-composer";
import { participantKey } from "../src/features/interviews/participant-queries";
import { currentPath, json, renderApp, session } from "./helpers";
import { INTERVIEW_NOTICE, INTERVIEW_STARTED } from "./interview-fixtures";

// These are browser-state controls with intercepted transport. Real SDK/budget/retention proofs
// live in the server's pasted-notes test; the fixture's counters do not prove server accounting.
//
// A test enters its answer as one paste (`answer`), not with `user.type`, which renders the
// composer once per character: on a busy CI runner that alone took a test past its timeout.
// The keyboard itself (Enter is a line, Ctrl+Enter sends) has a test of its own.
const ID = "00000000-0000-4000-8000-000000000010";
const USER = "00000000-0000-4000-8000-000000000001";
const AT = "2026-11-08T12:00:00.000Z";
const PREFIX = `/api/v1/interviews/${ID}`;
const NOTES = "NOTES_ONLY_CANARY: Anna prüft Aufträge.\nUnklare Fälle 🧭";
const QUESTION = "Welche Fälle muss Anna mit dem Vertrieb klären?";
const FIRST_CALL = "Danke, ich lege die Bestellfreigabe an.";
const SECOND_CALL = "Welche Freigaben gibt es?";
const frame = (event: InterviewStreamEvent) =>
  `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
type Mode =
  | "complete"
  | "lost"
  | "budget"
  | "denied"
  | "held"
  | "silent"
  | "stale"
  | "queue"
  | "queue-lost"
  | "wait"
  | "wait-lost"
  | "unpublished"
  | "declined"
  | "midturn"
  | "lagging";
/** Enters `text` into the composer as one paste once it has focus: one input event. */
async function answer(
  app: { readonly user: Awaited<ReturnType<typeof renderApp>>["user"] },
  field: HTMLTextAreaElement,
  text: string,
): Promise<void> {
  await app.user.click(field);
  await app.user.paste(text);
}

async function setup(
  options: { locale?: "de" | "en"; mode?: Mode; displayName?: string | null } = {},
) {
  let row: InterviewInvitation = {
    id: ID,
    userId: USER,
    department: "org:vertrieb",
    departmentName: "Vertrieb",
    status: "invited",
    invitedBy: null,
    createdAt: AT,
    updatedAt: AT,
    expiresAt: "2026-11-22T12:00:00.000Z",
    lastParticipantActivityAt: null,
    proposal: null,
  };
  let saved: InterviewSessionResponse["session"] = null;
  let denied = false;
  let generation = 0;
  // "lagging": the session read the draft marker starts is held with what it read then.
  let holdSession = false;
  let heldSession: { release: () => void } | undefined;
  let releaseOnMetadata = false;
  let finishLagging = () => {};
  const requests: InterviewTurnRequest[] = [];
  const results = new Map<string, Extract<InterviewStreamEvent, { type: "complete" }>>();
  const app = await renderApp({
    url: `/interviews/${ID}`,
    locale: options.locale ?? "de",
    session: session({
      user: {
        id: USER,
        displayName: options.displayName === undefined ? "Anna Weber" : options.displayName,
      },
      role: null,
      aiAvailable: true,
    }),
    routes: (request) => {
      const path = new URL(request.url, "http://local").pathname;
      if (path === "/api/v1/interviews") return json(200, { items: [row], nextCursor: null });
      if (path === `${PREFIX}/participation`) {
        if (releaseOnMetadata) heldSession?.release();
        return json(200, row);
      }
      if (path === PREFIX && request.method === "GET" && holdSession) {
        holdSession = false;
        const snapshot = json(200, {
          invitation: row,
          session: saved,
          aiAvailable: true,
          dataNotice: INTERVIEW_NOTICE,
        });
        return new Promise<Response>((resolve) => {
          heldSession = { release: () => resolve(snapshot) };
        });
      }
      if (path === PREFIX && request.method === "GET")
        return denied
          ? json(403, { code: "forbidden", message: "PRIVATE_READ_CANARY" })
          : json(200, {
              invitation: row,
              session: saved,
              aiAvailable: true,
              dataNotice: INTERVIEW_NOTICE,
            });
      if (path === `${PREFIX}/begin`) {
        row = { ...row, status: "active" };
        saved = { ...INTERVIEW_STARTED, transcript: [...INTERVIEW_STARTED.transcript] };
        return json(200, {
          invitation: row,
          session: saved,
          aiAvailable: true,
          dataNotice: INTERVIEW_NOTICE,
        });
      }
      if (path === `${PREFIX}/writer`) {
        if (saved) saved = { ...saved, generation: 2 };
        return json(200, {
          writable: true,
          writer: { token: "a".repeat(43), generation: 2 },
          leaseExpiresAt: AT,
        });
      }
      if (path === `${PREFIX}/heartbeat`) return json(200, { leaseExpiresAt: AT });
      if (path === `${PREFIX}/pause` || path === `${PREFIX}/resume`) {
        row = { ...row, status: path.endsWith("/pause") ? "paused" : "active" };
        if (saved) saved = { ...saved, turnRunning: false };
        return json(200, {
          invitation: row,
          session: saved,
          aiAvailable: true,
          dataNotice: INTERVIEW_NOTICE,
        });
      }
      if (path !== `${PREFIX}/turn`) return undefined;
      const body = request.body as InterviewTurnRequest;
      requests.push(body);
      if (options.mode === "denied") {
        denied = true;
        return json(403, { code: "forbidden", message: "PRIVATE_STACK_CANARY" });
      }
      if (options.mode === "stale" && requests.length === 1) {
        if (!saved) throw new Error("Stale fixture requires an active session");
        saved = { ...saved, revision: saved.revision + 1 };
        return json(409, {
          code: "conflict",
          message: "Saved revision changed",
          details: { reason: "revision_changed" },
        });
      }
      const previous = results.get(body.requestId);
      if (previous)
        return new Response(frame({ ...previous, sequence: 0, outcome: "duplicate" }), {
          headers: { "content-type": "text/event-stream" },
        });
      if (!saved) throw new Error("Fixture requires explicit Begin before sending");
      // "declined": the provider declined the answer at once, and the server kept nothing of it.
      if (options.mode === "unpublished" || options.mode === "declined") {
        const identity = {
          interviewId: ID,
          requestId: body.requestId,
          turnId: crypto.randomUUID(),
        };
        const result: Extract<InterviewStreamEvent, { type: "complete" }> = {
          ...identity,
          type: "complete",
          revision: saved.revision,
          turnRevision: saved.revision,
          outcome: "stopped",
          reason: options.mode === "declined" ? "refusal" : "invalid_response",
          sequence: 1,
        };
        return new Response(
          frame({ ...identity, type: "started", revision: saved.revision, sequence: 0 }) +
            frame(result),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      const draftStop =
        options.mode === "queue" || options.mode === "queue-lost"
          ? ("draft_unavailable" as const)
          : options.mode === "wait" || options.mode === "wait-lost"
            ? ("draft_queue_timeout" as const)
            : undefined;
      if (draftStop && requests.length === 1) {
        // The compile pool refused the turn-start preview (or its queue wait ran
        // out), so the turn stopped before the text was published or a provider call started;
        // the transcript and revision stay as they are.
        const identity = {
          interviewId: ID,
          requestId: body.requestId,
          turnId: crypto.randomUUID(),
        };
        const result: Extract<InterviewStreamEvent, { type: "complete" }> = {
          ...identity,
          type: "complete",
          revision: saved.revision,
          turnRevision: saved.revision,
          outcome: "stopped",
          reason: draftStop,
          sequence: 1,
        };
        results.set(body.requestId, result);
        // "-lost": the stop happened, but its complete frame never reached the browser.
        return new Response(
          frame({ ...identity, type: "started", revision: saved.revision, sequence: 0 }) +
            (options.mode === "queue-lost" || options.mode === "wait-lost" ? "" : frame(result)),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      const turnId = crypto.randomUUID();
      const revision = saved.revision;
      const identity = { interviewId: ID, requestId: body.requestId, turnId };
      saved = {
        ...saved,
        revision: revision + 1,
        transcript: [
          ...saved.transcript,
          { id: turnId, role: "user", text: body.text ?? "", createdAt: AT, complete: true },
        ],
      };
      const started: InterviewStreamEvent = { ...identity, type: "started", revision, sequence: 0 };
      if (options.mode === "budget") {
        const result: Extract<InterviewStreamEvent, { type: "complete" }> = {
          ...identity,
          type: "complete",
          revision: saved.revision,
          turnRevision: saved.revision,
          outcome: "stopped",
          reason: "budget_exhausted",
          budgetScope: "month",
          sequence: 1,
        };
        results.set(body.requestId, result);
        return new Response(frame(started) + frame(result), {
          headers: { "content-type": "text/event-stream" },
        });
      }
      generation++;
      if (options.mode === "lagging") {
        saved = { ...saved, turnRunning: true };
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              const encode = (value: string) => controller.enqueue(new TextEncoder().encode(value));
              holdSession = true;
              encode(
                frame(started) +
                  frame({
                    ...identity,
                    type: "draft",
                    stale: false,
                    previewAvailable: true,
                    revision,
                    sequence: 1,
                  }),
              );
              finishLagging = () => {
                if (!saved) return;
                saved = {
                  ...saved,
                  turnRunning: false,
                  revision: revision + 2,
                  transcript: [
                    ...saved.transcript,
                    {
                      id: crypto.randomUUID(),
                      role: "assistant",
                      text: QUESTION,
                      createdAt: AT,
                      complete: true,
                    },
                  ],
                };
                // The held read answers once the read-back has asked for the metadata.
                releaseOnMetadata = true;
                encode(
                  frame({
                    ...identity,
                    type: "complete",
                    revision: saved.revision,
                    turnRevision: saved.revision,
                    outcome: "complete",
                    sequence: 2,
                  }),
                );
                controller.close();
              };
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      if (options.mode === "midturn") {
        // Call 0 streams its text and asks for a tool; the server saves that text as its own
        // assistant entry before the tool runs. Call 1's text then streams and the turn holds.
        const callId = crypto.randomUUID();
        saved = { ...saved, turnRunning: true };
        const signal = app.fetchMock.mock.calls.at(-1)?.[1]?.signal;
        const event = (value: Record<string, unknown>, sequence: number) =>
          frame({
            ...identity,
            revision: saved?.revision ?? revision,
            sequence,
            ...value,
          } as InterviewStreamEvent);
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              const encode = (value: string) => controller.enqueue(new TextEncoder().encode(value));
              encode(frame(started) + event({ type: "text", text: FIRST_CALL }, 1));
              if (saved)
                saved = {
                  ...saved,
                  revision: (saved.revision ?? revision) + 1,
                  transcript: [
                    ...saved.transcript,
                    {
                      id: callId,
                      role: "assistant",
                      text: FIRST_CALL,
                      createdAt: AT,
                      complete: true,
                    },
                  ],
                };
              encode(
                event({ type: "tool", tool: "draft_operations", phase: "started" }, 2) +
                  event({ type: "tool", tool: "draft_operations", phase: "completed" }, 3) +
                  event({ type: "draft", stale: false, previewAvailable: true }, 4) +
                  event({ type: "text", text: SECOND_CALL }, 5),
              );
              signal?.addEventListener(
                "abort",
                () => {
                  if (saved) saved = { ...saved, turnRunning: false };
                  results.set(body.requestId, {
                    ...identity,
                    type: "complete",
                    revision: saved?.revision ?? revision,
                    turnRevision: saved?.revision ?? revision,
                    outcome: "stopped",
                    reason: "aborted",
                    sequence: 0,
                  });
                  controller.error(new DOMException("Connection closed", "AbortError"));
                },
                { once: true },
              );
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      const text: InterviewStreamEvent = {
        ...identity,
        type: "text",
        text: "Welche Fälle …",
        revision: saved.revision,
        sequence: 1,
      };
      // "silent": the turn runs but no text has streamed yet.
      if (options.mode === "held" || options.mode === "silent") {
        saved = { ...saved, turnRunning: true };
        const signal = app.fetchMock.mock.calls.at(-1)?.[1]?.signal;
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(
                new TextEncoder().encode(
                  frame(started) + (options.mode === "held" ? frame(text) : ""),
                ),
              );
              signal?.addEventListener(
                "abort",
                () => {
                  if (saved) saved = { ...saved, turnRunning: false };
                  results.set(body.requestId, {
                    ...identity,
                    type: "complete",
                    revision: saved?.revision ?? revision,
                    turnRevision: saved?.revision ?? revision,
                    outcome: "stopped",
                    reason: "aborted",
                    sequence: 0,
                  });
                  controller.error(new DOMException("Connection closed", "AbortError"));
                },
                { once: true },
              );
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      }
      saved = {
        ...saved,
        revision: revision + 2,
        transcript: [
          ...saved.transcript,
          {
            id: crypto.randomUUID(),
            role: "assistant",
            text: QUESTION,
            createdAt: AT,
            complete: true,
          },
        ],
      };
      const result: Extract<InterviewStreamEvent, { type: "complete" }> = {
        ...identity,
        type: "complete",
        revision: saved.revision,
        turnRevision: saved.revision,
        outcome: "complete",
        sequence: 2,
      };
      results.set(body.requestId, result);
      return new Response(
        frame(started) + frame(text) + (options.mode === "lost" ? "" : frame(result)),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  const begin = async () => {
    const button = await screen.findByRole("button", {
      name: options.locale === "en" ? "Begin interview" : "Interview beginnen",
    });
    // Begin needs the participant's explicit consent to the notice (ADR-0017, 2026-11-17).
    await app.user.click(
      screen.getByRole("checkbox", {
        name:
          options.locale === "en"
            ? "I have read the notice and want to begin the interview"
            : "Ich habe die Hinweise gelesen und möchte das Interview beginnen",
      }),
    );
    await app.user.click(button);
    const field = (await screen.findByRole("textbox", {
      name: options.locale === "en" ? "Your answer" : "Ihre Antwort",
    })) as HTMLTextAreaElement;
    await waitFor(() => expect(field.disabled).toBe(false));
    return field;
  };
  return {
    ...app,
    begin,
    requests,
    generation: () => generation,
    row: () => row,
    saved: () => saved,
    cancel: () => {
      row = { ...row, status: "cancelled" };
    },
    heldSession: () => heldSession !== undefined,
    finishLagging: () => finishLagging(),
  };
}

/** The conversation log's rows: the name, a chip beside it and the row's paragraphs. */
function logRows() {
  return [...screen.getByRole("log").querySelectorAll("article")].map((row) => ({
    name: row.querySelector("h3")?.textContent,
    chip: row.querySelector("[data-tone]")?.textContent ?? null,
    text: [...row.querySelectorAll("p")].map((paragraph) => paragraph.textContent),
  }));
}
const notesRows = () => logRows().filter((row) => row.text.includes(NOTES));

// InterviewStates design, state A ("Aktive Antwort"): the sent answer is the user's row, the
// running assistant row carries the chip before any streamed text, and the field is empty and
// locked. Stop ends in H, where the field holds the sent text again.
const ACTIVE = {
  de: {
    field: "Ihre Antwort",
    // The Interview designs draw the log's user rows with the participant's name; a
    // participant without a role and without one reads the avatar's label for it. The avatar's user
    // id fallback applies only to accounts with a role, so these cases use `role: null`.
    unnamed: "Sie",
    signedInAs: "Angemeldet als",
    assistant: "Assistent",
    chip: "Antwort wird erstellt",
    incomplete: "Die Antwort ist noch nicht vollständig.",
    placeholder: "Nach der aktuellen Antwort können Sie fortfahren.",
    send: "Senden",
    stop: "Antwort anhalten",
    checking: "Der Status der Bearbeitung wird geprüft",
  },
  en: {
    field: "Your answer",
    unnamed: "You",
    signedInAs: "Signed in as",
    assistant: "Assistant",
    chip: "Preparing answer",
    incomplete: "This answer is not complete yet.",
    placeholder: "You can continue after the current response.",
    send: "Send",
    stop: "Stop response",
    checking: "Checking the processing status",
  },
} as const;
test.each([
  ["de", "Anna Weber"],
  ["en", "Anna Weber"],
  ["de", null],
  ["en", null],
] as const)(
  "%s, display name %s: a running answer shows the sent text as the user's row and the chip before any streamed text",
  async (locale, displayName) => {
    const board = ACTIVE[locale];
    const you = displayName ?? board.unnamed;
    const app = await setup({ locale, mode: "silent", displayName });
    // The shell avatar names the same person.
    expect(
      await screen.findByRole("button", { name: `${initials(you)} – ${board.signedInAs} ${you}` }),
    ).toBeTruthy();
    const field = await app.begin();
    await answer(app, field, NOTES);
    await app.user.click(screen.getByRole("button", { name: board.send }));
    await screen.findByRole("button", { name: board.stop });
    expect(logRows().slice(-2)).toEqual([
      { name: you, chip: null, text: [NOTES] },
      { name: board.assistant, chip: board.chip, text: [board.incomplete] },
    ]);
    expect(notesRows()).toHaveLength(1);
    expect(field.value).toBe("");
    expect(field.disabled).toBe(true);
    expect(field.placeholder).toBe(board.placeholder);
    // The design draws no status line above the form; the live text stays for screen readers.
    const composer = screen.getByRole("form", { name: board.field });
    const status = composer.parentElement?.querySelector('[role="status"]');
    expect(status?.className).toBe("sr-only");
    // A poll of the saved state that already holds the sent text keeps one row for it.
    await act(async () => {
      await app.queryClient.refetchQueries({ queryKey: participantKey(USER, ID) });
    });
    expect(notesRows()).toHaveLength(1);
    expect(logRows().at(-1)?.chip).toBe(board.chip);
    await app.user.click(screen.getByRole("button", { name: board.stop }));
    await screen.findByRole("heading", { name: board.checking });
    // H: the field holds the sent text again; the log shows it once, as the server recorded it.
    expect(field.value).toBe(NOTES);
    await waitFor(() => expect(notesRows()).toEqual([{ name: you, chip: null, text: [NOTES] }]));
    expect(logRows().some((row) => row.chip === board.chip)).toBe(false);
    expect(app.requests).toHaveLength(1);
  },
);

test.each(["de", "en"] as const)(
  "explicit consent/paste/Send with truthful configured notice (%s)",
  async (locale) => {
    const app = await setup({ locale });
    const beginButton = await screen.findByRole("button", {
      name: locale === "en" ? "Begin interview" : "Interview beginnen",
    });
    expect((beginButton as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(app.requests).toEqual([]);
    expect(
      screen.getByText(
        locale === "en"
          ? /As soon as you send an answer, it goes to Anthropic/
          : /Sobald Sie eine Antwort senden, geht sie an Anthropic/,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/12.*47/)).toBeTruthy();
    const field = await app.begin();
    await app.user.click(field);
    await app.user.paste(NOTES);
    expect(field.value).toBe(NOTES);
    expect(app.requests).toEqual([]);
    expect(Object.values(localStorage).join(" ")).not.toContain(NOTES);
    await app.user.click(screen.getByRole("button", { name: locale === "en" ? "Send" : "Senden" }));
    await screen.findByText(QUESTION);
    await waitFor(() => expect(field.value).toBe(""));
    expect(app.requests).toHaveLength(1);
    expect(app.requests[0]).toMatchObject({ text: NOTES, locale });
    expect(app.saved()?.transcript.filter((message) => message.text === NOTES)).toHaveLength(1);
  },
);

test("oversized Unicode paste preserves prior unsent text; Enter is a line and Ctrl+Enter explicitly sends", async () => {
  const app = await setup();
  const field = await app.begin();
  await app.user.type(field, "Kurz");
  await app.user.paste("ä".repeat(8001));
  expect(field.value).toBe("Kurz");
  expect(screen.getByRole("alert").textContent).toContain("nicht eingefügt");
  expect(app.requests).toEqual([]);
  await app.user.keyboard("{Enter}");
  expect(field.value).toBe("Kurz\n");
  expect(app.requests).toEqual([]);
  await app.user.keyboard("{Control>}{Enter}{/Control}");
  await screen.findByText(QUESTION);
  expect(app.requests[0]?.text).toBe("Kurz\n");
});

test("lost response retries the immutable UUID and reads the accepted entry before clearing notes", async () => {
  const app = await setup({ mode: "lost" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("heading", { name: "Der Status der Bearbeitung wird geprüft" });
  expect(screen.getByText("Wird geprüft")).toBeTruthy();
  const retry = screen.getByRole("button", { name: "Erneut versuchen" });
  await waitFor(() => expect((retry as HTMLButtonElement).disabled).toBe(false));
  // The design draws no Pausieren in H; the header keeps its own.
  expect(screen.getAllByRole("button", { name: "Pausieren" })).toHaveLength(1);
  expect(field.value).toBe(NOTES);
  expect(field.readOnly).toBe(true);
  await act(async () => {
    await app.i18n.changeLanguage("en");
  });
  await screen.findByRole("heading", { name: "Checking the processing status" });
  await app.user.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(field.value).toBe(""));
  expect(app.requests).toHaveLength(2);
  expect(app.requests[1]).toEqual(app.requests[0]);
  expect(app.requests[1]?.locale).toBe("de");
  expect(app.saved()?.transcript.some((entry) => entry.text === NOTES)).toBe(true);
  expect(app.generation()).toBe(1);
  expect(app.saved()?.transcript.filter((entry) => entry.text === NOTES)).toHaveLength(1);
});

// InterviewStates design, state F (de and en texts as drawn).
test("a draft_unavailable stop keeps the answer and Erneut versuchen sends it as a new request", async () => {
  const app = await setup({ mode: "queue" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("heading", { name: "Ihre Änderung konnte noch nicht geprüft werden" });
  expect(screen.getByText("Bitte später erneut versuchen")).toBeTruthy();
  expect(
    screen.getByText(
      "Gerade werden viele Entwürfe bearbeitet. Ihr zuletzt geprüfter Entwurf ist sicher. Versuchen Sie es später erneut oder pausieren Sie.",
    ),
  ).toBeTruthy();
  const retry = screen.getByRole("button", { name: "Erneut versuchen" }) as HTMLButtonElement;
  await waitFor(() => expect(retry.disabled).toBe(false));
  // The design's "Pausieren" beside the action and the header's both open the pause flow.
  expect(screen.getAllByRole("button", { name: "Pausieren" })).toHaveLength(2);
  expect(field.value).toBe(NOTES);
  expect(field.readOnly).toBe(false);
  // The user row of the running answer goes; the server never recorded the text.
  expect(notesRows()).toEqual([]);
  expect(screen.queryByText("Antwort wird erstellt")).toBeNull();
  expect(screen.queryByRole("button", { name: "Eine andere Antwort schreiben" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Gespeicherten Stand prüfen" })).toBeNull();
  expect(screen.queryByText(/Die Antwort ist unvollständig/)).toBeNull();
  expect(screen.queryByText(/Antwort unvollständig/)).toBeNull();
  await act(async () => {
    await app.i18n.changeLanguage("en");
  });
  await screen.findByRole("heading", { name: "Your change could not be checked yet" });
  expect(screen.getByText("Please try again later")).toBeTruthy();
  expect(
    screen.getByText(
      "Many drafts are being processed. Your last checked draft is safe. Try again later or pause.",
    ),
  ).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Pause" })).toHaveLength(2);
  await app.user.click(screen.getByRole("button", { name: "Try again" }));
  await waitFor(() => expect(field.value).toBe(""));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(app.requests).toHaveLength(2);
  expect(app.requests[1]?.text).toBe(NOTES);
  expect(app.requests[1]?.requestId).not.toBe(app.requests[0]?.requestId);
  expect(app.generation()).toBe(1);
  expect(app.saved()?.transcript.filter((entry) => entry.text === NOTES)).toHaveLength(1);
  expect(
    screen.queryByRole("heading", { name: "Your change could not be checked yet" }),
  ).toBeNull();
});

// The repeat of the spent request id answers a duplicate that names draft_unavailable.
test("a lost draft_unavailable response: the repeat's duplicate shows state F and Erneut versuchen", async () => {
  const app = await setup({ mode: "queue-lost" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("heading", { name: "Der Status der Bearbeitung wird geprüft" });
  const repeat = screen.getByRole("button", { name: "Erneut versuchen" });
  await waitFor(() => expect((repeat as HTMLButtonElement).disabled).toBe(false));
  await app.user.click(repeat);
  await screen.findByRole("heading", { name: "Ihre Änderung konnte noch nicht geprüft werden" });
  expect(app.requests).toHaveLength(2);
  expect(app.requests[1]).toEqual(app.requests[0]);
  expect(
    screen.getByText(
      "Gerade werden viele Entwürfe bearbeitet. Ihr zuletzt geprüfter Entwurf ist sicher. Versuchen Sie es später erneut oder pausieren Sie.",
    ),
  ).toBeTruthy();
  expect(field.value).toBe(NOTES);
  expect(field.readOnly).toBe(false);
  const retry = screen.getByRole("button", { name: "Erneut versuchen" }) as HTMLButtonElement;
  await waitFor(() => expect(retry.disabled).toBe(false));
  expect(screen.queryByRole("button", { name: "Dieselbe Anfrage wiederholen" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Eine andere Antwort schreiben" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Gespeicherten Stand prüfen" })).toBeNull();
  expect(screen.queryByText(/Die Antwort ist unvollständig/)).toBeNull();
  await app.user.click(retry);
  await waitFor(() => expect(field.value).toBe(""));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(app.requests).toHaveLength(3);
  expect(app.requests[2]?.text).toBe(NOTES);
  expect(app.requests[2]?.requestId).not.toBe(app.requests[0]?.requestId);
  expect(app.generation()).toBe(1);
  expect(app.saved()?.transcript.filter((entry) => entry.text === NOTES)).toHaveLength(1);
});

// InterviewStates design, state G: the turn-start preview's queue wait ran out.
const WAIT_ENDED = {
  de: {
    heading: "Die Änderung wartet nicht mehr auf die Prüfung",
    chip: "Wartezeit beendet",
    notice:
      "Die Wartezeit ist abgelaufen. Ihr zuletzt geprüfter Entwurf wurde nicht ersetzt. Sie können die Änderung erneut prüfen lassen oder pausieren.",
    action: "Erneut prüfen",
  },
  en: {
    heading: "The change is no longer waiting to be checked",
    chip: "Waiting period ended",
    notice:
      "The waiting period ended. Your last checked draft was not replaced. You can request another check or pause.",
    action: "Check again",
  },
} as const;
test("a draft_queue_timeout stop shows state G and Erneut prüfen sends the answer as a new request", async () => {
  const app = await setup({ mode: "wait" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("heading", { name: WAIT_ENDED.de.heading });
  expect(screen.getByText(WAIT_ENDED.de.chip)).toBeTruthy();
  expect(screen.getByText(WAIT_ENDED.de.notice)).toBeTruthy();
  const check = screen.getByRole("button", {
    name: WAIT_ENDED.de.action,
  }) as HTMLButtonElement;
  await waitFor(() => expect(check.disabled).toBe(false));
  expect(screen.getAllByRole("button", { name: "Pausieren" })).toHaveLength(2);
  expect(field.value).toBe(NOTES);
  expect(field.readOnly).toBe(false);
  // Not state F: the queue was not full.
  expect(screen.queryByText(/Gerade werden viele Entwürfe bearbeitet/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Erneut versuchen" })).toBeNull();
  await act(async () => {
    await app.i18n.changeLanguage("en");
  });
  await screen.findByRole("heading", { name: WAIT_ENDED.en.heading });
  expect(screen.getByText(WAIT_ENDED.en.chip)).toBeTruthy();
  expect(screen.getByText(WAIT_ENDED.en.notice)).toBeTruthy();
  expect(screen.getAllByRole("button", { name: "Pause" })).toHaveLength(2);
  await app.user.click(screen.getByRole("button", { name: WAIT_ENDED.en.action }));
  await waitFor(() => expect(field.value).toBe(""));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(app.requests).toHaveLength(2);
  expect(app.requests[1]?.text).toBe(NOTES);
  expect(app.requests[1]?.requestId).not.toBe(app.requests[0]?.requestId);
  expect(app.generation()).toBe(1);
  expect(app.saved()?.transcript.filter((entry) => entry.text === NOTES)).toHaveLength(1);
  expect(screen.queryByRole("heading", { name: WAIT_ENDED.en.heading })).toBeNull();
});

test("a lost draft_queue_timeout response: the repeat's duplicate shows state G", async () => {
  const app = await setup({ mode: "wait-lost" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("heading", { name: "Der Status der Bearbeitung wird geprüft" });
  const repeat = screen.getByRole("button", { name: "Erneut versuchen" });
  await waitFor(() => expect((repeat as HTMLButtonElement).disabled).toBe(false));
  await app.user.click(repeat);
  await screen.findByRole("heading", { name: WAIT_ENDED.de.heading });
  expect(app.requests).toHaveLength(2);
  expect(app.requests[1]).toEqual(app.requests[0]);
  expect(screen.getByText(WAIT_ENDED.de.notice)).toBeTruthy();
  expect(field.value).toBe(NOTES);
  expect(field.readOnly).toBe(false);
  const check = screen.getByRole("button", {
    name: WAIT_ENDED.de.action,
  }) as HTMLButtonElement;
  await waitFor(() => expect(check.disabled).toBe(false));
  await app.user.click(check);
  await waitFor(() => expect(field.value).toBe(""));
  expect(app.requests).toHaveLength(3);
  expect(app.requests[2]?.text).toBe(NOTES);
  expect(app.requests[2]?.requestId).not.toBe(app.requests[0]?.requestId);
  expect(app.saved()?.transcript.filter((entry) => entry.text === NOTES)).toHaveLength(1);
});

test("actual budget scope copy retains saved notes and does not blindly create another request", async () => {
  const app = await setup({ mode: "budget" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("heading", { name: "Das gemeinsame Nutzungslimit ist erreicht" });
  expect(screen.getByText("Monatslimit erreicht")).toBeTruthy();
  expect(app.requests).toHaveLength(1);
  expect(app.generation()).toBe(0);
  expect(field.value).toBe(NOTES);
  expect(field.readOnly).toBe(true);
  expect(screen.queryByRole("button", { name: "Erneut versuchen" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Eine andere Antwort schreiben" })).toBeNull();
  await app.user.click(screen.getByRole("button", { name: "Entwurf ansehen" }));
  expect(screen.getByRole("tab", { name: "Entwurf" }).getAttribute("aria-selected")).toBe("true");
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Entwurf" })),
  );
  expect(app.requests).toHaveLength(1);
});

// Pausieren beside a recovery state opens the header's pause flow, with its confirmation
// while the local text is unverified, and returns focus to the button that opened it.
test("an unverified answer's Pausieren asks first, restores focus and then pauses", async () => {
  const app = await setup({ mode: "unpublished" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("heading", { name: "Die Antwort konnte nicht fertiggestellt werden" });
  await waitFor(() =>
    expect(screen.getByText(/Der Text ist nicht als gespeichert bestätigt\./)).toBeTruthy(),
  );
  const composer = screen.getByRole("form", { name: "Ihre Antwort" });
  const pause = within(composer).getByRole("button", { name: "Pausieren" });
  await app.user.click(pause);
  let dialog = await screen.findByRole("dialog", { name: "Lokalen Text verwerfen und pausieren?" });
  await app.user.click(within(dialog).getByRole("button", { name: "Zurück" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(pause);
  expect(field.value).toBe(NOTES);
  expect(app.row().status).toBe("active");
  // The header's Pausieren opens the same dialog and returns focus to itself.
  const header = screen
    .getAllByRole("button", { name: "Pausieren" })
    .find((button) => !composer.contains(button));
  if (!header) throw new Error("No header pause");
  await app.user.click(header);
  dialog = await screen.findByRole("dialog", { name: "Lokalen Text verwerfen und pausieren?" });
  await app.user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(header);
  await app.user.click(pause);
  dialog = await screen.findByRole("dialog", { name: "Lokalen Text verwerfen und pausieren?" });
  await app.user.click(
    within(dialog).getByRole("button", { name: "Lokalen Text verwerfen und pausieren" }),
  );
  await waitFor(() => expect(currentPath(app.router)).toBe("/interviews"));
  expect(app.row().status).toBe("paused");
  expect(app.requests).toHaveLength(1);
});

test("a rejected send removes notes/actions and focuses the permitted explanation", async () => {
  const app = await setup({ mode: "denied" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("heading", { name: /Ihr Zugriff hat sich geändert/ });
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(document.body.textContent).not.toContain("PRIVATE_STACK_CANARY");
  expect(document.body.textContent).not.toContain(NOTES);
  await waitFor(() =>
    expect(document.activeElement?.textContent).toContain("Ihr Zugriff hat sich geändert"),
  );
});

test("unsent navigation and pause are reversible and do not silently discard notes", async () => {
  const app = await setup();
  const field = await app.begin();
  await answer(app, field, NOTES);
  const back = screen.getByRole("link", { name: /Meine Interviews/ });
  await app.user.click(back);
  await screen.findByRole("dialog", { name: "Dieses Interview verlassen?" });
  await app.user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(back);
  expect(field.value).toBe(NOTES);
  await app.user.click(screen.getByRole("button", { name: "Pausieren" }));
  const dialog = await screen.findByRole("dialog", {
    name: "Lokalen Text verwerfen und pausieren?",
  });
  await app.user.click(within(dialog).getByRole("button", { name: "Zurück" }));
  expect(field.value).toBe(NOTES);
  expect(app.row().status).toBe("active");
  expect(app.requests).toEqual([]);
});

test("terminal metadata masks a focused unsent composer despite the cached active session", async () => {
  const app = await setup();
  const field = await app.begin();
  await answer(app, field, NOTES);
  app.cancel();
  await act(async () => {
    await app.queryClient.invalidateQueries({
      queryKey: [...participantKey(USER, ID), "metadata"],
    });
  });
  await screen.findByText(/Dieses Interview ist beendet/);
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(document.body.textContent).not.toContain(NOTES);
  expect(app.requests).toEqual([]);
  await waitFor(() =>
    expect(document.activeElement?.textContent).toContain("Dieses Interview ist beendet"),
  );
});

test("busy notes cannot send again; Stop closes only this request and recovers its accepted text", async () => {
  const app = await setup({ mode: "held" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("button", { name: "Antwort anhalten" });
  expect(field.readOnly).toBe(true);
  await app.user.keyboard("{Control>}{Enter}{/Control}");
  expect(app.requests).toHaveLength(1);
  await app.user.click(screen.getByRole("button", { name: "Antwort anhalten" }));
  await screen.findByRole("heading", { name: "Der Status der Bearbeitung wird geprüft" });
  expect(screen.getByRole("button", { name: "Erneut versuchen" })).toBeTruthy();
  await waitFor(() => expect(app.saved()?.turnRunning).toBe(false));
  expect(app.saved()?.transcript.some((entry) => entry.text === NOTES)).toBe(true);
  expect(field.value).toBe(NOTES);
  expect(app.requests).toHaveLength(1);
});

test("accepted budget-failed notes survive real pause/resume calls without another generation request", async () => {
  const app = await setup({ mode: "budget" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("button", { name: "Entwurf ansehen" });
  const composer = screen.getByRole("form", { name: "Ihre Antwort" });
  await waitFor(() =>
    expect(screen.getByText(/Ihre Antwort ist im Gespräch gespeichert\./)).toBeTruthy(),
  );
  await app.user.click(within(composer).getByRole("button", { name: "Pausieren" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  await waitFor(() => expect(currentPath(app.router)).toBe("/interviews"));
  await act(() => app.router.navigate({ to: "/interviews/$id", params: { id: ID } }));
  await app.user.click(await screen.findByRole("button", { name: "Fortsetzen" }));
  await waitFor(() =>
    expect(
      [...screen.getByRole("log").querySelectorAll("p")].some(
        (paragraph) => paragraph.textContent === NOTES,
      ),
    ).toBe(true),
  );
  expect(app.row().status).toBe("active");
  expect(app.requests).toHaveLength(1);
  expect(app.generation()).toBe(0);
});

test("a definite stale-revision refusal can recover through an explicit different answer after fresh ownership", async () => {
  const app = await setup({ mode: "stale" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  const resume = await screen.findByRole("button", { name: "Fortsetzen" });
  expect(app.requests).toHaveLength(1);
  expect(app.requests[0]).toMatchObject({ text: NOTES, revision: 0 });
  await waitFor(() => expect(app.saved()?.revision).toBe(1));
  expect(app.saved()?.transcript.some((entry) => entry.text === NOTES)).toBe(false);
  await app.user.click(resume);
  await waitFor(() => expect(field.disabled).toBe(false));
  expect(field.value).toBe(NOTES);
  expect(field.readOnly).toBe(true);
  expect(app.requests).toHaveLength(1); // Continue never resends or invents a new request ID.
  expect(screen.queryByRole("button", { name: "Dieselbe Anfrage wiederholen" })).toBeNull();
  await app.user.click(field);
  await app.user.keyboard("{Control>}{Enter}{/Control}");
  expect(app.requests).toHaveLength(1); // A known stale refusal is not retried through the keyboard.
  const different = await screen.findByRole("button", { name: "Eine andere Antwort schreiben" });
  await app.user.click(different);
  const dialog = await screen.findByRole("dialog", { name: "Unbestätigten Text verwerfen?" });
  await app.user.click(within(dialog).getByRole("button", { name: "Zurück" }));
  expect(field.value).toBe(NOTES);
  await app.user.click(different);
  await app.user.click(
    within(await screen.findByRole("dialog")).getByRole("button", { name: "Text verwerfen" }),
  );
  await waitFor(() => expect(field.value).toBe(""));
  const changed = "The exception owner is the Clerk.";
  await answer(app, field, changed);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByText(QUESTION);
  expect(app.requests).toHaveLength(2);
  expect(app.requests[1]?.text).toBe(changed);
  expect(app.requests[1]?.revision).toBe(1);
  expect(app.requests[1]?.requestId).not.toBe(app.requests[0]?.requestId);
  expect(app.requests.filter((request) => request.text === NOTES)).toHaveLength(1);
});

// The provider declined the answer at once: the text stays in the field to change and send as a
// new answer, without the discard step.
test("a declined answer stays in the field and is sent again as a new request", async () => {
  const app = await setup({ mode: "declined" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("heading", {
    name: "Der Assistent konnte diese Antwort nicht übernehmen",
  });
  expect(screen.getByText("Nicht übernommen")).toBeTruthy();
  expect(field.value).toBe(NOTES);
  await waitFor(() => expect(field.readOnly || field.disabled).toBe(false));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(notesRows()).toEqual([]);
  await answer(app, field, " (anders)");
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await waitFor(() => expect(app.requests).toHaveLength(2));
  expect(new Set(app.requests.map((request) => request.requestId)).size).toBe(2);
});

test("assistant text the running turn has already saved shows once, as its saved entry", async () => {
  const app = await setup({ mode: "midturn" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("button", { name: "Antwort anhalten" });
  await screen.findByText(SECOND_CALL);
  // The draft marker read the session again: the saved entry of call 0 is in the log.
  await waitFor(() => expect(logRows().map((row) => row.text.join(" "))).toContain(FIRST_CALL));
  const rows = logRows();
  expect(rows.filter((row) => row.text.join(" ").includes(FIRST_CALL))).toHaveLength(1);
  expect(rows.at(-1)).toEqual({
    name: "Assistent",
    chip: "Antwort wird erstellt",
    text: [SECOND_CALL, "Die Antwort ist noch nicht vollständig."],
  });
  // Stopped: the provisional row keeps only the text that was never saved.
  await app.user.click(screen.getByRole("button", { name: "Antwort anhalten" }));
  await screen.findByText(
    "Der laufende Text ist vorläufig. Maßgeblich sind das gespeicherte Gespräch und der Entwurf.",
  );
  const stopped = logRows();
  expect(stopped.filter((row) => row.text.join(" ").includes(FIRST_CALL))).toHaveLength(1);
  expect(stopped.at(-1)?.text[0]).toBe(SECOND_CALL);
});

test("the live text loses the saved calls of its turn from the front, whitespace aside", () => {
  expect(unsavedStreamText(`${FIRST_CALL}\n\n${SECOND_CALL}`, [], undefined, false)).toBe(
    `${FIRST_CALL}\n\n${SECOND_CALL}`,
  );
  const transcript = [
    { id: "turn", role: "user", text: NOTES },
    // The server joins a call's text blocks with a line break the stream does not carry.
    { id: "call-0", role: "assistant", text: "Danke.\nIch lege die Bestellfreigabe an." },
  ];
  expect(
    unsavedStreamText(
      `Danke.Ich lege die Bestellfreigabe an.\n\n${SECOND_CALL}`,
      transcript,
      "turn",
      false,
    ),
  ).toBe(SECOND_CALL);
  // Text that does not continue the stream leaves it whole; the opening has no user entry.
  expect(unsavedStreamText("Andere Worte", transcript, "turn", false)).toBe("Andere Worte");
  expect(
    unsavedStreamText(
      `${FIRST_CALL}${SECOND_CALL}`,
      [{ id: "call-0", role: "assistant", text: FIRST_CALL }],
      undefined,
      true,
    ),
  ).toBe(SECOND_CALL);
});

test("the read-back after a turn starts after its end, not with a read already in flight", async () => {
  const app = await setup({ mode: "lagging" });
  const field = await app.begin();
  await answer(app, field, NOTES);
  await app.user.click(screen.getByRole("button", { name: "Senden" }));
  await screen.findByRole("button", { name: "Antwort anhalten" });
  // The draft marker's session read is in flight, holding the state from before the reply.
  await waitFor(() => expect(app.heldSession()).toBe(true));
  await act(async () => app.finishLagging());
  await waitFor(() => expect(field.value).toBe(""));
  expect(logRows().at(-1)).toEqual({ name: "Assistent", chip: null, text: [QUESTION] });
});

test("live answer, saved entry ahead of the stream: a stream that is only the start of the first saved reply shows nothing again", () => {
  const transcript = [
    { id: "turn", role: "user", text: NOTES },
    { id: "call-0", role: "assistant", text: "Thanks for the details." },
  ];
  expect(unsavedStreamText("Thanks", transcript, "turn", false)).toBe("");
  expect(unsavedStreamText("Thanks for the", transcript, "turn", false)).toBe("");
  expect(unsavedStreamText("Thanks for the details.", transcript, "turn", false)).toBe("");
  // A stream that departs from the saved reply is not covered by it.
  expect(unsavedStreamText("Thank you", transcript, "turn", false)).toBe("Thank you");
});

test("live answer, saved entry ahead of the stream: a stream that is only the start of the second saved reply shows nothing again", () => {
  const transcript = [
    { id: "turn", role: "user", text: NOTES },
    { id: "call-0", role: "assistant", text: FIRST_CALL },
    { id: "call-1", role: "assistant", text: "Thanks for the details." },
  ];
  expect(
    unsavedStreamText(
      `${FIRST_CALL}

Thanks`,
      transcript,
      "turn",
      false,
    ),
  ).toBe("");
  expect(
    unsavedStreamText(
      `${FIRST_CALL}

`,
      transcript,
      "turn",
      false,
    ),
  ).toBe("");
  // Only the first call saved: the second call's streamed start stays live.
  expect(
    unsavedStreamText(
      `${FIRST_CALL}

Thanks`,
      transcript.slice(0, 2),
      "turn",
      false,
    ),
  ).toBe("Thanks");
});
