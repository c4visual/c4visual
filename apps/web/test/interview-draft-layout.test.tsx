// The interview's layout after the live run of 2026-11-17: the panes fill the window (the answer
// box stays visible) and a drafted diagram opens large. BpmnView is stubbed: jsdom draws no SVG.
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { beforeEach, expect, test, vi } from "vitest";
import { InterviewDraftCards } from "../src/features/interviews/draft-cards";
import {
  MIN_PANE_HEIGHT,
  PANE_BOTTOM_GAP,
  paneHeight,
} from "../src/features/interviews/use-pane-height";
import { createI18n } from "../src/i18n";
import { CHAT_PREVIEW } from "./interview-chat-fixture";

const diagrams = vi.hoisted(() => ({ shown: [] as { label?: string }[] }));
vi.mock("@c4visual/diagram-ui", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@c4visual/diagram-ui")>();
  return {
    ...actual,
    BpmnView: (props: { readonly label?: string }) => {
      diagrams.shown.push(props);
      return <div data-testid="draft-bpmn" data-label={props.label} />;
    },
  };
});
beforeEach(() => {
  diagrams.shown = [];
});

test("the panes reach from where they start to the window's bottom, never below the minimum", () => {
  // 1920 × 1080 with the page header, the actions and the draft notice above (about 370px).
  expect(paneHeight(370, 1080)).toBe(1080 - 370 - PANE_BOTTOM_GAP);
  expect(paneHeight(370, 700)).toBe(MIN_PANE_HEIGHT);
});

test.each(["de", "en"] as const)(
  "a drafted diagram opens large in a dialog of the window's size (%s)",
  async (locale) => {
    const user = userEvent.setup();
    render(
      <I18nextProvider i18n={createI18n(locale)}>
        <InterviewDraftCards preview={CHAT_PREVIEW} summaries={[]} disabled />
      </I18nextProvider>,
    );
    await user.click(
      screen.getByText(locale === "de" ? "Prozessdiagramm anzeigen" : "Show process diagram"),
    );
    expect(screen.getAllByTestId("draft-bpmn")).toHaveLength(1);
    await user.click(
      screen.getByRole("button", { name: locale === "de" ? "Groß öffnen" : "Open large" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Fulfil order" });
    expect(within(dialog).getByTestId("draft-bpmn")).toBeTruthy();
    expect(dialog.className).toContain("h-[calc(100dvh-108px)]");
    await user.click(
      within(dialog).getByRole("button", { name: locale === "de" ? "Schließen" : "Close" }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  },
);
