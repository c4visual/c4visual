import type { InterviewDraftPreview } from "@c4visual/api-contract";
import type { OperationSummary } from "@c4visual/model";
import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { expect, test } from "vitest";
import { InterviewDraftCards } from "../src/features/interviews/draft-cards";
import { interviewPreviewNames } from "../src/features/interviews/draft-names";
import {
  interviewEvidenceLabels,
  interviewOperationText,
} from "../src/features/interviews/interview-evidence-text";
import { interviewSummaryConsequence } from "../src/features/interviews/summary-consequences";
import { createI18n } from "../src/i18n";
import { CHAT_PREVIEW, CHAT_STREAM_PREVIEW } from "./interview-chat-fixture";

// The fixture's "Fulfil order" draws Capture and Clarify in the Clerk lane (role:sales.clerk) and
// Approve and Finish in the Assistant lane; "Review"'s one step names no performer.
const RENAMED: InterviewDraftPreview = {
  ...CHAT_PREVIEW,
  previousNames: { "role:sales.clerk": "Einkäufer/in" },
};
const rename: OperationSummary = {
  op: "updateRole",
  params: { count: 2, name: "Clerk", role: "role:sales.clerk" },
};

function texts(locale: "de" | "en", preview: InterviewDraftPreview, summary: OperationSummary) {
  const { t } = createI18n(locale);
  const names = interviewPreviewNames(preview);
  return {
    line: interviewOperationText(summary, names, "keyuser", t, locale, [], preview.previousNames),
    consequence: interviewSummaryConsequence(
      summary,
      preview,
      interviewEvidenceLabels(names, "keyuser", t),
      t,
    ),
  };
}

test.each([
  [
    "de",
    "Rolle Einkäufer/in: Name „Clerk“, Anzahl 2",
    "Die Rolle „Einkäufer/in“ heißt jetzt „Clerk“. Ihre 2 Prozessschritte bleiben ihr zugeordnet.",
  ],
  [
    "en",
    "Role Einkäufer/in: name “Clerk”, count 2",
    "The role “Einkäufer/in” is now called “Clerk”. Its 2 process steps stay assigned to it.",
  ],
] as const)(
  "the confirmation says that a renamed role keeps its steps (%s, live run 2026-11-17)",
  (locale, line, consequence) => {
    expect(texts(locale, RENAMED, rename)).toEqual({ line, consequence });
  },
);

test("an older stored draft without earlier names still says the steps stay with the role", () => {
  expect(texts("de", CHAT_PREVIEW, rename).consequence).toBe(
    "Die Rolle heißt jetzt „Clerk“. Ihre 2 Prozessschritte bleiben ihr zugeordnet.",
  );
  // Only a count: nothing about steps to add.
  expect(
    texts("de", RENAMED, { op: "updateRole", params: { count: 4, role: "role:sales.clerk" } })
      .consequence,
  ).toBeUndefined();
});

test("a lane's new performer and a step's own performer read in plain words (de, en)", () => {
  const lane: OperationSummary = {
    op: "setLanePerformer",
    params: { lane: "Assistant", performer: "role:sales.clerk", process: "process:fulfil" },
  };
  expect(texts("de", CHAT_PREVIEW, lane).consequence).toBe(
    "Damit übernimmt Clerk in Fulfil order 2 Prozessschritte.",
  );
  expect(texts("en", CHAT_PREVIEW, lane).consequence).toBe(
    "Clerk thereby takes over 2 process steps in Fulfil order.",
  );
  const step: OperationSummary = {
    op: "linkStep",
    params: { performer: "role:sales.assistant", process: "process:fulfil", step: "Capture" },
  };
  expect(texts("de", CHAT_PREVIEW, step).consequence).toBe(
    "Den Schritt Capture order übernimmt jetzt Assistant role.",
  );
  expect(
    texts("de", CHAT_PREVIEW, { op: "addRole", params: { name: "X", department: "org:sales" } })
      .consequence,
  ).toBeUndefined();
});

test.each([
  ["de", ["1 Person", "2 Personen", "3 Personen"]],
  ["en", ["1 person", "2 people", "3 people"]],
] as const)(
  "the draft's roles count people in the singular and plural (%s, live run 2026-11-17)",
  (locale, counts) => {
    render(
      <I18nextProvider i18n={createI18n(locale)}>
        <InterviewDraftCards preview={CHAT_STREAM_PREVIEW} summaries={[]} disabled />
      </I18nextProvider>,
    );
    for (const text of counts) expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryByText(/^1 (Personen|people)$/)).toBeNull();
  },
);
