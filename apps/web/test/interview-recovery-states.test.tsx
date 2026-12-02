// The answer composer's recovery states B to I read as the approved InterviewStates design
// draws them (docs/design/interview.md): a
// heading, a neutral chip, a notice and the design's actions. Facts the design lacks follow its
// notice as further sentences (docs/design/interview.md, "Recovery and unavailable states").
// F and G are the turn-start draft check's stops: the text was never published.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { AnswerComposer } from "../src/features/interviews/answer-composer";
import type { InterviewAnswerState } from "../src/features/interviews/use-answer";
import { createI18n } from "../src/i18n";

type State = "B" | "C" | "D" | "E" | "F" | "G" | "H" | "I";
const IDS = {
  interviewId: "00000000-0000-4000-8000-000000000010",
  requestId: "00000000-0000-4000-8000-000000000011",
  turnId: "00000000-0000-4000-8000-000000000012",
  revision: 1,
  sequence: 1,
  turnRevision: 1,
};
const stopped = (reason: string, budgetScope?: "interview" | "month") => ({
  terminal: {
    ...IDS,
    type: "complete",
    outcome: "stopped",
    reason,
    ...(budgetScope ? { budgetScope } : {}),
  },
});
const STATES: Record<State, Partial<InterviewAnswerState>> = {
  B: stopped("refusal") as Partial<InterviewAnswerState>,
  C: stopped("count_failed") as Partial<InterviewAnswerState>,
  D: stopped("budget_exhausted", "interview") as Partial<InterviewAnswerState>,
  E: stopped("budget_exhausted", "month") as Partial<InterviewAnswerState>,
  F: { attempt: null, draftStop: "queueFull", recorded: false },
  G: { attempt: null, draftStop: "waitEnded", recorded: false },
  H: { failed: true, terminal: undefined },
  I: stopped("timeout") as Partial<InterviewAnswerState>,
};
const SAVED = {
  de: "Ihre Antwort ist im Gespräch gespeichert.",
  en: "Your answer is saved in the conversation.",
};
const UNVERIFIED = {
  de: "Der Text ist nicht als gespeichert bestätigt. Lassen Sie dieses Fenster während der Prüfung geöffnet.",
  en: "The text has not been verified as saved. Keep this window open while checking.",
};
/** The design's heading, chip, notice, caption and actions; then the app's additional sentences. */
const BOARD: Record<
  "de" | "en",
  Record<
    State,
    {
      readonly heading: string;
      readonly chip: string;
      readonly notice: string;
      readonly meta?: string;
      readonly actions: readonly string[];
      readonly more?: string;
    }
  >
> = {
  de: {
    B: {
      heading: "Die Antwort konnte nicht fertiggestellt werden",
      chip: "Antwort unvollständig",
      notice:
        "Ihr zuletzt geprüfter Entwurf ist erhalten. Sie können Ihren Punkt anders beschreiben oder das Interview pausieren.",
      actions: ["Antwort anpassen", "Pausieren"],
    },
    C: {
      heading: "Die KI ist gerade nicht verfügbar",
      chip: "Nutzung nicht prüfbar",
      notice:
        "Die verfügbare Nutzung konnte nicht geprüft werden. Es wurde keine neue KI-Antwort angefordert. Ihr Entwurf ist erhalten.",
      more: "Ihr Text kann bereits zur Zählung an Anthropic gesendet worden sein.",
      actions: ["Erneut prüfen", "Pausieren"],
    },
    D: {
      heading: "Das Nutzungslimit dieses Interviews ist erreicht",
      chip: "Interviewlimit erreicht",
      notice:
        "Es wird keine weitere KI-Antwort erstellt. Ein Administrator kann das Limit prüfen. Ihren Entwurf können Sie weiterhin ansehen.",
      more: "Ein Administrator kann das Limit pro Interview unter Administration · KI-Assistent erhöhen; danach setzen Sie mit Ihrer nächsten Antwort fort.",
      actions: ["Entwurf ansehen", "Pausieren"],
    },
    E: {
      heading: "Das gemeinsame Nutzungslimit ist erreicht",
      chip: "Monatslimit erreicht",
      notice:
        "Weitere KI-Antworten sind derzeit nicht möglich. Ein Administrator kann die Nutzung und das Limit prüfen. Ihr Entwurf bleibt erhalten.",
      more: "Ein Administrator kann das Monatslimit unter Administration · KI-Assistent erhöhen, sonst gilt zu Beginn des nächsten Monats wieder das volle Limit.",
      actions: ["Entwurf ansehen", "Pausieren"],
    },
    F: {
      heading: "Ihre Änderung konnte noch nicht geprüft werden",
      chip: "Bitte später erneut versuchen",
      notice:
        "Gerade werden viele Entwürfe bearbeitet. Ihr zuletzt geprüfter Entwurf ist sicher. Versuchen Sie es später erneut oder pausieren Sie.",
      actions: ["Erneut versuchen", "Pausieren"],
    },
    G: {
      heading: "Die Änderung wartet nicht mehr auf die Prüfung",
      chip: "Wartezeit beendet",
      notice:
        "Die Wartezeit ist abgelaufen. Ihr zuletzt geprüfter Entwurf wurde nicht ersetzt. Sie können die Änderung erneut prüfen lassen oder pausieren.",
      actions: ["Erneut prüfen", "Pausieren"],
    },
    H: {
      heading: "Der Status der Bearbeitung wird geprüft",
      chip: "Wird geprüft",
      notice:
        "Die Bearbeitung dauert länger als erwartet. Wir prüfen, ob dieser Versuch beendet ist. Bis dahin bleiben eine neue Antwort und Änderungen gesperrt.",
      more: "Erneut versuchen wiederholt dieselbe Anfrage; Ihre Notizen werden nicht doppelt hinzugefügt.",
      meta: "Der zuletzt geprüfte Entwurf bleibt sichtbar.",
      actions: ["Erneut versuchen"],
    },
    I: {
      heading: "Dieser Versuch ist beendet",
      chip: "Antwort unvollständig",
      notice:
        "Die Antwort konnte nicht fertiggestellt werden. Ihr zuletzt geprüfter Entwurf ist erhalten. Sie können es erneut versuchen oder pausieren.",
      meta: "Eine noch ungeklärte Nutzung wird weiter berücksichtigt.",
      actions: ["Erneut versuchen", "Pausieren"],
    },
  },
  en: {
    B: {
      heading: "The answer could not be completed",
      chip: "Incomplete response",
      notice:
        "Your last checked draft is preserved. You can describe your point differently or pause the interview.",
      actions: ["Edit answer", "Pause"],
    },
    C: {
      heading: "AI is temporarily unavailable",
      chip: "Usage check unavailable",
      notice:
        "Available usage could not be checked. No new AI response was requested. Your draft is preserved.",
      more: "Your text may already have been sent to Anthropic for counting.",
      actions: ["Check again", "Pause"],
    },
    D: {
      heading: "This interview has reached its usage limit",
      chip: "Interview limit reached",
      notice:
        "No further AI response will be generated. An administrator can review the limit. You can still view your draft.",
      more: "An administrator can raise the per-interview limit under Administration · AI assistant; then you continue with your next answer.",
      actions: ["View draft", "Pause"],
    },
    E: {
      heading: "The shared usage limit has been reached",
      chip: "Monthly limit reached",
      notice:
        "Further AI responses are currently unavailable. An administrator can review usage and the limit. Your draft is preserved.",
      more: "An administrator can raise the monthly limit under Administration · AI assistant, or the limit resets at the start of the next month.",
      actions: ["View draft", "Pause"],
    },
    F: {
      heading: "Your change could not be checked yet",
      chip: "Please try again later",
      notice:
        "Many drafts are being processed. Your last checked draft is safe. Try again later or pause.",
      actions: ["Try again", "Pause"],
    },
    G: {
      heading: "The change is no longer waiting to be checked",
      chip: "Waiting period ended",
      notice:
        "The waiting period ended. Your last checked draft was not replaced. You can request another check or pause.",
      actions: ["Check again", "Pause"],
    },
    H: {
      heading: "Checking the processing status",
      chip: "Checking",
      notice:
        "Processing is taking longer than expected. We are checking whether this attempt has ended. Another response and draft edits remain unavailable until then.",
      more: "Try again repeats the same request; your notes are not added twice.",
      meta: "The last checked draft stays visible.",
      actions: ["Try again"],
    },
    I: {
      heading: "This attempt has ended",
      chip: "Incomplete response",
      notice:
        "The response could not be completed. Your last checked draft is preserved. You can try again or pause.",
      meta: "Any usage that is still unresolved remains accounted for.",
      actions: ["Try again", "Pause"],
    },
  },
};

function composer(
  state: State,
  options: {
    readonly locale?: "de" | "en";
    readonly recorded?: boolean;
    readonly checked?: boolean;
    readonly saved?: boolean | null;
    readonly pause?: boolean;
    /** The turn's stop reason, in place of the state's own. */
    readonly stop?: string;
  } = {},
) {
  const locale = options.locale ?? "de";
  const calls = {
    send: vi.fn(),
    clear: vi.fn(),
    reload: vi.fn(
      async (): Promise<boolean | null> => (options.saved === undefined ? true : options.saved),
    ),
    pause: vi.fn(),
    showDraft: vi.fn(),
  };
  const answer = {
    attempt: { requestId: IDS.requestId, revision: 0, locale, text: "Notizen" },
    pending: false,
    checking: false,
    checked: options.checked ?? true,
    recorded: options.recorded ?? true,
    failed: false,
    refusal: undefined,
    terminal: undefined,
    draftStop: null,
    text: "Notizen",
    bytes: 7,
    fieldError: null,
    change: vi.fn(),
    stop: vi.fn(),
    send: calls.send,
    clear: calls.clear,
    reload: calls.reload,
    ...(options.stop === undefined ? STATES[state] : stopped(options.stop)),
  } as unknown as InterviewAnswerState;
  render(
    <I18nextProvider i18n={createI18n(locale)}>
      <AnswerComposer
        answer={answer}
        enabled
        turnRunning={false}
        explanation={createRef()}
        {...(options.pause === false ? {} : { onPause: calls.pause })}
        onShowDraft={calls.showDraft}
      />
    </I18nextProvider>,
  );
  const form = screen.getByRole("form", {
    name: locale === "de" ? "Ihre Antwort" : "Your answer",
  });
  return { ...calls, form, user: userEvent.setup() };
}

const CASES = (["de", "en"] as const).flatMap((locale) =>
  (Object.keys(STATES) as State[]).map((state) => [locale, state] as const),
);
test.each(CASES)(
  "%s: state %s shows the design's heading, chip, notice and actions",
  (locale, state) => {
    const { form } = composer(state, { locale });
    const board = BOARD[locale][state];
    const region = screen.getByRole("region", { name: board.heading });
    expect(within(region).getByRole("heading", { name: board.heading })).toBeTruthy();
    expect(within(region).getByText(board.chip)).toBeTruthy();
    // F and G were never published, so no saved/unverified sentence follows them.
    const unpublished = state === "F" || state === "G";
    const notice = [board.notice, board.more, unpublished ? undefined : SAVED[locale]]
      .filter(Boolean)
      .join(" ");
    expect(within(region).getByRole("status").textContent).toBe(notice);
    if (board.meta) expect(within(region).getByText(board.meta)).toBeTruthy();
    expect(
      within(form)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(board.actions);
  },
);

// The provider failure classes of a generation call reach the participant as the design's
// existing states, never as a provider's word: what a retry can clear ends the attempt (I, "Erneut
// versuchen", as after a timeout), every other class leaves the answer unfinished (B).
const PROVIDER_STOPS = [
  ["rate_limited", "I"],
  ["provider_unavailable", "I"],
  ["network", "I"],
  ["timeout", "I"],
  ["key_refused", "B"],
  ["model_unavailable", "B"],
  ["request_rejected", "B"],
  ["provider_error", "B"],
] as const;
test.each(
  (["de", "en"] as const).flatMap((locale) =>
    PROVIDER_STOPS.map(([stop, state]) => [locale, stop, state] as const),
  ),
)("%s: a turn stopped by %s reads as state %s, without provider words", (locale, stop, state) => {
  const { form } = composer(state, { locale, stop });
  const board = BOARD[locale][state];
  const region = screen.getByRole("region", { name: board.heading });
  expect(within(region).getByText(board.chip)).toBeTruthy();
  expect(within(region).getByRole("status").textContent).toBe(`${board.notice} ${SAVED[locale]}`);
  expect(
    within(form)
      .getAllByRole("button")
      .map((button) => button.textContent),
  ).toEqual(board.actions);
  expect(form.textContent).not.toMatch(
    /429|529|rate.?limit|overload|api.?key|Schlüssel|Anthropic/i,
  );
});

test.each(["de", "en"] as const)(
  "%s: an unverified answer's notice says so after the design's sentence",
  (locale) => {
    composer("B", { locale, recorded: false });
    const region = screen.getByRole("region", { name: BOARD[locale].B.heading });
    expect(within(region).getByRole("status").textContent).toBe(
      `${BOARD[locale].B.notice} ${UNVERIFIED[locale]}`,
    );
  },
);

test.each(["B", "C", "D", "E", "F", "G", "I"] as const)(
  "Pausieren in state %s opens the page's pause flow from its own button",
  async (state) => {
    const { form, pause, user } = composer(state);
    const button = within(form).getByRole("button", { name: "Pausieren" });
    await user.click(button);
    expect(pause).toHaveBeenCalledWith(button);
  },
);

test("without a pause on the page the recovery states draw no Pausieren", () => {
  const { form } = composer("B", { pause: false });
  expect(within(form).queryByRole("button", { name: "Pausieren" })).toBeNull();
});

// G's "Erneut prüfen", like F's "Erneut versuchen", sends the kept text as a new request.
test.each([
  ["F", "Erneut versuchen"],
  ["G", "Erneut prüfen"],
] as const)("%s sends the kept text with %s", async (state, name) => {
  const { form, send, reload, clear, user } = composer(state);
  await user.click(within(form).getByRole("button", { name }));
  expect(send).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
  expect(clear).not.toHaveBeenCalled();
});

test("H repeats the same request", async () => {
  const { form, send, clear, user } = composer("H");
  await user.click(within(form).getByRole("button", { name: "Erneut versuchen" }));
  expect(send).toHaveBeenCalledTimes(1);
  expect(clear).not.toHaveBeenCalled();
});

test.each([
  ["B", "Antwort anpassen"],
  ["I", "Erneut versuchen"],
] as const)("%s frees a saved answer's composer for the next answer", async (state, name) => {
  const { form, send, clear, user } = composer(state);
  await user.click(within(form).getByRole("button", { name }));
  expect(clear).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
});

test.each([
  ["B", "Antwort anpassen"],
  ["I", "Erneut versuchen"],
] as const)("%s asks before discarding an unverified answer", async (state, name) => {
  const { form, clear, user } = composer(state, { recorded: false });
  await user.click(within(form).getByRole("button", { name }));
  const dialog = await screen.findByRole("dialog", { name: "Unbestätigten Text verwerfen?" });
  expect(clear).not.toHaveBeenCalled();
  await user.click(within(dialog).getByRole("button", { name: "Text verwerfen" }));
  expect(clear).toHaveBeenCalledTimes(1);
});

const UNCHECKED = [
  ["B", "Antwort anpassen"],
  ["I", "Erneut versuchen"],
] as const;
test.each(UNCHECKED)(
  "%s re-reads the saved state before an unverified answer whose read-back failed can be discarded",
  async (state, name) => {
    const { form, reload, clear, user } = composer(state, {
      recorded: false,
      checked: false,
      saved: false,
    });
    await user.click(within(form).getByRole("button", { name }));
    expect(reload).toHaveBeenCalledTimes(1);
    const dialog = await screen.findByRole("dialog", { name: "Unbestätigten Text verwerfen?" });
    expect(clear).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Text verwerfen" }));
    expect(clear).toHaveBeenCalledTimes(1);
  },
);

test.each(UNCHECKED)(
  "%s frees the composer without a dialog once the re-read finds the answer saved",
  async (state, name) => {
    const { form, reload, clear, user } = composer(state, {
      recorded: false,
      checked: false,
      saved: true,
    });
    await user.click(within(form).getByRole("button", { name }));
    expect(reload).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("dialog")).toBeNull();
  },
);

test.each(UNCHECKED)(
  "%s neither discards nor asks while the saved state still cannot be read",
  async (state, name) => {
    const { form, reload, clear, user } = composer(state, {
      recorded: false,
      checked: false,
      saved: null,
    });
    await user.click(within(form).getByRole("button", { name }));
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(clear).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
  },
);

test.each([true, false])(
  "C re-reads the saved state and frees the composer only for a saved answer (saved: %s)",
  async (saved) => {
    const { form, reload, clear, send, user } = composer("C", { saved });
    await user.click(within(form).getByRole("button", { name: "Erneut prüfen" }));
    expect(reload).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(clear).toHaveBeenCalledTimes(saved ? 1 : 0));
    expect(send).not.toHaveBeenCalled();
  },
);

test.each(["D", "E"] as const)("%s shows the draft and never resends", async (state) => {
  const { form, showDraft, send, clear, user } = composer(state);
  await user.click(within(form).getByRole("button", { name: "Entwurf ansehen" }));
  expect(showDraft).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
  expect(clear).not.toHaveBeenCalled();
});

// An answer the provider declined at once was not taken (the server kept nothing of it): it stays
// in the field to change and send as a new answer, without the discard step of B.
test.each([
  [
    "de",
    "Der Assistent konnte diese Antwort nicht übernehmen",
    "Nicht übernommen",
    "Ihre Antwort wurde nicht ins Gespräch übernommen und nicht gespeichert. Sie steht noch im Feld: Ändern Sie sie und senden Sie sie erneut.",
    ["Senden", "Pausieren"],
  ],
  [
    "en",
    "The assistant could not take this answer",
    "Not taken",
    "Your answer was not taken into the conversation and nothing of it was saved. It is still in the field: change it and send it again.",
    ["Send", "Pause"],
  ],
] as const)(
  "%s: a declined answer stays editable in the field",
  (locale, heading, chip, notice, actions) => {
    render(
      <I18nextProvider i18n={createI18n(locale)}>
        <AnswerComposer
          answer={
            {
              attempt: null,
              pending: false,
              checking: false,
              checked: true,
              recorded: false,
              failed: false,
              refusal: undefined,
              terminal: undefined,
              draftStop: "notTaken",
              text: "Notizen",
              bytes: 7,
              fieldError: null,
              change: vi.fn(),
              stop: vi.fn(),
              send: vi.fn(),
              clear: vi.fn(),
              reload: vi.fn(),
            } as unknown as InterviewAnswerState
          }
          enabled
          turnRunning={false}
          explanation={createRef()}
          onPause={vi.fn()}
        />
      </I18nextProvider>,
    );
    const region = screen.getByRole("region", { name: heading });
    expect(within(region).getByText(chip)).toBeTruthy();
    expect(within(region).getByRole("status").textContent).toBe(notice);
    const form = screen.getByRole("form", {
      name: locale === "de" ? "Ihre Antwort" : "Your answer",
    });
    const field = within(form).getByRole("textbox") as HTMLTextAreaElement;
    expect(field.value).toBe("Notizen");
    expect(field.disabled).toBe(false);
    expect(
      within(form)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(actions);
    expect((within(form).getAllByRole("button")[0] as HTMLButtonElement).disabled).toBe(false);
  },
);
