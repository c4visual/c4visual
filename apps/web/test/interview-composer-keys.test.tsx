// Docs/operations/ai-assistant.md says an explicit Send or Ctrl/Command + Enter sends an
// answer; plain Enter inserts a line. Like the command palette (Ctrl K), the visible hint keeps
// the approved design wording (Ctrl/Strg) while Command works too. The hint reads exactly
// as on the Interview designs (docs/design/interview.md).
import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { I18nextProvider } from "react-i18next";
import { expect, test, vi } from "vitest";
import { AnswerComposer } from "../src/features/interviews/answer-composer";
import type { InterviewAnswerState } from "../src/features/interviews/use-answer";
import { createI18n } from "../src/i18n";

function composer(
  locale: "de" | "en" = "en",
  state: Partial<InterviewAnswerState> = {},
  turnRunning = false,
) {
  const send = vi.fn();
  const answer = {
    attempt: null,
    pending: false,
    checking: false,
    draftStop: null,
    text: "Wir erfassen Angebote im CRM.",
    fieldError: null,
    change: vi.fn(),
    send,
    stop: vi.fn(),
    ...state,
  } as unknown as InterviewAnswerState;
  render(
    <I18nextProvider i18n={createI18n(locale)}>
      <AnswerComposer answer={answer} enabled turnRunning={turnRunning} explanation={createRef()} />
    </I18nextProvider>,
  );
  const name = locale === "de" ? "Ihre Antwort" : "Your answer";
  return { send, box: screen.getByRole("textbox", { name }) };
}

test("Ctrl+Enter sends", () => {
  const { send, box } = composer();
  fireEvent.keyDown(box, { key: "Enter", ctrlKey: true });
  expect(send).toHaveBeenCalledTimes(1);
});

test("Command+Enter sends, as ai-assistant.md documents", () => {
  const { send, box } = composer();
  fireEvent.keyDown(box, { key: "Enter", metaKey: true });
  expect(send).toHaveBeenCalledTimes(1);
});

test("plain Enter does not send", () => {
  const { send, box } = composer();
  fireEvent.keyDown(box, { key: "Enter" });
  expect(send).not.toHaveBeenCalled();
});

// The hint sits in the actions row beside "Senden" (Interview design, `#answer-hint`) and
// reads short at narrow width (InterviewNarrow design), where the full text is display:none below
// `lg`, as the chat workspace's tabs are. The e2e acceptance run checks both widths in a browser.
test.each([
  ["de", "Enter: neue Zeile · Strg+Enter: senden", "Strg+Enter: senden", "Senden"],
  ["en", "Enter: new line · Ctrl+Enter: send", "Ctrl+Enter: send", "Send"],
] as const)(
  "the %s keyboard hint sits beside Send, with the narrow designs' short text",
  (locale, full, short, send) => {
    const { box } = composer(locale);
    const wide = screen.getByText(full, { exact: true });
    const narrow = screen.getByText(short, { exact: true });
    const hint = wide.parentElement;
    expect(narrow.parentElement).toBe(hint);
    expect(wide.className.split(" ")).toEqual(["hidden", "lg:inline"]);
    expect(narrow.className.split(" ")).toEqual(["lg:hidden"]);
    expect(hint?.nextElementSibling).toBe(screen.getByRole("button", { name: send }));
    expect(box.getAttribute("aria-describedby")?.split(" ")).toContain(hint?.id);
  },
);

test("the InterviewStates design's F state offers Try again without the keyboard hint", () => {
  const { box } = composer("en", { draftStop: "queueFull" });
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  expect(screen.queryByText("Ctrl+Enter: send", { exact: true })).toBeNull();
  expect(box.getAttribute("aria-describedby")?.split(" ")).toHaveLength(1);
});

test("the InterviewStates design's G state offers Check again without the keyboard hint", () => {
  const { box } = composer("en", { draftStop: "waitEnded" });
  expect(screen.getByRole("button", { name: "Check again" })).toBeTruthy();
  expect(screen.queryByText("Ctrl+Enter: send", { exact: true })).toBeNull();
  expect(box.getAttribute("aria-describedby")?.split(" ")).toHaveLength(1);
});

test("while another turn runs, the disabled Send has no keyboard hint (InterviewStates running)", () => {
  const { box } = composer("en", {}, true);
  expect(screen.getByRole("button", { name: "Send" })).toHaveProperty("disabled", true);
  expect(screen.queryByText("Ctrl+Enter: send", { exact: true })).toBeNull();
  expect(box.getAttribute("aria-describedby")?.split(" ")).toHaveLength(1);
});
