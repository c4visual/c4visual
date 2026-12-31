import type { AiUseSwitch } from "@c4visual/api-contract";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import {
  rebasedForm,
  type SettingsDraft,
  settingsForm,
  settingsRequest,
} from "../src/features/admin/ai-settings";
import { AiUseSwitches } from "../src/features/admin/ai-uses";
import { createI18n } from "../src/i18n";

const BOTH: readonly AiUseSwitch[] = ["documentDraftsEnabled", "processDraftsEnabled"];
const DRAFT = { enabled: true, documentDraftsEnabled: true, processDraftsEnabled: false };

function show(
  locale: "de" | "en",
  props: Partial<Parameters<typeof AiUseSwitches>[0]> = {},
): [AiUseSwitch, boolean][] {
  const changes: [AiUseSwitch, boolean][] = [];
  render(
    <I18nextProvider i18n={createI18n(locale)}>
      <AiUseSwitches
        draft={DRAFT}
        pending={false}
        offered={BOTH}
        onChange={(use, on) => changes.push([use, on])}
        {...props}
      />
    </I18nextProvider>,
  );
  return changes;
}

test("each AI use has its own switch, in German and English", async () => {
  const changes = show("de");
  const documents = screen.getByRole<HTMLInputElement>("checkbox", {
    name: "Dokumente mit KI entwerfen",
  });
  const processes = screen.getByRole<HTMLInputElement>("checkbox", {
    name: "Prozesse aus Anleitungen entwerfen",
  });
  expect([documents.checked, processes.checked]).toEqual([true, false]);
  await userEvent.click(processes);
  expect(changes).toEqual([["processDraftsEnabled", true]]);
  show("en");
  expect(screen.getByRole("checkbox", { name: "Draft documents with AI" })).toBeTruthy();
  expect(screen.getByRole("checkbox", { name: "Draft processes from instructions" })).toBeTruthy();
});

test("while the main switch is off the uses cannot be changed, say why and keep what is stored", () => {
  show("de", { draft: { ...DRAFT, enabled: false } });
  for (const box of screen.getAllByRole<HTMLInputElement>("checkbox")) {
    expect(box.disabled).toBe(true);
    const texts = (box.getAttribute("aria-describedby") ?? "")
      .split(" ")
      .map((id) => document.getElementById(id)?.textContent);
    expect(texts[0]).toBe("Erst möglich, wenn der KI-Assistent aktiviert ist.");
  }
  expect(screen.getAllByRole<HTMLInputElement>("checkbox").map((box) => box.checked)).toEqual([
    true,
    false,
  ]);
});

test("a use without its feature is not offered", () => {
  show("de", { offered: [] });
  expect(screen.queryByRole("checkbox")).toBeNull();
  expect(screen.queryByText("Erst möglich, wenn der KI-Assistent aktiviert ist.")).toBeNull();
});

test("the switches and the drafts' limits are saved with the other settings", () => {
  const days = {
    invitationExpiryDays: 14,
    activeInactivityDays: 7,
    pausedInactivityDays: 30,
    activeAbsoluteExpiryDays: 90,
    pausedAbsoluteExpiryDays: 90,
    cancelledCleanupDays: 30,
    expiredCleanupDays: 30,
    abandonedCleanupDays: 30,
    closedProposalTranscriptDays: 90,
  };
  const base = {
    enabled: true,
    model: "claude-x",
    effort: "medium" as const,
    interviewTokenLimit: 18_000_000,
    monthlyTokenLimit: 200_000_000,
    maxOutputTokens: 16_000,
    retention: days,
    reportTokenLimit: 200_000,
    reportMonthlyTokenLimit: 5_000_000,
    documentDraftsEnabled: false,
    processDraftsEnabled: true,
    draftTokenLimit: 300_000,
    draftMonthlyTokenLimit: 10_000_000,
  };
  /** The form after somebody has clicked or typed these. */
  const formWith = (settings: typeof base, change: Partial<SettingsDraft>) => {
    const form = settingsForm(settings);
    const touched = new Set(Object.keys(change) as (keyof SettingsDraft)[]);
    return { ...form, draft: { ...form.draft, ...change }, touched };
  };
  expect(settingsRequest(base, formWith(base, {})).settings).toEqual({ ...base, seen: base });
  const changed = formWith(base, { documentDraftsEnabled: true, draftTokenLimit: "400000" });
  expect(settingsRequest(base, changed).settings).toEqual({
    ...base,
    documentDraftsEnabled: true,
    draftTokenLimit: 400_000,
    seen: base,
  });
  expect(settingsRequest(base, formWith(base, { draftTokenLimit: "15999" })).errors).toEqual({
    draftTokenLimit: "output",
  });
  // A low value that is stored already holds up no save: its field may not even be shown.
  const low = { ...base, draftTokenLimit: 500 };
  expect(settingsRequest(low, formWith(low, { enabled: false })).settings).toEqual({
    ...low,
    enabled: false,
    seen: low,
  });
  // Another admin's save meanwhile: the untouched switch follows, the edited one stays, and with it what was seen of it.
  const other = { ...base, processDraftsEnabled: false, draftTokenLimit: 350_000 };
  expect(rebasedForm(changed, other)).toMatchObject({
    draft: { documentDraftsEnabled: true, processDraftsEnabled: false, draftTokenLimit: "400000" },
    seen: { processDraftsEnabled: false, draftTokenLimit: 300_000 },
  });
});
