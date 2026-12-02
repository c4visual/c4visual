// While an answer is being created, the composer looks as the InterviewStates design draws
// state A "Aktive Antwort" (docs/design/interview.md): the field disabled
// with the design's placeholder, the lock line under it named by the field's aria-describedby, and
// a disabled primary "Senden" followed by "Antwort anhalten". Another tab's running turn shows the
// same field and lock line with a disabled "Senden" and no "Antwort anhalten".
import { render, screen } from "@testing-library/react";
import { createRef, type RefObject } from "react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { AnswerComposer } from "../src/features/interviews/answer-composer";
import type { InterviewAnswerState } from "../src/features/interviews/use-answer";
import { createI18n } from "../src/i18n";

const BOARD = {
  de: {
    field: "Ihre Antwort",
    placeholder: "Nach der aktuellen Antwort können Sie fortfahren.",
    lock: "Während der Antwort sind Senden und Änderungen am Entwurf gesperrt.",
    send: "Senden",
    stop: "Antwort anhalten",
    status: "Antwort wird erstellt …",
  },
  en: {
    field: "Your answer",
    placeholder: "You can continue after the current response.",
    lock: "Sending and draft edits are unavailable while the response is running.",
    send: "Send",
    stop: "Stop response",
    status: "Preparing answer …",
  },
} as const;
const NOTES = "Wir erfassen Angebote im CRM.";
const ATTEMPT = {
  requestId: "00000000-0000-4000-8000-000000000001",
  revision: 1,
  locale: "de",
  text: NOTES,
} as const;

function state(input: Partial<InterviewAnswerState> = {}) {
  return {
    attempt: null,
    pending: false,
    checking: false,
    draftStop: null,
    text: NOTES,
    bytes: 29,
    fieldError: null,
    change: vi.fn(),
    send: vi.fn(),
    stop: vi.fn(),
    ...input,
  } as unknown as InterviewAnswerState;
}
function view(
  locale: "de" | "en",
  answer: InterviewAnswerState,
  turnRunning: boolean,
  options: { enabled?: boolean; explanation?: RefObject<HTMLDivElement | null> } = {},
) {
  return (
    <I18nextProvider i18n={createI18n(locale)}>
      <AnswerComposer
        answer={answer}
        enabled={options.enabled ?? true}
        turnRunning={turnRunning}
        explanation={options.explanation ?? createRef()}
      />
    </I18nextProvider>
  );
}
/** The field, its lock line and the actions row's buttons in DOM order. */
function composer(locale: "de" | "en") {
  const board = BOARD[locale];
  const box = screen.getByRole("textbox", { name: board.field }) as HTMLTextAreaElement;
  const lock = screen.getByText(board.lock, { exact: true });
  const actions = [...(box.form?.querySelectorAll("button") ?? [])];
  return { board, box, lock, actions };
}

test.each(["de", "en"] as const)(
  "%s: this tab's running answer draws InterviewStates A",
  (locale) => {
    render(view(locale, state({ attempt: ATTEMPT, pending: true }), false));
    const { board, box, lock, actions } = composer(locale);
    expect(box.disabled).toBe(true);
    // The sent text is the log's "Du" row, so the field is empty and shows the placeholder.
    expect(box.value).toBe("");
    expect(box.placeholder).toBe(board.placeholder);
    expect(box.getAttribute("aria-describedby")?.split(" ")).toEqual([lock.id]);
    expect(lock.previousElementSibling).toBe(box);
    expect(actions.map((button) => [button.textContent, button.disabled, button.type])).toEqual([
      [board.send, true, "submit"],
      [board.stop, false, "button"],
    ]);
    expect(actions[0]?.dataset.slot).toBe("button");
    expect(actions[0]?.className).toContain("bg-accent-fill");
    // The live status stays, so screen readers still hear that an answer is being created; the
    // design draws no visible status line above the form.
    expect(screen.getByRole("status").textContent).toBe(board.status);
    expect(screen.getByRole("status").className).toBe("sr-only");
  },
);

test.each(["de", "en"] as const)(
  "%s: another tab's running turn shows the same placeholder and lock line with a disabled Send",
  (locale) => {
    render(view(locale, state(), true));
    const { board, box, lock, actions } = composer(locale);
    expect(box.disabled).toBe(true);
    expect(box.placeholder).toBe(board.placeholder);
    expect(box.getAttribute("aria-describedby")?.split(" ")).toEqual([lock.id]);
    expect(actions.map((button) => [button.textContent, button.disabled])).toEqual([
      [board.send, true],
    ]);
  },
);

test("an idle composer keeps its own placeholder and hint, without the lock line", () => {
  render(view("en", state(), false));
  const box = screen.getByRole("textbox", { name: "Your answer" }) as HTMLTextAreaElement;
  expect(box.disabled).toBe(false);
  expect(box.placeholder).toBe("Describe your work, or paste the notes you want to discuss …");
  expect(screen.queryByText(BOARD.en.lock, { exact: true })).toBeNull();
  expect(screen.queryByRole("button", { name: "Stop response" })).toBeNull();
});

test("a send from the field moves the focus to Stop response, not to the page", () => {
  const idle = state();
  const { rerender } = render(view("en", idle, false));
  const box = screen.getByRole("textbox", { name: "Your answer" });
  box.focus();
  rerender(view("en", state({ attempt: ATTEMPT, pending: true }), false));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Stop response" }));
});

test("another tab's turn moves a focus in the field to the lock line", () => {
  const { rerender } = render(view("en", state(), false));
  screen.getByRole("textbox", { name: "Your answer" }).focus();
  rerender(view("en", state(), true));
  expect(document.activeElement).toBe(screen.getByText(BOARD.en.lock, { exact: true }));
});

test("another tab's turn leaves a focus outside the composer where it is", () => {
  const outside = document.createElement("button");
  document.body.append(outside);
  const { rerender } = render(view("en", state(), false));
  outside.focus();
  rerender(view("en", state(), true));
  expect(document.activeElement).toBe(outside);
  outside.remove();
});

// The lock's own elements unmount when the turn ends: the focus they held comes back to the
// composer instead of dropping to the page ("composer focus stable when answers arrive").
test("the field gets the focus back when this tab's answer arrives", () => {
  const { rerender } = render(view("en", state(), false));
  const box = screen.getByRole("textbox", { name: "Your answer" });
  box.focus();
  rerender(view("en", state({ attempt: ATTEMPT, pending: true }), false));
  rerender(view("en", state({ text: "", bytes: 0 }), false));
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Your answer" }));
});

test("the field gets the focus back when another tab's turn ends", () => {
  const { rerender } = render(view("en", state(), false));
  screen.getByRole("textbox", { name: "Your answer" }).focus();
  rerender(view("en", state(), true));
  rerender(view("en", state(), false));
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Your answer" }));
});

test("a recovery state after the answer gives the focus to its primary action", () => {
  const { rerender } = render(view("en", state(), false));
  screen.getByRole("textbox", { name: "Your answer" }).focus();
  rerender(view("en", state({ attempt: ATTEMPT, pending: true }), false));
  rerender(view("en", state({ attempt: ATTEMPT }), false));
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Try again" }));
});

test("a takeover during another tab's turn moves the focus to the explanatory state", () => {
  const explanation = createRef<HTMLDivElement>();
  const note = document.createElement("div");
  note.tabIndex = -1;
  document.body.append(note);
  (explanation as { current: HTMLDivElement | null }).current = note;
  const { rerender } = render(view("en", state(), false, { explanation }));
  screen.getByRole("textbox", { name: "Your answer" }).focus();
  rerender(view("en", state(), true, { enabled: false, explanation }));
  expect(document.activeElement).toBe(note);
  note.remove();
});
